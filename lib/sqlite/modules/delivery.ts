import { WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";
import type { WorkOrder } from "@handijitcom/domain-work-order";
import { serviceError } from "@handijitcom/engine-service-and-work-order";
import type { ServiceRefusalCode } from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { lira, SALES_INVOICE } from "../debt";
import type { Debts } from "../debt";
import { STANDS_SQL } from "../documents";
import { operation, operationTable, EXEMPTION, RECIPIENTS } from "../operation";
import type { ModuleOps } from "../operation";
import { orderAmounts } from "../order-amount";
import { orderFlow } from "../order-flow";
import { notFound } from "../world";
import type { ServiceWorld } from "../world";

const id = z.string().min(1);

/** An operation's answer: its value, or its refusal. */
type Answer = {
  ok: boolean;
  value?: unknown;
  code?: ServiceRefusalCode;
  message?: string;
  fields?: { field: string; message: string }[];
  details?: Record<string, unknown>;
};

/**
 * Teslim et (`ux/oto-servis.md` section 1.6): one step ends a job. In one transaction its parts
 * leave the stock, what is paid is collected, the rest goes on credit, its invoice is issued when
 * asked, and the job is handed over and closed; a refusal of any of them leaves nothing written.
 * Whether the VAT is in the job's prices or comes on top is said here, for its debt and its
 * invoice alike. `workorder.delivery` reads what the window asks before it.
 */
const deliveryOperations = (
  world: ServiceWorld,
  ops: Readonly<Record<string, (input?: unknown) => unknown>>
): ModuleOps => {
  const { workOrders, stock } = world.services;
  const flow = orderFlow(world);
  const amounts = orderAmounts(world);
  const call = <T>(channel: string, input?: unknown): T => {
    const answer = (ops[channel] as (input?: unknown) => Answer)(input);
    if (!answer.ok)
      throw serviceError(
        answer.code as ServiceRefusalCode,
        answer.message as string,
        { fields: answer.fields as never, details: answer.details as never }
      );
    return answer.value as T;
  };
  const requiredOrder = (orderId: string): WorkOrder =>
    workOrders.getWorkOrder({ id: orderId }) ??
    notFound(world, "workOrder", "workOrderNotFound");
  // Every program has `billing`, which registers the customer account.
  const debts = (): Debts => world.registry.debts.port as Debts;
  const keptOf = (orderId: string) =>
    world.registry.safekeeping?.openFor({
      type: WORK_ORDER_TYPE,
      id: orderId,
    }) ?? [];
  /** A job opened again and changed after its invoice: an issued invoice stays as it is. */
  const invoiceDiffers = (orderId: string): string[] => {
    const { invoiced } = world.engine.db.all<{ invoiced: number | null }>(
      `SELECT SUM(d.payable_amount) AS invoiced FROM commercialdocument_document d
        WHERE d.origin_type = ? AND d.origin_id = ? AND d.type = ? AND ${STANDS_SQL}`,
      WORK_ORDER_TYPE,
      orderId,
      SALES_INVOICE
    )[0] as { invoiced: number | null };
    const { gross } = amounts.of(orderId);
    return invoiced === null || invoiced === gross
      ? []
      : [
          world.texts.invoiceDiffers
            .replace("{invoice}", lira(invoiced))
            .replace("{total}", lira(gross)),
        ];
  };
  /** The parts whose stock is below zero now: said, never refused (R37). */
  const belowZero = (orderId: string): string[] =>
    [
      ...new Map(
        workOrders
          .listLines({ workOrderId: orderId })
          .filter((line) => line.kind === "part" && line.stock !== null)
          .map((line) => [line.itemId as string, line.description])
      ),
    ].flatMap(([variant, description]) => {
      const onHand = stock.onHand(variant as never);
      return onHand < 0
        ? [
            world.texts.negativeStock
              .replace("{product}", description)
              .replace("{quantity}", String(onHand / 10_000).replace(".", ",")),
          ]
        : [];
    });

  return operationTable(world, "workorder", {
    "workorder.delivery": operation({
      input: z.object({ workOrder: id }),
      run: ({ workOrder }) => {
        const order = requiredOrder(workOrder);
        const debt = debts().orderDebt(order);
        const amountOf = (isVatIncluded: boolean) => {
          const amount = amounts.of(order.id, isVatIncluded);
          const own = debts().customerAmount(order, isVatIncluded);
          return {
            ...amount,
            due: Math.max(0, own - debt.amount + debt.open),
            // What another pays of it (an insurer, a fleet).
            others: Math.max(0, amount.gross - own),
          };
        };
        return {
          version: order.version,
          // The job as it comes to with the VAT in its prices and on top of them, and what the
          // customer still owes of it in each.
          isVatIncluded: amounts.isVatIncluded(order.id),
          vatIncluded: amountOf(true),
          vatOnTop: amountOf(false),
          dueOn: debt.dueOn,
          isWaitingForParts: order.status === "awaiting_parts",
          kept: keptOf(order.id).map((item) => item.label),
        };
      },
    }),
    "workorder.deliver": operation({
      input: z.object({
        workOrder: id,
        version: z.number().int().min(1),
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
        /** "KDV dahil": the VAT is in the job's prices; else it comes on top. */
        vatIncluded: z.boolean().default(true),
        invoice: z.boolean().default(false),
        recipients: RECIPIENTS,
        exemption: EXEMPTION,
        handedTo: z.string().trim().min(1).optional(),
        /** The labels of the kept goods handed back with it. */
        labels: z.array(z.string().min(1)).default([]),
      }),
      write: true,
      run: ({
        workOrder,
        version,
        payment,
        dueOn,
        vatIncluded,
        invoice,
        recipients,
        exemption,
        handedTo,
        labels,
      }) => {
        const order = requiredOrder(workOrder);
        if (order.version !== version)
          throw serviceError("CONFLICT", world.texts.workOrderChanged, {
            details: { reason: "workOrderChanged" },
          });
        const port = world.registry.safekeeping;
        // Kept goods are `safekeeping`'s: a program without it has none to hand back.
        if (port === null && labels.length > 0)
          throw serviceError("INVALID", world.texts.labelMismatch, {
            fields: [{ field: "labels", message: world.texts.labelMismatch }],
            details: { reason: "labelMismatch" },
          });
        for (const label of labels)
          port?.releaseByScan(order.id, label, handedTo);
        // A job opened again after its invoice keeps the way it was invoiced.
        if (world.registry.invoices.has?.(order.id) !== true)
          amounts.setVatIncluded(order.id, vatIncluded);
        world.registry.settle.order?.(order.id);
        flow.finish(order.id);
        const invoices = invoice
          ? (
              world.registry.invoices.issue as NonNullable<
                typeof world.registry.invoices.issue
              >
            )(order.id, recipients, exemption)
          : [];
        const receipt =
          payment === undefined
            ? null
            : call<{ id: string }>("billing.payment.collect", {
                workOrder: order.id,
                ...payment,
                // What is paid for this job closes it, not the customer's oldest debt.
                ownFirst: true,
              }).id;
        // What is left unpaid goes on credit until its day (veresiye).
        if (dueOn !== undefined && debts().orderDebt(order).open > 0)
          debts().setDue(order, dueOn);
        flow.step(order.id, "deliver", handedTo);
        // Closed when nothing of it is kept any more (§3.4.5); else it waits, delivered.
        const kept = keptOf(order.id);
        if (kept.length === 0) flow.step(order.id, "close");
        return {
          status: requiredOrder(order.id).status,
          kept: kept.map((item) => item.label),
          receipt,
          invoices,
          warnings: [...invoiceDiffers(order.id), ...belowZero(order.id)],
          prints: [
            ...(world.isModuleOn("intake") &&
            // At the customer's nothing is handed over.
            workOrders.getType({ id: order.typeId })?.workshop === true
              ? [{ output: "delivery-receipt", record: order.id }]
              : []),
            ...(receipt === null
              ? []
              : [{ output: "receipt", record: receipt }]),
            ...invoices.map((record) => ({ output: "invoice", record })),
            // An installation ends with its report, signed on the spot.
            ...(world.isModuleOn("field") &&
            call<{ installationReport: boolean }>("field.papers", {
              workOrder: order.id,
            }).installationReport
              ? [{ output: "installation-report", record: order.id }]
              : []),
          ],
        };
      },
    }),
  });
};

export { deliveryOperations };
