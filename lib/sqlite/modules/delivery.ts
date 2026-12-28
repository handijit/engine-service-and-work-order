import { WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";
import type {
  WorkOrder,
  WorkOrderCoverage,
} from "@handijitcom/domain-work-order";
import { serviceError } from "@handijitcom/engine-service-and-work-order";
import type { ServiceRefusalCode } from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { CANCEL_MONEY } from "../cancel-job";
import { lira } from "../debt";
import type { Debts } from "../debt";
import { jobMoney } from "../job-money";
import {
  ACCEPT,
  EXEMPTION,
  operation,
  operationTable,
  RECIPIENTS,
} from "../operation";
import type { ModuleOps } from "../operation";
import { orderAmounts } from "../order-amount";
import { orderFlow } from "../order-flow";
import { notFound } from "../world";
import type { InvoiceRecipient, ServiceWorld } from "../world";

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
 * What is left unpaid may be let off instead, what was paid over it given back. `workorder.delivery` reads what the window asks before it.
 */
const deliveryOperations = (
  world: ServiceWorld,
  ops: Readonly<Record<string, (input?: unknown) => unknown>>
): ModuleOps => {
  const { workOrders, stock } = world.services;
  const flow = orderFlow(world);
  const amounts = orderAmounts(world);
  const money = jobMoney(world);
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
  /**
   * The issued invoices of a job opened again that no longer say it: another amount, or made out to
   * a customer who is not the job's any more.
   */
  const oldInvoice = (
    order: WorkOrder
  ): { payable: number; hasEDocument: boolean } | null => {
    const issued = debts()
      .invoicesOf(order.id)
      .filter(({ status }) => status !== "draft");
    if (issued.length === 0) return null;
    const payable = issued.reduce((sum, { totals }) => sum + totals.payable, 0);
    const payers = new Set([
      order.customerAccountId,
      workOrders.getCoverage({ workOrderId: order.id })?.payerAccountId,
    ]);
    return payable === amounts.of(order.id).gross &&
      issued.every((invoice) => payers.has(debts().payerOf(invoice)))
      ? null
      : {
          payable,
          hasEDocument: issued.some(
            ({ eDocumentNumber }) => eDocumentNumber !== null
          ),
        };
  };
  const issue: NonNullable<typeof world.registry.invoices.issue> = (...given) =>
    (
      world.registry.invoices.issue as NonNullable<
        typeof world.registry.invoices.issue
      >
    )(...given);
  /** Takes the old invoices back and issues the job as it is now, to whom the old ones were. */
  const renewed = (
    order: WorkOrder,
    recipients: readonly InvoiceRecipient[],
    exemption: string | null
  ): readonly string[] => {
    const others = debts()
      .invoicesOf(order.id)
      .flatMap((invoice) => {
        const payer = debts().payerOf(invoice);
        return payer === null ||
          invoice.accountId === null ||
          payer === invoice.accountId
          ? []
          : [{ payer, account: invoice.accountId }];
      });
    world.registry.invoices.cancel?.(order.id);
    // Let off whole, the job has nothing to invoice.
    return amounts.of(order.id).gross === 0
      ? []
      : issue(order.id, recipients.length > 0 ? recipients : others, exemption);
  };
  const invoiceDiffers = (order: WorkOrder): string[] => {
    const old = oldInvoice(order);
    return old === null
      ? []
      : [
          world.texts.invoiceDiffers
            .replace("{invoice}", lira(old.payable))
            .replace("{total}", lira(amounts.of(order.id).gross)),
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
    // "Eski faturayı iptal edip yenisini kes", asked on the job once it was handed over.
    "workorder.invoice.renew": operation({
      input: z.object({
        workOrder: id,
        recipients: RECIPIENTS,
        exemption: EXEMPTION,
      }),
      write: true,
      run: ({ workOrder, recipients, exemption }) =>
        renewed(requiredOrder(workOrder), recipients, exemption),
    }),
    "workorder.delivery": operation({
      input: z.object({ workOrder: id }),
      run: ({ workOrder }) => {
        const order = requiredOrder(workOrder);
        const amount = amounts.of(order.id);
        const { type } = workOrders.getCoverage({
          workOrderId: order.id,
        }) as WorkOrderCoverage;
        return {
          version: order.version,
          isVatIncluded: amounts.isVatIncluded(order.id),
          amount,
          money: money.of(order),
          // A paid job with nothing to pay on it: handed over for nothing only when meant so.
          isFree: type === "paid" && amount.gross === 0,
          dueOn: debts().orderDebt(order).dueOn,
          oldInvoice: oldInvoice(order),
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
        /** What is left unpaid is let off instead ("İndirim yap"). */
        letOff: z.boolean().default(false),
        /** What becomes of the money taken over what the job comes to. */
        overpaid: z.enum(CANCEL_MONEY).optional(),
        /** The old invoice of a changed job is taken back and a new one is issued. */
        reissue: z.boolean().default(false),
        invoice: z.boolean().default(false),
        recipients: RECIPIENTS,
        exemption: EXEMPTION,
        handedTo: z.string().trim().min(1).optional(),
        /** The labels of the kept goods handed back with it. */
        labels: z.array(z.string().min(1)).default([]),
        accept: ACCEPT,
      }),
      write: true,
      run: ({
        workOrder,
        version,
        payment,
        dueOn,
        letOff,
        overpaid,
        reissue,
        invoice,
        recipients,
        exemption,
        handedTo,
        labels,
        accept,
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
        world.registry.settle.order?.(order.id);
        if (letOff) {
          const { total, remaining } = money.of(order);
          const left = remaining - (payment?.amount ?? 0);
          if (left > 0) {
            amounts.setDiscount(
              order.id,
              debts().discountTo(order, total - left)
            );
            world.registry.settle.order?.(order.id);
          }
        }
        flow.finish(order.id);
        const isLetOff = letOff && amounts.of(order.id).gross === 0;
        const invoices =
          reissue && oldInvoice(order) !== null
            ? renewed(order, recipients, exemption)
            : invoice && !isLetOff
              ? issue(order.id, recipients, exemption)
              : [];
        const receipt =
          payment === undefined
            ? null
            : call<{ id: string }>("billing.payment.collect", {
                workOrder: order.id,
                ...payment,
                // What is paid for this job closes it, not the customer's oldest debt.
                ownFirst: true,
                // More than is left is asked of under the job's own money (`overpaid`).
                accept: ["over_debt"],
              }).id;
        const { toReturn } = money.of(order);
        if (toReturn > 0) {
          if (overpaid === undefined) {
            const said = world.texts.overpaidMoney.replace(
              "{amount}",
              lira(toReturn)
            );
            throw serviceError("INVALID", said, {
              fields: [{ field: "overpaid", message: said }],
              details: { reason: "moneyAnswer", amount: toReturn },
            });
          }
          if (overpaid === "refunded")
            money.refund(order, toReturn, money.credits(order), accept);
        }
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
          warnings: [...invoiceDiffers(order), ...belowZero(order.id)],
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
