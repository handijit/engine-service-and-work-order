import {
  deviceIntakeLabelDocument,
  vehicleIntakeLabelDocument,
} from "@handijitcom/barcode";
import { instantToZonedTime } from "@handijitcom/date";
import { OBJECT_ENTITY } from "@handijitcom/domain-asset";
import { WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";
import type { WorkOrder } from "@handijitcom/domain-work-order";
import {
  DELIVERY_RECEIPT_TEMPLATES,
  INTAKE_RECEIPT_TEMPLATES,
  jobLabour,
  qualityClassesOf,
  serviceError,
} from "@handijitcom/engine-service-and-work-order";
import { isImei, normalizeImei } from "@handijitcom/tr";
import { z } from "zod";

import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import { notFound, SYSTEM_ACTOR } from "../world";
import type { ServiceWorld } from "../world";
import { jobMeter } from "../job-meter";
import { isOnPaper } from "../labour";
import { pastJobs } from "../past-jobs";
import { labelFonts } from "../label-fonts";
import { angleLabels, imagesOf } from "./intake-data";
import { objectCard, shownCode } from "../object-card";
import type { ObjectCard } from "../object-card";
import { callOf } from "../typed-customer";
import { registerObject, takeObject, TYPED_OBJECT } from "../typed-object";
import type { SupportPeriod } from "./warranty-support";

const id = z.string().min(1);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const wall = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);

/**
 * The intake module (`intake`, section 5.2): the wizard's steps at the counter, written through
 * the owners' operations (rule 3 of section 2): the identity found (the object, its
 * open work orders and kept goods), the finish (the work order with its complaint and its
 * the meter reading, the goods kept with their bin, the
 * plan; no intake form, no fuel or pre-checks, ux/oto-servis.md 1.5; signed on the paper only), the
 * delivery (the scanned label checked first: a wrong one is `BLOCKED` `labelMismatch` and writes
 * nothing; the goods handed back, the payment collected, the order delivered and closed when
 * nothing of it is kept any more) and the before and after pairs; the `intake-receipt` and
 * `delivery-receipt` printouts and the work order's and the object's labels.
 */
