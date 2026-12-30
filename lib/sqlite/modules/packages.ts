import { createStore } from "@handijitcom/data/sqlite";
import type { WorkOrderEvent } from "@handijitcom/domain-work-order";
import { withoutVat } from "@handijitcom/engine-service-and-work-order";

import { labourOf } from "../labour";
import { orderAmounts } from "../order-amount";
import { SERVICE_TABLE } from "../schema";
import type { ServiceWorld } from "../world";
import { cardUnitCode } from "../unit-code";

type UseRow = {
  id: string;
  version: number;
  work_order_id: string;
  package_id: string;
  part_id: string;
  included: number;
  line_id: string;
  /** How much of the part goes over what the package includes (`Qty4`). */
  over: number;
  /** The line that charges it, "Paket aşımı"; null for none. */
  over_line_id: string | null;
};

/** A package picked on a work order: each part's line with what the package includes of it. */
type PackageUse = {
  readonly workOrder: string;
  readonly package: string;
  readonly parts: readonly {
    readonly line: string;
    readonly part: string;
    readonly included: number;
  }[];
};

/** What the work order's lines ask of the installation packages. */
type PackagePort = {
  /** Whether a Hizmet card is a montaj paketi. */
  readonly isPackage: (service: string) => boolean;
  /** A package was picked on a work order: its parts' lines are kept with what it includes. */
  readonly added: (use: PackageUse) => void;
  /** A line is being removed: what it went over its package by goes with it. */
  readonly removing: (line: string) => void;
  /** A package's own quantity went from one to another: what it includes of its parts goes with it. */
  readonly scaled: (lines: readonly string[], from: number, to: number) => void;
  /** What the package of a part line includes of it (`Qty4`), by line; lines of none left out. */
  readonly included: (lines: readonly string[]) => ReadonlyMap<string, number>;
};

/**
 * Montaj paketleri (kombi servis, engine document sections 1.1 and 5.2). A package is a Hizmet
 * card whose price includes its parts up to their quantities (`service_package`,
 * `catalog.service.save` `isPackage`). Picked on a work order (`workorder.line.addService`), its
 * parts come as lines at no price, each kept with what the package includes
 * (`service_package_use`). What a part line uses beyond it is a line of its own among the
 * services, "Paket aşımı: <part>", at the part's own price: its quantity follows the part's, a
 * price the user typed stays, and it goes when the quantity falls back or the part is removed.
 * Two of a package include twice of its parts; a package removed takes its parts with it.
 */
const registerPackages = (world: ServiceWorld): void => {
  const { workOrders } = world.services;
  const db = world.engine.context.db;
  const labour = labourOf(world);
  const amounts = orderAmounts(world);
  const uses = createStore<UseRow>(
    world.engine.context.data,
    SERVICE_TABLE.service_package_use
  );
  const live = (where: string, params: readonly string[]): UseRow[] =>
    uses.list({
      where: `${where} AND deleted_at IS NULL`,
      params: [...params],
    });

  const lineOf = (lineId: string | null) =>
    lineId === null ? null : workOrders.getLine({ id: lineId });

  /** The part line's excess, set again from its quantity. */
  const settle = (use: UseRow, quantity: number): void => {
    const over = Math.max(0, quantity - use.included);
    if (over === use.over) return;
    const line = lineOf(use.over_line_id);
    if (over === 0) {
      uses.update(use.id, use.version, { over, over_line_id: null });
      if (line !== null)
        workOrders.removeLine({ id: line.id, version: line.version });
      return;
    }
    if (line !== null) {
      uses.update(use.id, use.version, { over });
      workOrders.updateLine({
        id: line.id,
        version: line.version,
        quantity: over,
      } as never);
      return;
    }
    const part = db
      .prepare(
        `SELECT p.name AS name, p.base_unit_id AS unit, COALESCE(v.sale_price, 0) AS price
           FROM product_product p JOIN product_variant v ON v.product_id = p.id
          WHERE p.id = ? ORDER BY v.sort LIMIT 1`
      )
      .get(use.part_id) as { name: string; unit: string; price: number };
    const vatRate = world.vatRate();
    const added = workOrders.addLine({
      workOrderId: use.work_order_id,
      kind: "service",
      description: world.texts.packageOver.replace("{part}", part.name),
      quantity: over,
      unitCode: cardUnitCode(world, part.unit),
      unitPrice: amounts.isVatIncluded(use.work_order_id)
        ? part.price
        : withoutVat(part.price, vatRate),
      vatRate,
      employeeId: labour.employeeOf(use.work_order_id),
    } as never).id;
    uses.update(use.id, use.version, { over, over_line_id: added });
  };

  world.engine.context.events.on("workorder.line.saved", (raised) => {
    const event = raised as unknown as Extract<
      WorkOrderEvent,
      { type: "workorder.line.saved" }
    >;
    for (const use of live("line_id = ?", [event.lineId]))
      settle(
        use,
        (
          workOrders.getLine({ id: use.line_id }) as NonNullable<
            ReturnType<typeof workOrders.getLine>
          >
        ).quantity
      );
  });

  const port: PackagePort = {
    isPackage: (service) =>
      db
        .prepare(
          "SELECT 1 FROM service_package WHERE product_id = ? AND deleted_at IS NULL"
        )
        .get(service) !== undefined,
    added: (use) => {
      for (const part of use.parts) {
        uses.insert({
          work_order_id: use.workOrder,
          package_id: use.package,
          part_id: part.part,
          included: part.included,
          line_id: part.line,
          over: 0,
          over_line_id: null,
        });
      }
    },
    removing: (line) => {
      for (const use of live("line_id = ?", [line])) {
        settle(use, 0);
        const { version } = uses.get(use.id) as UseRow;
        uses.remove(use.id, version);
      }
    },
    scaled: (lines, from, to) => {
      for (const line of lines)
        for (const use of live("line_id = ?", [line])) {
          const included = Math.round((use.included * to) / from);
          const { id, version, quantity } = lineOf(line) as NonNullable<
            ReturnType<typeof lineOf>
          >;
          uses.update(use.id, use.version, { included });
          // Used as the package had it: two packages use twice of it. Another quantity was typed.
          if (quantity === use.included)
            workOrders.updateLine({
              id,
              version,
              quantity: included,
            } as never);
          else settle(uses.get(use.id) as UseRow, quantity);
        }
    },
    included: (lines) =>
      new Map(
        lines.length === 0
          ? []
          : live(`line_id IN (${lines.map(() => "?").join(", ")})`, lines).map(
              (use) => [use.line_id, use.included] as const
            )
      ),
  };
  world.registry.packages.port = port;
};

export type { PackagePort, PackageUse };
export { registerPackages };
