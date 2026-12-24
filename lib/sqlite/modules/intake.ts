import {
  deviceIntakeLabelDocument,
  vehicleIntakeLabelDocument,
} from "@handijitcom/barcode";
import { instantToZonedTime } from "@handijitcom/date";
import { OBJECT_ENTITY } from "@handijitcom/domain-asset";
import { labelKey } from "@handijitcom/domain-safekeeping";
import { WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";
import type { WorkOrder } from "@handijitcom/domain-work-order";
import {
  DELIVERY_RECEIPT_TEMPLATES,
  INTAKE_RECEIPT_TEMPLATES,
  qualityClassesOf,
  serviceError,
} from "@handijitcom/engine-service-and-work-order";
import type { ServiceRefusalCode } from "@handijitcom/engine-service-and-work-order";
import { isImei, normalizeImei } from "@handijitcom/tr";
import { z } from "zod";

import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import { notFound, SYSTEM_ACTOR } from "../world";
import type { Debts } from "../debt";
import type { ServiceWorld } from "../world";
import { pastJobs } from "../past-jobs";
import { labelFonts } from "../label-fonts";
import { angleLabels, imagesOf } from "./intake-data";
import { objectCard, shownCode } from "../object-card";
import type { SupportPeriod } from "./warranty-support";

const id = z.string().min(1);
const ref = z.object({ id, version: z.number().int().min(1) });
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** "2026-11-12" as people read it. */
const dayText = (value: string): string => value.split("-").reverse().join(".");
const wall = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);

/** An operation's answer: a record's row or a hand-written operation's value, or its refusal. */
type Answer = {
  ok: boolean;
  row?: unknown;
  value?: unknown;
  code?: ServiceRefusalCode;
  message?: string;
  fields?: { field: string; message: string }[];
  details?: Record<string, unknown>;
};

/** A scanned or typed label folded: its case, its spaces and its Turkish letters left out. */
const fold = (text: string): string => labelKey(text.replace(/\s+/g, ""));

/** The work order's polymorphic reference. */
const orderRef = (orderId: string) => ({ type: WORK_ORDER_TYPE, id: orderId });