const intakeOperations = (
  world: ServiceWorld,
  ops: Readonly<Record<string, (input?: unknown) => unknown>>
): ModuleOps => {
  const past = pastJobs(world);
  const meter = jobMeter(world);
  const { workOrders, workflow, asset } = world.services;

  const call = callOf(ops as ModuleOps);
  const requiredOrder = (orderId: string): WorkOrder =>
    workOrders.getWorkOrder({ id: orderId }) ??
    notFound(world, "workOrder", "workOrderNotFound");
  const angleLabel = (angle: string): string =>
    angleLabels(world.setting("intake.angles"))(angle);
  /** The work order's data for its printouts (`workorder`'s), its company at the head. */
  const orderData = (orderId: string) =>
    (
      world.registry.subjects.get(WORK_ORDER_TYPE) as (
        id: string
      ) => Readonly<Record<string, unknown>>
    )(orderId);
  /** The order's last handing over; undefined before it. */
  const deliveryOf = (orderId: string) =>
    workflow
      .history(world.actor() ?? SYSTEM_ACTOR, {
        subjectType: WORK_ORDER_TYPE,
        subjectId: orderId,
      })
      .findLast((row) => row.transition === "deliver");
  /**
   * A line as a delivery slip prints it: its words, its quantity, its quality class (its
   * own, else its card's) and its support period (section 4.2 "destek süresi gün": the card's own
   * days, else its class's in `catalog.qualityClasses`; none for a line with neither).
   */
  const supported = (line: {
    readonly description: string;
    readonly quantity: number;
    readonly unitPrice: number;
    readonly net: number;
    readonly itemId: string | null;
    readonly partClass: string | null;
  }) => {
    const card = world.engine.context.db
      .prepare(
        `SELECT p.support_days AS days, p.quality_class AS class FROM product_variant v
           JOIN product_product p ON p.id = v.product_id WHERE v.id = ?`
      )
      .get(line.itemId) as
      { days: number | null; class: string | null } | undefined;
    const qualityClass = line.partClass ?? card?.class ?? null;
    const known = qualityClassesOf(
      world.setting("catalog.qualityClasses")
    ).find((each) => each.code === qualityClass);
    return {
      description: line.description,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      net: line.net,
      qualityClass,
      className: known?.label ?? null,
      supportDays: card?.days ?? known?.supportDays ?? null,
    };
  };

  /** An object's support period (`warranty.supportPeriod.check`); null without `warranty`. */
  const supportOf = (objectId: string): SupportPeriod | null =>
    world.isModuleOn("warranty")
      ? call<SupportPeriod | null>("warranty.supportPeriod.check", {
          object: objectId,
        })
      : null;

  /**
   * The free return job of an earlier repair (`ux/service-and-work-order.md` section 1.3: a device
   * back within its support period, "Garantili dönüş"): domain-work-order's free revisit under it
   * (paid by nobody: no invoice, no debt, its lines free) with the repair's work type and the
   * counter's complaint, tied to it as its repeat and confirmed as a return job (its labour earns
   * no prim; a prim rule's return window takes back the earlier job's).
   */
  const freeReturnOf = (
    earlier: string,
    fields: Readonly<Record<string, unknown>>
  ): { id: string; code: string } => {
    const orderId = call<string>("workorder.freeRevisit.create", {
      source: earlier,
      reason: world.texts.supportReturn,
    });
    const version = (): number => requiredOrder(orderId).version;
    call("workorder.work-order:save", {
      id: orderId,
      version: version(),
      complaint: fields.complaint ?? "",
    });
    call("workorder.repeat.link", {
      id: orderId,
      version: version(),
      repeatOf: earlier,
    });
    call("workorder.returnJob.confirm", {
      id: orderId,
      version: version(),
      returnJob: true,
    });
    return { id: orderId, code: requiredOrder(orderId).code };
  };

  /** The day a slip is given, said only when it is not the intake's. */
  const issuedOn = ({ openedOn }: { openedOn: string }): string | null => {
    const today = world.today();
    return today === openedOn ? null : today;
  };
  if (world.isModuleOn("intake")) {
    world.registry.outputs.set("intake-receipt", {
      code: "intake-receipt",
      module: "intake",
      layouts: INTAKE_RECEIPT_TEMPLATES,
      data: (orderId, company) => ({
        ...orderData(orderId),
        company,
        document: {
          title: "KABUL FİŞİ",
          subtitle: requiredOrder(orderId).code,
        },
        issuedOn: issuedOn(requiredOrder(orderId)),
        declaration: world.texts.intakeDeclaration,
      }),
      slip: () => ({ kind: "", given: "" }),
      // The photos are files of their own, never kept twice.
      live: (_orderId, params) => ({
        photos: imagesOf(params, ["intake"], angleLabel),
      }),
    });
    world.registry.outputs.set("delivery-receipt", {
      code: "delivery-receipt",
      module: "intake",
      layouts: DELIVERY_RECEIPT_TEMPLATES,
      data: (orderId, company) => {
        const order = requiredOrder(orderId);
        const lines = workOrders.listLines({ workOrderId: order.id });
        const parts = lines
          .filter((line) => line.kind === "part")
          .map(supported);
        const services = lines
          .filter((line) => line.kind === "service")
          .map(supported);
        // The labour is a row of its own, by the name it was given.
        const labours = lines
          .filter((line) => line.kind === "labour" && isOnPaper(world, line))
          .map(supported);
        // The labour as one amount by the names it has; where a work has its own quality or support
        // period (a model's price), each on a row of its own.
        const works = [...services, ...labours];
        const isEach = works.some(
          (line) => line.className !== null || line.supportDays !== null
        );
        const { net: labourNet, names } = jobLabour(lines, world.texts.labour);
        const printed = isEach
          ? works
          : [{ description: names.join(", "), net: labourNet }];
        const delivered = deliveryOf(orderId);
        const sumOf = (kind: string): number =>
          lines.reduce(
            (sum, line) => (line.kind === kind ? sum + line.net : sum),
            0
          );
        return {
          ...orderData(orderId),
          company,
          document: { title: "TESLİM FİŞİ", subtitle: order.code },
          issuedOn: issuedOn(requiredOrder(orderId)),
          hasReport: order.complaint !== "" || order.finding !== "",
          // What the parts, the picked works and the labour come to: together, the slip's total.
          amounts: {
            parts: sumOf("part"),
            services: sumOf("service"),
            labour: sumOf("labour"),
          },
          // As they are printed: a slip an earlier version kept has only the three above.
          works:
            works.length === 0
              ? []
              : printed.map((line) => ({
                  ...line,
                  description: line.description || world.texts.labour,
                })),
          worksNet: labourNet,
          showPrice: true,
          // The works picked; a model price's has its quality class and its support period.
          services,
          hasServices: services.length > 0,
          labours,
          hasLabour: labours.length > 0,
          hasParts: parts.length > 0,
          showServiceQuality: services.some((line) => line.className !== null),
          showServiceSupport: services.some(
            (line) => line.supportDays !== null
          ),
          // The parts changed, each with its quality class and support period.
          parts,
          showQuality: parts.some((line) => line.qualityClass !== null),
          showSupport: parts.some((line) => line.supportDays !== null),
          handedTo: delivered?.reason ?? null,
          deliveredAt: delivered?.occurredAt ?? null,
        };
      },
      // Final once handed over; one opened again and handed over anew has a slip of its own.
      slip: (orderId) =>
        ["delivered", "closed"].includes(requiredOrder(orderId).status)
          ? { kind: "", given: (deliveryOf(orderId) as { id: string }).id }
          : null,
    });
    // Araç kabul etiketi (ux/oto-servis.md 1.10): the approved 60×40 design of
    // `@handijitcom/barcode`, its fonts embedded; a device's (a phone, an appliance) is the same
    // layout with its name in the frame and its IMEI or serial number under it.
    world.registry.labelDocuments.set("workOrder", (orderId) => {
      const order = requiredOrder(orderId);
      const data = orderData(orderId) as {
        customer: { name: string };
        workOrder: { type: string | null };
      };
      const card =
        order.objectType === OBJECT_ENTITY && order.objectId !== null
          ? objectCard(world, order.objectId, orderId)
          : null;
      const created = world.engine.context.db
        .prepare("SELECT created_at FROM workorder_work_order WHERE id = ?")
        .get(orderId) as { created_at: string };
      const at = instantToZonedTime(Date.parse(created.created_at), {
        timeZone: world.timeZone,
      });
      const receivedAt = `${at.date.split("-").reverse().join(".")} · ${at.time.slice(0, 5)}`;
      const fonts = { fontCss: labelFonts(world.stylesheet) };
      // An object without a vehicle card is a device.
      if (
        card !== null &&
        world.services.vehicles.byObject(card.id as never) === null
      )
        return {
          title: `${world.term("object")} kabul etiketi`,
          ...deviceIntakeLabelDocument(
            {
              workOrderNo: order.code,
              receivedAt,
              device: card.name === "" ? card.code : card.name,
              identity: `${isImei(card.code) ? "IMEI" : "Seri no"} ${card.code}`,
              customer: data.customer.name,
              workType: data.workOrder.type,
            },
            fonts
          ),
        };
      return {
        title: "Araç kabul etiketi",
        ...vehicleIntakeLabelDocument(
          {
            workOrderNo: order.code,
            receivedAt,
            plate: card?.code ?? order.code,
            customer: data.customer.name,
            workType: data.workOrder.type,
            km: card?.meter?.value ?? null,
          },
          fonts
        ),
      };
    });
    world.registry.labels.set("object", (objectId) => {
      const object =
        asset.objects.get(objectId) ??
        notFound(world, "record", "objectNotFound");
      return {
        title: shownCode(world, object.id, object.code),
        text: object.name,
        meta: object.secondCode ?? "",
        code: object.labelCode ?? object.code,
      };
    });
  }

  return operationTable(world, "intake", {
    "intake.start": operation({
      input: z.object({
        code: z.string().trim().min(1),
        /** The one meant, from its own page: a device without a number is not found by it. */
        object: id.optional(),
      }),
      run: ({ code, object: meant }) => {
        // An IMEI typed with its groups ("35 209900 176148 1") is looked up by its bare digits.
        const objects =
          meant === undefined
            ? call<{ id: string; owner: string | null }[]>(
                "asset.object.lookup",
                { code: normalizeImei(code) ?? code }
              )
            : [
                call<{ id: string; owner: string | null }>(
                  "asset.object:get",
                  meant
                ),
              ];
        // The owner's name (none for an object without one), so the counter sees whose it is
        // before going on.
        const ownerName = world.engine.context.db.prepare(
          `SELECT c.name AS name, c.phone AS phone FROM (SELECT ? AS id) o
             LEFT JOIN party_account a ON a.id = o.id
             LEFT JOIN party_contact c ON c.id = a.contact_id`
        );
        // Its last visit, so the counter knows the car before opening another job.
        const lastVisit = world.engine.context.db.prepare(
          `SELECT MAX(opened_on) AS day FROM workorder_work_order
            WHERE object_type = 'asset.object' AND object_id = ? AND status <> 'cancelled' AND deleted_at IS NULL`
        );
        return {
          code,
          objects: objects.map((object) => {
            const card = objectCard(world, object.id) as ObjectCard;
            const owner = ownerName.get(object.owner) as {
              name: string | null;
              phone: string | null;
            };
            return {
              // Named as every screen names it: a vehicle by its make and model.
              object: { ...object, name: card.name },
              // What the form is filled with; the last reading is only said.
              make: card.make,
              model: card.model,
              meter: card.meter,
              ownerName: owner.name,
              ownerPhone: owner.phone,
              lastVisitOn: (lastVisit.get(object.id) as { day: string | null })
                .day,
              openWorkOrders: (
                world.registry.workOrders.summaries as NonNullable<
                  typeof world.registry.workOrders.summaries
                >
              )({
                object: object.id,
                openOnly: true,
              }),
              safekeeping:
                world.registry.safekeeping?.openFor({
                  type: OBJECT_ENTITY,
                  id: object.id,
                }) ?? [],
              // What its owner owes today: said before another job is opened.
              debt:
                object.owner === null
                  ? 0
                  : Math.max(
                      0,
                      world.services.party.ledger.accountSummary(
                        object.owner as never,
                        { today: world.today() }
                      ).balance
                    ),
              // Its last repair's support period (`warranty`): the counter is told while it holds.
              support: supportOf(object.id),
            };
          }),
        };
      },
    }),
    "intake.finish": operation({
      input: z.object({
        /**
         * The object on record, with what was typed beside it (`card`); without it the one typed is
         * registered with its owner.
         */
        object: id.optional(),
        card: TYPED_OBJECT.optional(),
        account: id.optional(),
        type: id,
        complaint: z.string().optional(),
        meter: z.number().int().min(0).optional(),
        safekeeping: z
          .object({
            type: z.string().min(1),
            label: z.string().min(1).optional(),
            description: z.string().optional(),
            pieces: z.number().int().min(1).optional(),
            tire: z.record(z.string(), z.unknown()).optional(),
            bin: id.optional(),
          })
          .optional(),
        plan: z
          .object({
            resources: z.array(id).min(1),
            startsAt: wall,
            durationMin: z.number().int().min(1),
          })
          .optional(),
        // The program's own intake fields (`IntakeField`: a phone's screen lock).
        fields: z.record(z.string(), z.string()).optional(),
        // Taken back within its last repair's support period: a free return job of that repair.
        supportReturn: z.boolean().optional(),
        // A job entered after its day ("Kabul tarihi") and, when it was over, its delivery day.
        receivedOn: day.optional(),
        deliveredOn: day.optional(),
        /** What was asked and answered yes (`details.accept`). */
        accept: z.array(z.string()).default([]),
      }),
      undo: "Kabul",
      run: (input) => {
        const today = world.today();
        const { receivedOn, deliveredOn } = past.daysOf(input);
        // Read as it is now: on the past day the object had no owner on record yet.
        const taken =
          input.object !== undefined
            ? takeObject(world, call, input.object, input.card, input.accept)
            : input.card === undefined
              ? notFound(world, "object", "objectNotFound")
              : registerObject(world, call, input.card, input.accept);
        const object = call<{ id: string; type: string }>(
          "asset.object:get",
          taken.object
        );
        const take = () => {
          // A device back within its support period may come in as its last repair's free return.
          const support =
            input.supportReturn === true ? supportOf(object.id) : null;
          if (input.supportReturn === true && support?.isActive !== true)
            throw serviceError("WRONG_STATUS", world.texts.supportOver, {
              details: { reason: "supportOver" },
            });
          const fields = {
            type: input.type,
            account: input.account ?? taken.account,
            object: object.id,
            ...(input.complaint === undefined
              ? {}
              : { complaint: input.complaint }),
          };
          const order =
            support === null
              ? call<{ id: string; code: string }>(
                  "workorder.work-order:save",
                  fields
                )
              : freeReturnOf(support.workOrder.id, fields);
          if (
            input.fields !== undefined &&
            Object.values(input.fields).some((value) => value.trim() !== "")
          )
            call("workorder.fields.save", {
              workOrder: order.id,
              fields: input.fields,
            });
          if (input.meter !== undefined)
            meter.set(
              requiredOrder(order.id),
              object.id,
              input.meter,
              input.accept.includes("meter")
            );
          // An optional step: with `safekeeping` off the wizard has no shelf step.
          const kept =
            input.safekeeping === undefined ||
            world.registry.safekeeping === null
              ? null
              : world.registry.safekeeping.receive({
                  ...input.safekeeping,
                  accept: input.accept,
                  workOrder: order.id,
                });
          const plan =
            input.plan === undefined
              ? null
              : (
                  world.registry.planning.assign as NonNullable<
                    typeof world.registry.planning.assign
                  >
                )({ workOrder: order.id, ...input.plan });
          return {
            id: order.id,
            object: object.id,
            workOrder: { id: order.id, code: order.code },
            safekeeping: kept,
            plan,
            prints: [
              { output: "intake-receipt", record: order.id },
              {
                output: "label",
                record: order.id,
                params: { kind: "workOrder" },
              },
              ...(kept === null
                ? []
                : [
                    { output: "safekeeping-receipt", record: kept.id },
                    {
                      output: "label",
                      record: kept.id,
                      params: { kind: "item" },
                    },
                  ]),
            ],
          };
        };
        return receivedOn === today
          ? take()
          : past.enter({ receivedOn, deliveredOn }, take);
      },
    }),
  });
};

export { intakeOperations };
