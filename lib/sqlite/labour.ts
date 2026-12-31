import type { WorkOrderLine } from "@handijitcom/domain-work-order";
import { jobLabour } from "@handijitcom/engine-service-and-work-order";

import type { ServiceWorld } from "./world";

/** The labour names offered as one is typed. */
const NAMES_OFFERED = 100;

/** The last lines written are read for them, some years of a workshop's: never all there are. */
const LINES_READ = 20_000;

/** One of something (`Qty4`). */
const ONE = 10_000;

/** Where a line stands on a job's papers: the parts, the services, then the labour. */
const placeOf = ({ kind }: { readonly kind: string }): number =>
  ["part", "service", "labour"].indexOf(kind);

/** What a job's labour is set to; what is left out stays as it is. */
type LabourChange = {
  readonly unitPrice?: number | undefined;
  /** What the whole labour comes to, in kuruş: the rows picked from cards and the labour itself. */
  readonly total?: number | undefined;
  /** What the work was ("motor indirme"); empty is the plain "İşçilik". */
  readonly name?: string | undefined;
  readonly employee?: string | null | undefined;
};

type Labour = {
  /** The job's one labour line, while it has an amount or a staff member. */
  readonly of: (orderId: string) => WorkOrderLine | undefined;
  /** Sets the job's labour; without a name, an amount and a staff member it has none. */
  readonly set: (orderId: string, change: LabourChange) => string | null;
  /** The names labours were given before, the most used first. */
  readonly names: () => readonly string[];
  /** The job's one staff member; null when an earlier version's has several, each on their rows. */
  readonly employeeOf: (orderId: string) => string | null;
};

/**
 * A job's one labour (engine document section 5.2): the amount typed for work of no list with the
 * name it was given, and the
 * job's one staff member, kept as the work order's single labour line. The staff member is the
 * services' too: the prim counts them together, so each service line carries the same one.
 */
const labourOf = (world: ServiceWorld): Labour => {
  const { workOrders } = world.services;

  const of: Labour["of"] = (orderId) =>
    workOrders
      .listLines({ workOrderId: orderId })
      .find((line) => line.kind === "labour");
  const employeeOf = (orderId: string): string | null => {
    const [first, ...others] = new Set(
      workOrders
        .listLines({ workOrderId: orderId })
        .filter((line) => line.kind !== "part" && line.employeeId !== null)
        .map((line) => line.employeeId)
    );
    return others.length === 0 ? (first ?? null) : null;
  };
  /**
   * Spreads the whole labour's amount over its rows, each kept with its name and its support: what
   * is over them is the labour line's (answered, in kuruş), what is under them goes off the last
   * ones first. A row of several, of hours or with a discount may not come to it exactly: it is
   * emptied, and the labour line takes what is left.
   */
  const spread = (orderId: string, total: number): number => {
    const rows = workOrders
      .listLines({ workOrderId: orderId })
      .filter((line) => line.kind === "service");
    let over = rows.reduce((sum, { net }) => sum + net, 0) - total;
    for (const row of rows.toReversed()) {
      if (over <= 0) break;
      const isExact = row.quantity === ONE && row.discountRate === 0;
      const left = isExact ? Math.max(0, row.net - over) : 0;
      over -= row.net - left;
      workOrders.updateLine({
        id: row.id,
        version: row.version,
        unitPrice: left * 100,
      } as never);
    }
    return Math.max(0, -over);
  };
  const set: Labour["set"] = (orderId, change) => {
    const own =
      change.total === undefined ? null : spread(orderId, change.total);
    const line = of(orderId);
    const unitPrice =
      own === null ? (change.unitPrice ?? line?.unitPrice ?? 0) : own * 100;
    const plain = world.texts.labour;
    const description =
      change.name === undefined
        ? (line?.description ?? plain)
        : change.name.trim() || plain;
    const employeeId =
      change.employee === undefined
        ? (line?.employeeId ?? employeeOf(orderId))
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
    // One of no name and no amount is there for its staff member alone; the rows say theirs.
    const isNobodys =
      employeeId === null ||
      (line === undefined && change.employee === undefined);
    if (unitPrice === 0 && isNobodys && description === plain) {
      if (line !== undefined) {
        workOrders.removeLine({ id: line.id, version: line.version });
        world.registry.settle.order?.(orderId);
      }
      return null;
    }
    const fields = {
      description,
      unitPrice,
      // The company's rate as the labour is first written; it stays the line's own.
      vatRate: line?.vatRate ?? world.vatRate(),
      employeeId,
      // The amount typed is the labour's whole: an earlier version's hours or discount are in it.
      ...(own === null
        ? {}
        : { quantity: ONE, unitCode: "C62", discountRate: 0 }),
    };
    return line === undefined
      ? workOrders.addLine({
          ...fields,
          workOrderId: orderId,
          kind: "labour",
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
    // An earlier version's named labours are rows of no card.
    names: () =>
      (
        world.engine.context.db
          .prepare(
            `SELECT description AS name FROM workorder_line
              WHERE rowid > (SELECT MAX(rowid) FROM workorder_line) - ${String(LINES_READ)}
                AND deleted_at IS NULL AND description <> ''
                AND (kind = 'labour' OR (kind = 'service' AND item_id IS NULL))
                AND description <> ?
              GROUP BY description ORDER BY COUNT(*) DESC, MAX(id) DESC LIMIT ?`
          )
          .all(world.texts.labour, NAMES_OFFERED) as { name: string }[]
      ).map(({ name }) => name),
    employeeOf,
  };
};

export type { Labour, LabourChange };
/** Whether a job's line has something to say on paper: not a labour kept for its staff member alone. */
const isOnPaper = (
  world: ServiceWorld,
  line: Pick<WorkOrderLine, "kind" | "net" | "description">
): boolean =>
  line.kind !== "labour" ||
  line.net !== 0 ||
  line.description !== world.texts.labour;

type PaperLine = Pick<
  WorkOrderLine,
  "kind" | "description" | "quantity" | "unitCode" | "unitPrice" | "net"
>;

/** A job's lines on a paper of today: its parts, then its labour as one, by the names it has. */
const paperLines = (
  world: ServiceWorld,
  lines: readonly PaperLine[]
): readonly Omit<PaperLine, "kind">[] => {
  const plain = world.texts.labour;
  const { net, names } = jobLabour(lines, plain);
  return [
    ...lines
      .filter(({ kind }) => kind === "part")
      .map(({ description, quantity, unitCode, unitPrice, net: own }) => ({
        description,
        quantity,
        unitCode,
        unitPrice,
        net: own,
      })),
    ...(net === 0 && names.length === 0
      ? []
      : [
          {
            description: [plain, names.join(", ")].filter(Boolean).join(" · "),
            quantity: ONE,
            unitCode: "C62",
            unitPrice: net * 100,
            net,
          },
        ]),
  ];
};

export { isOnPaper, labourOf, paperLines, placeOf };
