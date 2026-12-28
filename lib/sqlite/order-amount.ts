import { formatPct } from "@handijitcom/app-kit";
import { createStore } from "@handijitcom/data/sqlite";
import { calculateCommercialDocument } from "@handijitcom/domain-commercial-document";
import type {
  DocumentDiscount,
  LineInput,
} from "@handijitcom/domain-commercial-document";
import type {
  WorkOrderCoverage,
  WorkOrderLine,
} from "@handijitcom/domain-work-order";

import { earlierJobSql } from "./earlier-jobs";
import { splitPayers } from "./payer-split";
import type { PlanLine } from "./payer-split";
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
  /** What its papers call it: "İskonto (%10)", "İskonto". */
  readonly discountName: string;
};

/** What the papers call what the customer is let off. */
const DISCOUNT = "İskonto";

const NOTHING: OrderAmount = {
  labour: 0,
  part: 0,
  net: 0,
  vat: 0,
  gross: 0,
  before: 0,
  discount: 0,
  discountName: DISCOUNT,
};

/**
 * What the customer is let off a job ("İskonto"): a percent of their part of it, an amount, or a
 * percent and what was let off over it at the delivery.
 */
type JobDiscount = {
  /** Its percent (Pct2), taken again whenever the lines change; null for none. */
  readonly rate: number | null;
  /** Off its prices (kuruş), over the percent, with their VAT in it when they have it. */
  readonly amount: number;
  /** What the customer's part was to come to with it, when it was let off to the kuruş. */
  readonly settled: number | null;
};

