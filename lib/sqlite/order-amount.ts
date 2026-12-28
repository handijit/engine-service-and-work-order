import { createStore } from "@handijitcom/data/sqlite";
import { calculateCommercialDocument } from "@handijitcom/domain-commercial-document";
import type { Kurus } from "@handijitcom/decimal";
import type { LineInput } from "@handijitcom/domain-commercial-document";
import type { WorkOrderLine } from "@handijitcom/domain-work-order";

import { earlierJobSql } from "./earlier-jobs";
import { SERVICE_TABLE } from "./schema";
import type { ServiceWorld } from "./world";

/** What a job comes to (kuruş): its net of VAT, by kind too, its VAT and what is paid. */
type OrderAmount = {
  readonly labour: number;
  readonly part: number;
  readonly net: number;
  readonly vat: number;
  readonly gross: number;
  /** What the lines come to in their own prices, before the discount. */
  readonly before: number;
  /** What the customer is let off, in the same prices. */
  readonly discount: number;
};

const NOTHING: OrderAmount = {
  labour: 0,
  part: 0,
  net: 0,
  vat: 0,
  gross: 0,
  before: 0,
  discount: 0,
};

/** What the customer is let off a job, as a document's calculation takes it. */
type JobDiscount = {
  /** Off its prices (kuruş), with their VAT in it when they have it. */
  readonly amount: number;
  /** What the customer's part was to come to with it, when it was let off to the kuruş. */
  readonly settled: number | null;
};

type OrderAmounts = {
  /** What the customer is let off the job ("İndirim"); null for a job without one. */
  readonly discountOf: (orderId: string) => JobDiscount | null;
  /** Lets the customer off this much, or nothing (0). */
  readonly setDiscount: (orderId: string, discount: JobDiscount) => void;
  /** Whether the job's prices have their VAT in them ("KDV dahil"; they do unless said). */
  readonly isVatIncluded: (orderId: string) => boolean;
  readonly setVatIncluded: (orderId: string, isIncluded: boolean) => void;
  /** Whether the job is of a version that priced it without the VAT: a service comes so too. */
  readonly isPricedNet: (orderId: string) => boolean;
  /** The job's amount as its invoice comes to. */
  readonly of: (orderId: string) => OrderAmount;
  /** Marks a job so: made of an earlier version's quote, whose prices are without the VAT. */
  readonly setPricedNet: (orderId: string) => void;
  /** The net its coverage takes; an earlier version's job may have rows the customer pays. */
  readonly coveredNet: (orderId: string) => number;
  /** Writes the job's amount again: the lists, the papers and the reports read it. */
  readonly write: (orderId: string) => void;
};

/** A line's own discount as a document's line takes it; none for a line without one. */
const discountRatesOf = (line: { readonly discountRate: number }): number[] =>
  line.discountRate > 0 ? [line.discountRate] : [];

type PricedLine = Pick<
  WorkOrderLine,
  "quantity" | "unitPrice" | "discountRate" | "vatRate"
>;

/** A job's discount as a document takes it: never more than its lines (`whole`) come to. */
const discountOn = (
  amount: number,
  whole: number
): { documentDiscount?: { amount: Kurus } } =>
  amount > 0 && whole > 0
    ? { documentDiscount: { amount: Math.min(amount, whole) as Kurus } }
    : {};

/** A job's lines as a document calculates them: the job, its papers and its prim read this alone. */
const calculated = (
  lines: readonly PricedLine[],
  pricesIncludeVat: boolean,
  date: string,
  discount: ReturnType<typeof discountOn> = {}
) =>
  calculateCommercialDocument({
    date,
    pricesIncludeVat,
    ...discount,
    lines: lines.map((line) => ({
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      // Only an earlier version's line has a discount of its own.
      discountRates: discountRatesOf(line),
      vatRate: line.vatRate,
    })) as unknown as LineInput[],
  });

/** One line's amount after its discount, without its VAT (kuruş): what its paper's row says. */
const lineBase = (line: PricedLine, pricesIncludeVat: boolean): number =>
  // Lira amounts depend on no day.
  calculated([line], pricesIncludeVat, "2000-01-01").result.lines[0]
    ?.base as number;

/**
 * A job's amounts (engine document section 5.2, KDV). Its lines and its labour are priced as they
 * are typed; whether the VAT is in them or comes on top is asked once, at Teslim et, for the whole
 * job (`service_work_order_vat`). The amounts are the invoice's own calculation
 * (domain-commercial-document), so the job, its debt and its invoice always come to the same
 * kuruş; `service_work_order_amount` keeps them.
 */
