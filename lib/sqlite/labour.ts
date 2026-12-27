import type { WorkOrderLine } from "@handijitcom/domain-work-order";

import type { ServiceWorld } from "./world";

/** One of something (`Qty4`). */
const ONE = 10_000;

/** Where a line stands on a job's papers: the parts, the services, then the labour. */
const placeOf = ({ kind }: { readonly kind: string }): number =>
  ["part", "service", "labour"].indexOf(kind);

/** What a job's labour is set to; what is left out stays as it is. */
type LabourChange = {
  readonly unitPrice?: number | undefined;
  readonly employee?: string | null | undefined;
};

type Labour = {
  /** The job's one labour line, while it has an amount or a staff member. */
  readonly of: (orderId: string) => WorkOrderLine | undefined;
  /** Sets the job's labour; without an amount and a staff member it has none. */
  readonly set: (orderId: string, change: LabourChange) => string | null;
  /** The job's one staff member; null when an earlier version's has several, each on their rows. */
  readonly employeeOf: (orderId: string) => string | null;
};

/**
 * A job's one labour (engine document section 5.2): the amount typed for work of no list and the
 * job's one staff member, kept as the work order's single labour line. The staff member is the
 * services' too: the prim counts them together, so each service line carries the same one.
 */
const labourOf = (world: ServiceWorld): Labour => {
  const { workOrders } = world.services;

  const of: Labour["of"] = (orderId) =>
    workOrders
      .listLines({ workOrderId: orderId })
      .find((line) => line.kind === "labour");
  const set: Labour["set"] = (orderId, change) => {
    const line = of(orderId);
    const unitPrice = change.unitPrice ?? line?.unitPrice ?? 0;
    const employeeId =
      change.employee === undefined
        ? (line?.employeeId ?? null)
        : change.employee;
    if (change.employee !== undefined)
      for (const service of workOrders
        .listLines({ workOrderId: orderId })
        .filter(
          (each) => each.kind === "service" && each.employeeId !== employeeId
        ))
        workOrders.updateLine({
          id: service.id,
          version: service.version,
          employeeId,
        } as never);
    if (unitPrice === 0 && employeeId === null) {
      if (line !== undefined) {
        workOrders.removeLine({ id: line.id, version: line.version });
        world.registry.settle.order?.(orderId);
      }
      return null;
    }
    const fields = {
      unitPrice,
      // The company's rate as the labour is first written; it stays the line's own.
      vatRate: line?.vatRate ?? world.vatRate(),
      employeeId,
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
    employeeOf: (orderId) => {
      const [first, ...others] = new Set(
        workOrders
          .listLines({ workOrderId: orderId })
          .filter((line) => line.kind !== "part" && line.employeeId !== null)
          .map((line) => line.employeeId)
      );
      return others.length === 0 ? (first ?? null) : null;
    },
  };
};

export type { Labour, LabourChange };
export { labourOf, placeOf };
