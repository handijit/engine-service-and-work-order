import { createStore } from "@handijitcom/data/sqlite";
import { calculateCommercialDocument } from "@handijitcom/domain-commercial-document";
import type { LineInput } from "@handijitcom/domain-commercial-document";

import { SERVICE_TABLE } from "./schema";
import type { ServiceWorld } from "./world";

/** What a job comes to (kuruş): its net of VAT, by kind too, its VAT and what is paid. */
type OrderAmount = {
  readonly labour: number;
  readonly part: number;
  readonly net: number;
  readonly vat: number;
  readonly gross: number;
};

const NOTHING: OrderAmount = { labour: 0, part: 0, net: 0, vat: 0, gross: 0 };

type OrderAmounts = {
  /** Whether the job's prices have their VAT in them ("KDV dahil"; they do unless said). */
  readonly isVatIncluded: (orderId: string) => boolean;
  readonly setVatIncluded: (orderId: string, isIncluded: boolean) => void;
  /** The job's amount as its invoice comes to, as it stands or with the VAT in or on top. */
  readonly of: (orderId: string, isVatIncluded?: boolean) => OrderAmount;
  /** Writes the job's amount again: the lists, the papers and the reports read it. */
  readonly write: (orderId: string) => void;
};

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
  }>(context.data, SERVICE_TABLE.service_work_order_vat);
  const rowOf = (orderId: string) =>
    onTop.list({ where: "work_order_id = ?", params: [orderId] })[0];
  const isVatIncluded = (orderId: string): boolean =>
    rowOf(orderId) === undefined;

  const of: OrderAmounts["of"] = (
    orderId,
    pricesIncludeVat = isVatIncluded(orderId)
  ) => {
    // A removed job comes to nothing: its lines went with it.
    const lines =
      workOrders.getWorkOrder({ id: orderId }) === null
        ? []
        : workOrders.listLines({ workOrderId: orderId });
    if (lines.length === 0) return NOTHING;
    const { result, totals } = calculateCommercialDocument({
      date: world.today(),
      pricesIncludeVat,
      lines: lines.map((line) => ({
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        // A line has no discount of its own: its price is typed as it is.
        discountRates: [],
        vatRate: line.vatRate,
      })) as unknown as LineInput[],
    });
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
    };
  };

  return {
    isVatIncluded,
    setVatIncluded: (orderId, isIncluded) => {
      const row = rowOf(orderId);
      if (isIncluded && row !== undefined) onTop.remove(row.id, row.version);
      if (!isIncluded && row === undefined)
        onTop.insert({ work_order_id: orderId });
    },
    of,
    write: (orderId) => {
      const amount = of(orderId);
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

export type { OrderAmount, OrderAmounts };
export { orderAmounts };