/**
 * The intake module (`intake`, section 5.2): the wizard's steps at the counter, written through
 * the owners' operations (rule 3 of section 2): the identity found (the object, its deferred work,
 * its open work orders and kept goods), the finish (the work order with its complaint and its
 * category, the meter reading, the deferred lines moved in, the goods kept with their bin, the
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
  const { workOrders, workflow, asset } = world.services;

  /** Another module's operation: its row or value, or its refusal thrown as it was. */
  const call = <T>(channel: string, input?: unknown): T => {
    const answer = (ops[channel] as (input?: unknown) => Answer)(input);
    if (!answer.ok)
      throw serviceError(
        answer.code as ServiceRefusalCode,
        answer.message as string,
        {
          fields: answer.fields as { field: string; message: string }[],
          details: answer.details as never,
        }
      );
    return (answer.row ?? answer.value) as T;
  };
  const requiredOrder = (orderId: string): WorkOrder =>
    workOrders.getWorkOrder({ id: orderId }) ??
    notFound(world, "workOrder", "workOrderNotFound");
  const angleLabel = (angle: string): string =>
    angleLabels(world.setting("intake.angles"))(angle);
  /** A complaint category's label from the setting's list (`intake.complaintCategories`). */
  const categoryLabel = (code: string | null): string | null => {
    if (code === null || code === "") return null;
    const options = world.setting("intake.complaintCategories") as {
      code: string;
      label: string;
    }[];
    return options.find((option) => option.code === code)?.label ?? code;
  };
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
  /** The labels a delivery accepts for a work order: its number, its object's, its goods'. */
  const verify = (order: WorkOrder, scan: string) => {
    const key = fold(scan);
    if (key === fold(order.code)) return { match: true, kind: "workOrder" };
    const object =
      order.objectId === null ? null : asset.objects.get(order.objectId);
    if (
      object !== null &&
      [object.code, object.labelCode ?? ""].some(
        (code) => code !== "" && fold(code) === key
      )
    )
      return { match: true, kind: "object" };
    const item = (
      world.registry.safekeeping?.openFor(orderRef(order.id)) ?? []
    ).find((open) => fold(open.label) === key);
    return item === undefined
      ? { match: false, kind: null }
      : { match: true, kind: "item", item: item.id };
  };

  /** The customer account: `intake` requires `billing`, which registers it. */
  const debts = (): Debts => world.registry.debts.port as Debts;
  /**
   * What is still owed for a work order (ORTAK §17): its customer's debt of it that is unpaid,
   * and its payment day.
   */
  const dueOf = (order: WorkOrder): { due: number; dueOn: string | null } => {
    const debt = debts().orderDebt(order);
    return { due: debt.open, dueOn: debt.dueOn };
  };

  /**
   * A done line as a delivery slip prints it: its words, its quantity, its quality class (its
   * own, else its card's) and its support period (section 4.2 "destek süresi gün": the card's own
   * days, else its class's in `catalog.qualityClasses`; none for a line with neither).
   */
  const supported = (line: {
    readonly description: string;
    readonly quantity: number;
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
      complaint_category: fields.complaint_category ?? null,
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
        complaintCategory: categoryLabel(
          requiredOrder(orderId).complaintCategory
        ),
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
        /** The order's lines that were done: approved, or not needing approval. */
        const lines = workOrders
          .listLines({ workOrderId: order.id })
          .filter((line) =>
            ["approved", "not_required"].includes(line.approvalStatus)
          );
        // Whatever is no part is the work: an outside job or a surcharge is in the total too.
        const labour = lines
          .filter((line) => line.kind !== "part")
          .map(supported);
        const parts = lines
          .filter((line) => line.kind === "part")
          .map(supported);
        const delivered = deliveryOf(orderId);
        return {
          ...orderData(orderId),
          company,
          document: { title: "TESLİM FİŞİ", subtitle: order.code },
          issuedOn: issuedOn(requiredOrder(orderId)),
          hasReport: order.complaint !== "" || order.finding !== "",
          // The work done: the order's own words, and its lines; each line's quality class and
          // support period, a repair of a model price's among them.
          labour,
          parts,
          showQuality: [...labour, ...parts].some(
            (line) => line.qualityClass !== null
          ),
          handedTo: delivered?.reason ?? null,
          deliveredAt: delivered?.occurredAt ?? null,
          // Önceki borcunuz + Bu belge = Toplam borcunuz (ORTAK §17), with `billing` on.
          account: debts().orderLine(order),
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
      input: z.object({ code: z.string().trim().min(1) }),
      run: ({ code }) => {
        // An IMEI typed with its groups ("35 209900 176148 1") is looked up by its bare digits.
        const objects = call<{ id: string; owner: string | null }[]>(
          "asset.object.lookup",
          { code: normalizeImei(code) ?? code }
        );
        // The owner's name (none for an object without one), so the counter sees whose it is
        // before going on.
        const ownerName = world.engine.context.db.prepare(
          `SELECT (SELECT c.name FROM party_account a JOIN party_contact c ON c.id = a.contact_id
                    WHERE a.id = ?) AS name`
        );
        // Its last visit, so the counter knows the car before opening another job.
        const lastVisit = world.engine.context.db.prepare(
          `SELECT MAX(opened_on) AS day FROM workorder_work_order
            WHERE object_id = ? AND status <> 'cancelled' AND deleted_at IS NULL`
        );
        return {
          code,
          objects: objects.map((object) => ({
            // Named as every screen names it: a vehicle by its make and model.
            object: {
              ...object,
              name: (objectCard(world, object.id) as { name: string | null })
                .name,
            },
            ownerName: (ownerName.get(object.owner) as { name: string | null })
              .name,
            lastVisitOn: (lastVisit.get(object.id) as { day: string | null })
              .day,
            deferred: call<{ rows: unknown[] }>("workorder.deferred.list", {
              object: object.id,
              outcome: "open",
            }).rows,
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
            // Its last repair's support period (`warranty`): the counter is told while it holds.
            support: supportOf(object.id),
          })),
        };
      },
    }),
    "intake.finish": operation({
      input: z.object({
        object: id,
        account: id.optional(),
        type: id,
        complaint: z.string().optional(),
        complaintCategory: z.string().optional(),
        meter: z.number().int().min(0).optional(),
        deferred: z.array(ref).optional(),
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
      }),
      undo: "Kabul",
      run: (input) => {
        const today = world.today();
        const { receivedOn, deliveredOn } = past.daysOf(input);
        // Read as it is now: on the past day the object had no owner on record yet.
        const object = call<{
          id: string;
          owner: string | null;
          type: string;
        }>("asset.object:get", input.object);
        const take = () => {
          // A device back within its support period may come in as its last repair's free return.
          const support =
            input.supportReturn === true ? supportOf(object.id) : null;
          if (input.supportReturn === true && support?.isActive !== true)
            throw serviceError("WRONG_STATUS", world.texts.supportOver, {
              details: { reason: "supportOver" },
            });
          // A free return is the repair's own job: paid work the customer put off is another intake.
          if (support !== null && (input.deferred ?? []).length > 0)
            throw serviceError("INVALID", world.texts.supportReturnDeferred, {
              details: { reason: "supportReturnDeferred" },
            });
          const fields = {
            type: input.type,
            account: input.account ?? object.owner,
            object: object.id,
            ...(input.complaint === undefined
              ? {}
              : { complaint: input.complaint }),
            ...(input.complaintCategory === undefined
              ? {}
              : { complaint_category: input.complaintCategory }),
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
            call("asset.meter.post", {
              object: object.id,
              value: input.meter,
              at: world.moment(),
              source: orderRef(order.id),
            });
          if (input.deferred !== undefined && input.deferred.length > 0)
            call("workorder.deferred.move", {
              lines: input.deferred,
              to: order.id,
            });
          // An optional step: with `safekeeping` off the wizard has no shelf step.
          const kept =
            input.safekeeping === undefined ||
            world.registry.safekeeping === null
              ? null
              : world.registry.safekeeping.receive({
                  ...input.safekeeping,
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
        const {
          id: orderId,
          object: objectId,
          ...taken
        } = receivedOn === today
          ? take()
          : past.enter({ receivedOn, deliveredOn }, take);
        // A past job's kilometres against the readings since (or before): said, never refused.
        const clash =
          receivedOn === today || input.meter === undefined
            ? undefined
            : asset.meters
                .history(objectId as never)
                .find(
                  (each) =>
                    each.trusted &&
                    each.source?.id !== orderId &&
                    (each.day > receivedOn
                      ? each.value < (input.meter as number)
                      : each.value > (input.meter as number))
                );
        return {
          ...taken,
          warning:
            clash === undefined
              ? null
              : world.texts.pastMeter
                  .replace("{date}", dayText(clash.day))
                  .replace("{value}", clash.value.toLocaleString("tr-TR")),
        };
      },
    }),
    "intake.delivery.verify": operation({
      input: z.object({ workOrder: id, scan: z.string() }),
      run: ({ workOrder, scan }) => verify(requiredOrder(workOrder), scan),
    }),
    // The delivery's work order by its number, with what the counter checks before handing
    // over: the customer, the object, the order's total and what is still owed for
    // it (its issued invoices' open amounts; the total while none is issued). Null when no order
    // has it.
    "intake.delivery.find": operation({
      input: z.object({ number: z.string().trim().min(1) }),
      run: ({ number }) => {
        const found = world.engine.context.db
          .prepare(
            `SELECT id FROM workorder_work_order
              WHERE deleted_at IS NULL AND upper(code) = upper(?)`
          )
          .get(number) as { id: string } | undefined;
        if (found === undefined) return null;
        const order = requiredOrder(found.id);
        const data = orderData(order.id) as {
          customer: { name: string };
          totals: { gross: number };
        };
        // The object as every screen names it (a vehicle's plate spaced, its make and model).
        const card =
          order.objectId === null ? null : objectCard(world, order.objectId);
        return {
          workOrder: {
            id: order.id,
            version: order.version,
            code: order.code,
            status: order.status,
          },
          customer: data.customer.name,
          object: card === null ? null : { code: card.code, name: card.name },
          total: data.totals.gross,
          ...dueOf(order),
        };
      },
    }),
    "intake.delivery.complete": operation({
      input: z.object({
        workOrder: id,
        version: z.number().int().min(1),
        scan: z.string(),
        labels: z.array(z.string().min(1)).optional(),
        payment: z
          .object({
            amount: z.number().int().positive(),
            method: z.string().min(1),
          })
          .optional(),
        // "Veresiye bırak" (ORTAK §17): the unpaid part's payment day.
        dueOn: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
        handedTo: z.string().trim().min(1).optional(),
      }),
      write: true,
      run: ({
        workOrder,
        version,
        scan,
        labels = [],
        payment,
        dueOn,
        handedTo,
      }) => {
        const order = requiredOrder(workOrder);
        const checked = verify(order, scan);
        if (!checked.match)
          throw serviceError("BLOCKED", world.texts.labelMismatch, {
            fields: [{ field: "scan", message: world.texts.labelMismatch }],
            details: { reason: "labelMismatch" },
          });
        const port = world.registry.safekeeping;
        // Kept goods are `safekeeping`'s: a program without it has none to hand back.
        if (port === null && labels.length > 0)
          throw serviceError("INVALID", world.texts.labelMismatch, {
            fields: [{ field: "labels", message: world.texts.labelMismatch }],
            details: { reason: "labelMismatch" },
          });
        for (const label of [
          ...(checked.kind === "item" ? [scan] : []),
          ...labels,
        ])
          (port as NonNullable<typeof port>).releaseByScan(
            order.id,
            label,
            handedTo
          );
        const receipt =
          payment === undefined
            ? null
            : call<{ id: string }>("billing.payment.collect", {
                workOrder: order.id,
                amount: payment.amount,
                method: payment.method,
              }).id;
        // What is left unpaid goes on credit until its day (veresiye).
        if (dueOn !== undefined && dueOf(order).due > 0)
          debts().setDue(order, dueOn);
        const delivered = call<{ version: number }>("workorder.transition", {
          id: order.id,
          version,
          transition: "deliver",
          ...(handedTo === undefined ? {} : { reason: handedTo }),
        });
        // Closed when nothing of it is kept any more (§3.4.5); else it waits, delivered.
        const kept = port?.openFor(orderRef(order.id)) ?? [];
        const status =
          kept.length > 0
            ? "delivered"
            : call<{ status: string }>("workorder.transition", {
                id: order.id,
                version: delivered.version,
                transition: "close",
              }).status;
        return {
          status,
          kept: kept.map((item) => item.label),
          receipt,
          prints: [
            { output: "delivery-receipt", record: order.id },
            ...(receipt === null
              ? []
              : [{ output: "receipt", record: receipt }]),
          ],
        };
      },
    }),
    "intake.compare": operation({
      input: z.object({ workOrder: id }),
      // Each angle's pair with its label from `intake.angles`, as the `comparison` printout
      // names it (the before and after screen).
      run: ({ workOrder }) => {
        requiredOrder(workOrder);
        return call<{ angle: string }[]>("attachments.compare", {
          entity: orderRef(workOrder),
          before: "intake",
          after: "delivery",
        }).map((pair) => ({ ...pair, label: angleLabel(pair.angle) }));
      },
    }),
  });
};

export { intakeOperations };