const orderAmounts = (world: ServiceWorld): OrderAmounts => {
  const { workOrders } = world.services;
  const { context } = world.engine;
  const onTop = createStore<{
    id: string;
    version: number;
    work_order_id: string;
    is_priced_net: number | boolean;
  }>(context.data, SERVICE_TABLE.service_work_order_vat);
  const discounts = createStore<
    JobDiscount & { id: string; version: number; work_order_id: string }
  >(context.data, SERVICE_TABLE.service_work_order_discount);
  const discountRow = (orderId: string) =>
    discounts.list({ where: "work_order_id = ?", params: [orderId] })[0];
  const rowOf = (orderId: string) =>
    onTop.list({ where: "work_order_id = ?", params: [orderId] })[0];
  const wasPricedNet = context.db.prepare(
    "SELECT 1 FROM service_work_order_vat WHERE work_order_id = ? AND is_priced_net = 1"
  );
  const isVatIncluded = (orderId: string): boolean =>
    rowOf(orderId) === undefined;

  const amountOf = (
    orderId: string,
    pricesIncludeVat: boolean,
    isCoveredOnly = false
  ): OrderAmount => {
    // A removed job comes to nothing: its lines went with it.
    const lines =
      workOrders.getWorkOrder({ id: orderId }) === null
        ? []
        : workOrders
            .listLines({ workOrderId: orderId })
            .filter((line) => !isCoveredOnly || line.coverageIncluded);
    if (lines.length === 0) return NOTHING;
    const { result, totals } = calculated(
      lines,
      pricesIncludeVat,
      world.today(),
      isCoveredOnly
        ? {}
        : discountOn(
            discountRow(orderId)?.amount ?? 0,
            // A line's net is its price after its own discount, as a document adds it up.
            lines.reduce((sum, { net }) => sum + net, 0)
          )
    );
    const netOf = (isPart: boolean): number =>
      result.lines.reduce(
        (sum, line, index) =>
          (lines[index]?.kind === "part") === isPart ? sum + line.base : sum,
        0
      );
    return {
      labour: netOf(false),
      part: netOf(true),
      net: totals.subtotal,
      vat: totals.vatTotal,
      gross: totals.payable,
      before: lines.reduce((sum, { net }) => sum + net, 0),
      discount: totals.documentDiscount,
    };
  };

  const told = context.db.prepare(
    `SELECT a.labour_net AS labour, a.part_net AS part, a.net, a.vat, a.gross,
        (SELECT COUNT(*) FROM workorder_line l
          WHERE l.work_order_id = a.work_order_id AND l.deleted_at IS NULL) AS lines
       FROM service_work_order_amount a WHERE a.work_order_id = ? AND ${earlierJobSql("a.work_order_id")}`
  );
  /**
   * An earlier version rounded a job's VAT over the whole job, an invoice does by the line: while
   * the work is the same, what the reports told stays, a kuruş off its lines' or not.
   */
  const isToldAlready = (orderId: string, amount: OrderAmount): boolean => {
    const row = told.get(orderId) as
      (OrderAmount & { lines: number }) | undefined;
    return (
      row !== undefined &&
      row.labour === amount.labour &&
      row.part === amount.part &&
      Math.abs(row.vat - amount.vat) <= row.lines
    );
  };

  const of: OrderAmounts["of"] = (orderId) =>
    amountOf(orderId, isVatIncluded(orderId));

  return {
    discountOf: (orderId) => {
      const row = discountRow(orderId);
      return row === undefined
        ? null
        : { amount: row.amount, settled: row.settled };
    },
    setDiscount: (orderId, { amount, settled }) => {
      const row = discountRow(orderId);
      if (row !== undefined) discounts.remove(row.id, row.version);
      if (amount > 0)
        discounts.insert({ work_order_id: orderId, amount, settled });
    },
    isVatIncluded,
    setVatIncluded: (orderId, isIncluded) => {
      const row = rowOf(orderId);
      if (isIncluded && row !== undefined) onTop.remove(row.id, row.version);
      if (!isIncluded && row === undefined)
        onTop.insert({
          work_order_id: orderId,
          // Said to be in the prices and then on top again: the job is what it was.
          is_priced_net: wasPricedNet.get(orderId) !== undefined,
        });
    },
    isPricedNet: (orderId) => Number(rowOf(orderId)?.is_priced_net ?? 0) === 1,
    setPricedNet: (orderId) => {
      onTop.insert({ work_order_id: orderId, is_priced_net: true });
    },
    of,
    coveredNet: (orderId) =>
      amountOf(orderId, isVatIncluded(orderId), true).net,
    write: (orderId) => {
      const amount = of(orderId);
      if (isToldAlready(orderId, amount)) return;
      context.db
        .prepare(
          `INSERT INTO service_work_order_amount
             (work_order_id, labour_net, part_net, net, vat, gross) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (work_order_id) DO UPDATE SET labour_net = excluded.labour_net,
             part_net = excluded.part_net, net = excluded.net, vat = excluded.vat,
             gross = excluded.gross`
        )
        .run(
          orderId,
          amount.labour,
          amount.part,
          amount.net,
          amount.vat,
          amount.gross
        );
    },
  };
};

export type { JobDiscount, OrderAmount, OrderAmounts };
export { discountOn, discountRatesOf, lineBase, orderAmounts };
