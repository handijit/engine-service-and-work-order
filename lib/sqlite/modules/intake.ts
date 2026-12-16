import { OBJECT_ENTITY } from "@handijitcom/domain-asset";
import { labelKey } from "@handijitcom/domain-safekeeping";
import { WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";
import type { WorkOrder } from "@handijitcom/domain-work-order";
import {
  DELIVERY_RECEIPT_TEMPLATES,
  INTAKE_RECEIPT_TEMPLATES,
  serviceError,
} from "@handijitcom/engine-service-and-work-order";
import type { ServiceRefusalCode } from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import { notFound, SYSTEM_ACTOR } from "../world";
import type { Debts } from "../debt";
import type { ServiceWorld } from "../world";
import { angleLabels, formAnswers, imagesOf } from "./intake-data";
import { objectCard, shownCode } from "../object-card";
import type { PrintedImage } from "./intake-data";

const id = z.string().min(1);
const ref = z.object({ id, version: z.number().int().min(1) });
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
 * its open work orders and kept goods), the finish (the work order, the meter reading, the intake
 * form's answers, the deferred lines moved in, the goods kept with their bin, the plan), the
 * signature recorded in the intake form (main stores its image, `intake:signature`), the
 * delivery (the scanned label checked first: a wrong one is `BLOCKED` `labelMismatch` and writes
 * nothing; the goods handed back, the payment collected, the order delivered and closed when
 * nothing of it is kept any more) and the before and after pairs; the `intake-receipt` and
 * `delivery-receipt` printouts and the work order's and the object's labels.
 */
const intakeOperations = (
  world: ServiceWorld,
  ops: Readonly<Record<string, (input?: unknown) => unknown>>
): ModuleOps => {
  const { workOrders, workflow, forms, attachments, asset } = world.services;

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
  /** The customer's signature of a stage, the last captured (its image, who, when). */
  const signatureOf = (
    params: Readonly<Record<string, unknown>>,
    stage: "intake" | "delivery"
  ) => {
    const images = (
      Array.isArray(params.images) ? (params.images as PrintedImage[]) : []
    ).filter(
      (image) =>
        image.tag === "signature" &&
        image.angle === stage &&
        image.image !== null
    );
    const last = images.at(-1);
    return last === undefined
      ? null
      : {
          image: last.image,
          signer: last.title,
          signedAt:
            (last as PrintedImage & { createdAt?: string }).createdAt ?? null,
        };
  };
  /** The work order's data for its printouts (`workorder`'s), its company at the head. */
  const orderData = (orderId: string) =>
    (
      world.registry.subjects.get(WORK_ORDER_TYPE) as (
        id: string
      ) => Readonly<Record<string, unknown>>
    )(orderId);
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

  if (world.isModuleOn("intake")) {
    world.registry.outputs.set("intake-receipt", {
      code: "intake-receipt",
      module: "intake",
      layouts: INTAKE_RECEIPT_TEMPLATES,
      data: (orderId, company, params) => ({
        ...orderData(orderId),
        company,
        document: {
          title: "KABUL FİŞİ",
          subtitle: requiredOrder(orderId).code,
        },
        answers: formAnswers(forms, orderRef(orderId)),
        photos: imagesOf(params, ["intake"], angleLabel),
        declaration: world.texts.intakeDeclaration,
        signature: signatureOf(params, "intake"),
      }),
    });
    world.registry.outputs.set("delivery-receipt", {
      code: "delivery-receipt",
      module: "intake",
      layouts: DELIVERY_RECEIPT_TEMPLATES,
      data: (orderId, company, params) => {
        const order = requiredOrder(orderId);
        /** The order's lines of a kind that were done: approved, or not needing approval. */
        const done = (kind: string) =>
          workOrders
            .listLines({ workOrderId: order.id })
            .filter(
              (line) =>
                line.kind === kind &&
                (line.approvalStatus === "approved" ||
                  line.approvalStatus === "not_required")
            );
        const delivered = workflow
          .history(world.actor() ?? SYSTEM_ACTOR, {
            subjectType: WORK_ORDER_TYPE,
            subjectId: order.id,
          })
          .findLast((row) => row.transition === "deliver");
        return {
          ...orderData(orderId),
          company,
          document: { title: "TESLİM FİŞİ", subtitle: order.code },
          workOrder: {
            ...(orderData(orderId).workOrder as object),
            workDone: order.workDone,
          },
          // The work done (audit N17): the order's own words, and its labour lines.
          labour: done("labour").map((line) => ({
            description: line.description,
            quantity: line.quantity,
          })),
          parts: done("part")
            // The card's support period ("destek süresi gün", section 4.2), none for a part
            // without a card or a card without one.
            .map((line) => ({
              description: line.description,
              quantity: line.quantity,
              supportDays:
                (
                  world.engine.context.db
                    .prepare(
                      `SELECT p.support_days AS days FROM product_variant v
                         JOIN product_product p ON p.id = v.product_id WHERE v.id = ?`
                    )
                    .get(line.itemId) as { days: number | null } | undefined
                )?.days ?? null,
            })),
          handedTo: delivered?.reason ?? null,
          deliveredAt: delivered?.occurredAt ?? null,
          signature: signatureOf(params, "delivery"),
          // Önceki borcunuz + Bu belge = Toplam borcunuz (ORTAK §17), with `billing` on.
          account: debts().orderLine(order),
        };
      },
    });
    world.registry.labels.set("workOrder", (orderId) => {
      const order = requiredOrder(orderId);
      const data = orderData(orderId) as { customer: { name: string } };
      return {
        // The object as people read it ("34 ORN 100"), the order's number without one.
        title:
          order.objectType === OBJECT_ENTITY && order.objectId !== null
            ? (objectCard(world, order.objectId)?.code ?? order.code)
            : order.code,
        text: data.customer.name,
        // The opening day as the printouts write it (`14.12.2026`).
        meta: order.openedOn.split("-").reverse().join("."),
        code: order.code,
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
        const objects = call<{ id: string; owner: string | null }[]>(
          "asset.object.lookup",
          { code }
        );
        // The owner's name (none for an object without one), so the counter sees whose it is
        // before going on (audit N28).
        const ownerName = world.engine.context.db.prepare(
          `SELECT (SELECT c.name FROM party_account a JOIN party_contact c ON c.id = a.contact_id
                    WHERE a.id = ?) AS name`
        );
        return {
          code,
          objects: objects.map((object) => ({
            // Named as every screen names it: a vehicle by its make and model (audit N28).
            object: {
              ...object,
              name: (objectCard(world, object.id) as { name: string | null })
                .name,
            },
            ownerName: (ownerName.get(object.owner) as { name: string | null })
              .name,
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
        form: z
          .object({
            template: id.optional(),
            values: z.record(z.string(), z.unknown()),
          })
          .optional(),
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
      }),
      undo: "Araç kabulü",
      run: (input) => {
        const object = call<{ id: string; owner: string | null; type: string }>(
          "asset.object:get",
          input.object
        );
        const order = call<{ id: string; code: string }>(
          "workorder.work-order:save",
          {
            type: input.type,
            account: input.account ?? object.owner,
            object: object.id,
            ...(input.complaint === undefined
              ? {}
              : { complaint: input.complaint }),
            ...(input.complaintCategory === undefined
              ? {}
              : { complaint_category: input.complaintCategory }),
          }
        );
        if (input.meter !== undefined)
          call("asset.meter.post", {
            object: object.id,
            value: input.meter,
            source: orderRef(order.id),
          });
        const response =
          input.form === undefined
            ? null
            : call<string>("forms.response.start", {
                ...(input.form.template === undefined
                  ? { kind: "intake" }
                  : { template: input.form.template }),
                owner: orderRef(order.id),
                target: { type: OBJECT_ENTITY, id: object.id },
              });
        if (response !== null && input.form !== undefined)
          call("forms.response.answer", {
            id: response,
            version: (
              forms.responses.get(response as never) as { version: number }
            ).version,
            values: input.form.values,
          });
        if (input.deferred !== undefined && input.deferred.length > 0)
          call("workorder.deferred.move", {
            lines: input.deferred,
            to: order.id,
          });
        // An optional step: with `safekeeping` off the wizard has no shelf step.
        const kept =
          input.safekeeping === undefined || world.registry.safekeeping === null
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
          workOrder: { id: order.id, code: order.code },
          response,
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
      },
    }),
    "intake.signature.capture": operation({
      input: z.object({
        workOrder: id,
        document: id,
        signer: z.string().trim().min(1),
        signedAt: z.string().optional(),
      }),
      undo: "İmza alındı",
      run: ({ workOrder, document, signer, signedAt }) => {
        requiredOrder(workOrder);
        const file = attachments.getDocument(document);
        if (
          file === null ||
          file.entityType !== WORK_ORDER_TYPE ||
          file.entityId !== workOrder
        )
          notFound(world, "document", "documentNotFound");
        // The signature field of the order's intake form takes the image (dynamic-form's
        // `signature`: the attachment, who signed and when).
        const signed = forms.responses
          .list({ owner: orderRef(workOrder) })
          .flatMap((row) => {
            const response = forms.responses.get(row.id);
            const field = response?.revision.fields.find(
              (candidate) => candidate.kind === "signature"
            );
            return response === null ||
              response === undefined ||
              field === undefined
              ? []
              : [{ response, field }];
          })[0];
        if (signed !== undefined)
          call("forms.response.answer", {
            id: signed.response.id,
            version: signed.response.version,
            values: {
              [signed.field.code]: {
                ref: document,
                signer,
                signedAt: signedAt ?? world.moment(),
              },
            },
          });
        return { document, answered: signed !== undefined };
      },
    }),
    "intake.delivery.verify": operation({
      input: z.object({ workOrder: id, scan: z.string() }),
      run: ({ workOrder, scan }) => verify(requiredOrder(workOrder), scan),
    }),
    // The delivery's work order by its number, with what the counter checks before handing
    // over (audit N31): the customer, the object, the order's total and what is still owed for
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
