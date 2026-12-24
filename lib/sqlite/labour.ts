import { createStore } from "@handijitcom/data/sqlite";
import type { WorkOrderLine } from "@handijitcom/domain-work-order";

import { SERVICE_TABLE } from "./schema";
import type { ServiceWorld } from "./world";

/** One of something (`Qty4`). */
const ONE = 10_000;

/** The VAT of a labour amount typed before any service was picked. */
const LABOUR_VAT = 2_000;

/** A price with VAT as the line's net price (`Price4`): the line adds its VAT. */
const netOf = (gross: number, vatRate: number): number =>
  Math.round((gross * ONE) / (ONE + vatRate));

/** What a job's labour is set to; what is left out stays as it is. */
type LabourChange = {
  readonly unitPrice?: number | undefined;
  readonly vatRate?: number | undefined;
  readonly employee?: string | null | undefined;
  readonly partClass?: string | null | undefined;
};

type Labour = {
  /** The job's one labour line, while it has an amount or a staff member. */
  readonly of: (orderId: string) => WorkOrderLine | undefined;
  /** Sets the job's labour; without an amount and a staff member it has none. */
  readonly set: (orderId: string, change: LabourChange) => string | null;
  /** The VAT the job's labour carries: its own, or `fallback` while it has no amount. */
  readonly vatOf: (orderId: string, fallback?: number) => number;
  /** Adds (or takes back, never below nothing) a net amount at the labour's VAT. */
  readonly add: (orderId: string, net: number, vatRate: number) => void;
  /** Keeps a service picked on the job: its hours plan it; they go with its labour. */
  readonly pick: (orderId: string, service: string) => void;
};

/**
 * A job's one labour (engine document section 5.2): its amount, its staff member and its VAT rate,
 * kept as the work order's single labour line. What a service costs, what a package's part goes
 * over by and what an outside repair is charged at are all in this one amount.
 */
const labourOf = (world: ServiceWorld): Labour => {
  const { workOrders } = world.services;
  const picked = createStore<{
    id: string;
    version: number;
    work_order_id: string;
    service_id: string;
  }>(world.engine.context.data, SERVICE_TABLE.service_work_order_service);

  const of: Labour["of"] = (orderId) =>
    workOrders
      .listLines({ workOrderId: orderId })
      .find((line) => line.kind === "labour");
  const vatOf: Labour["vatOf"] = (orderId, fallback = LABOUR_VAT) => {
    const line = of(orderId);
    return line === undefined || line.unitPrice === 0 ? fallback : line.vatRate;
  };
  const set: Labour["set"] = (orderId, change) => {
    const line = of(orderId);
    const unitPrice = change.unitPrice ?? line?.unitPrice ?? 0;
    const employeeId =
      change.employee === undefined
        ? (line?.employeeId ?? null)
        : change.employee;
    if (unitPrice === 0 && employeeId === null) {
      if (line !== undefined) {
        workOrders.removeLine({ id: line.id, version: line.version });
        world.registry.debts.port?.sync(orderId);
      }
      for (const row of picked.list({
        where: "work_order_id = ?",
        params: [orderId],
      }))
        picked.remove(row.id, row.version);
      return null;
    }
    const fields = {
      unitPrice,
      vatRate: change.vatRate ?? line?.vatRate ?? LABOUR_VAT,
      employeeId,
      ...(change.partClass === undefined
        ? {}
        : { partClass: change.partClass }),
    };
    return line === undefined
      ? workOrders.addLine({
          ...fields,
          workOrderId: orderId,
          kind: "labour",
          description: world.texts.labour,
          quantity: ONE,
          unitCode: "C62",
        } as never).id
      : workOrders.updateLine({
          ...fields,
          id: line.id,
          version: line.version,
        } as never).id;
  };
  return {
    of,
    set,
    vatOf,
    add: (orderId, net, vatRate) => {
      set(orderId, {
        unitPrice: Math.max(0, (of(orderId)?.unitPrice ?? 0) + net),
        vatRate,
      });
    },
    pick: (orderId, service) => {
      picked.insert({ work_order_id: orderId, service_id: service });
    },
  };
};

export type { Labour, LabourChange };
export { labourOf, netOf };