type OrderAmounts = {
  /** What the customer is let off the job ("İskonto"); null for a job without one. */
  readonly discountOf: (orderId: string) => JobDiscount | null;
  /** Lets the customer off this much; null for nothing. */
  readonly setDiscount: (orderId: string, discount: JobDiscount | null) => void;
  /** What the customer's part of the job comes to in its own prices: no discount is over it. */
  readonly customerPart: (orderId: string) => number;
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

/** What lines come to in their own prices, before the job's discount. */
const wholeOf = (lines: readonly PlanLine[]): number =>
  lines.reduce(
    (sum, line) => sum + (line.kind === "line" ? line.line.net : line.amount),
    0
  );

/** A planned line's price as a document takes it; a share is one unit of its amount. */
const pricedLine = (line: PlanLine): PricedLine =>
  line.kind === "line"
    ? line.line
    : {
        quantity: 10_000 as never,
        unitPrice: (line.amount * 100) as never,
        discountRate: 0 as never,
        vatRate: line.vatRate as never,
      };

/** A job's lines as a document calculates them: the job, its papers and its prim read this alone. */
const calculated = (
  lines: readonly PricedLine[],
  pricesIncludeVat: boolean,
  date: string,
  documentDiscount: DocumentDiscount | null = null
) =>
  calculateCommercialDocument({
    date,
    pricesIncludeVat,
    documentDiscount,
    lines: lines.map((line) => ({
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      // Only an earlier version's line has a discount of its own.
      discountRates: discountRatesOf(line),
      vatRate: line.vatRate,
    })) as unknown as LineInput[],
  });

/**
 * A job's discount as a document takes it, off lines that come to `whole`. A percent alone goes as
 * one, so its papers say it; the document's own calculation says what it comes to where an amount
 * was let off over it. Never more than the lines are.
 */
const discountOn = (
  discount: Pick<JobDiscount, "rate" | "amount"> | null,
  whole: number
): DocumentDiscount | null => {
  if (discount === null || whole <= 0) return null;
  const { rate, amount } = discount;
  if (rate !== null && amount === 0) return { rate } as DocumentDiscount;
  return {
    amount: Math.min(amount + percentOff(rate, whole), whole),
  } as DocumentDiscount;
};

/** The discount as its field shows it: what comes to one figure is a percent or an amount. */
const typedDiscount = (
  discount: JobDiscount | null,
  /** What it comes to (kuruş). */
  total: number
): { readonly rate: number } | { readonly amount: number } | null =>
  discount === null || (total === 0 && discount.rate === null)
    ? null
    : discount.rate !== null && discount.amount === 0
      ? { rate: discount.rate }
      : { amount: total };

/** What its papers call it: "İskonto (%10)", "İskonto". */
const discountNameOf = (discount: JobDiscount | null): string =>
  discount !== null && discount.rate !== null && discount.amount === 0
    ? `${DISCOUNT} (${formatPct(discount.rate as never)})`
    : DISCOUNT;

/** What a percent of lines that come to `whole` is (kuruş). */
const percentOff = (rate: number | null, whole: number): number =>
  rate === null
    ? 0
    : calculated(
        [
          pricedLine({
            kind: "share",
            share: "cap",
            vatRate: 0,
            amount: whole,
          }),
        ],
        true,
        "2000-01-01",
        { rate } as DocumentDiscount
      ).totals.documentDiscount;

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

  /** The customer's lines of a job: all of them, but where its coverage has another payer. */
  const customerLines = (orderId: string): readonly PlanLine[] => {
    // Every order the engine opens has its coverage.
    const coverage = workOrders.getCoverage({
      workOrderId: orderId,
    }) as WorkOrderCoverage;
    return (
      splitPayers(
        coverage,
        workOrders.listLines({ workOrderId: orderId })
      ).find(({ payer }) => payer === "customer")?.lines ?? []
    );
  };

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
      world.today()
    );
    const partNet = (rate?: number): number =>
      result.lines.reduce(
        (sum, line, index) =>
          lines[index]?.kind === "part" &&
          (rate === undefined ||
            (lines[index].coverageIncluded && lines[index].vatRate === rate))
            ? sum + line.base
            : sum,
        0
      );
    const before = lines.reduce((sum, { net }) => sum + net, 0);
    const whole: OrderAmount = {
      labour: totals.subtotal - partNet(),
      part: partNet(),
      net: totals.subtotal,
      vat: totals.vatTotal,
      gross: totals.payable,
      before,
      discount: 0,
      discountName: discountNameOf(null),
    };
    const row = isCoveredOnly ? undefined : discountRow(orderId);
    if (row === undefined) return whole;
    // Only the customer is let off: an insurer or a fleet pays its own part as it is.
    const own = customerLines(orderId);
    const priced = own.map(pricedLine);
    const off = discountOn(row, wholeOf(own));
    if (off === null) return whole;
    const full = calculated(priced, pricesIncludeVat, world.today());
    const less = calculated(priced, pricesIncludeVat, world.today(), off);
    /** What the discount takes of the parts: a line's own, a share's as the lines it is of are. */
    const partOff = own.reduce((sum, line, index) => {
      const base =
        (full.result.lines[index]?.base ?? 0) -
        (less.result.lines[index]?.base ?? 0);
      if (line.kind === "line")
        return lines.find(({ id }) => id === line.line.id)?.kind === "part"
          ? sum + base
          : sum;
      const covered = result.lines.reduce(
        (all, { base: each }, at) =>
          lines[at]?.coverageIncluded === true &&
          lines[at].vatRate === line.vatRate
            ? all + each
            : all,
        0
      );
      return sum + Math.round((base * partNet(line.vatRate)) / covered);
    }, 0);
    const net = whole.net - (full.totals.subtotal - less.totals.subtotal);
    return {
      labour: net - (whole.part - partOff),
      part: whole.part - partOff,
      net,
      vat: whole.vat - (full.totals.vatTotal - less.totals.vatTotal),
      gross: whole.gross - (full.totals.payable - less.totals.payable),
      before,
      discount: less.totals.documentDiscount,
      discountName: discountNameOf(row),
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
        : { rate: row.rate, amount: row.amount, settled: row.settled };
    },
    setDiscount: (orderId, discount) => {
      const row = discountRow(orderId);
      if (row !== undefined) discounts.remove(row.id, row.version);
      if (discount !== null)
        discounts.insert({ work_order_id: orderId, ...discount });
    },
    customerPart: (orderId) => wholeOf(customerLines(orderId)),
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
export {
  typedDiscount,
  discountOn,
  discountRatesOf,
  lineBase,
  orderAmounts,
  percentOff,
  wholeOf,
};
