import { createStore } from "@handijitcom/data/sqlite";
import type { WorkOrderEvent } from "@handijitcom/domain-work-order";

import { labourOf, netOf } from "../labour";
import { SERVICE_TABLE } from "../schema";
import type { ServiceWorld } from "../world";

type UseRow = {
  id: string;
  version: number;
  work_order_id: string;
  package_id: string;
  part_id: string;
  included: number;
  line_id: string;
  charged: number;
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
  /** A line is being removed: what it went over its package by leaves the labour. */
  readonly removing: (line: string) => void;
  /** What the package of a part line includes of it (`Qty4`), by line; lines of none left out. */
  readonly included: (lines: readonly string[]) => ReadonlyMap<string, number>;
};

/**
 * Montaj paketleri (kombi servis, engine document sections 1.1 and 5.2). A package is a Hizmet
 * card whose price includes its parts up to their quantities (`service_package`,
 * `catalog.service.save` `isPackage`). Picked on a work order (`workorder.line.addService`), its
 * parts come as lines at no price, each kept with what the package includes
 * (`service_package_use`). What a part line uses beyond it is charged in the job's labour at the
 * part's own price: only the difference moves the labour, so an amount the user typed stays.
 */
const registerPackages = (world: ServiceWorld): void => {
  const { workOrders } = world.services;
  const db = world.engine.context.db;
  const labour = labourOf(world);
  const uses = createStore<UseRow>(
    world.engine.context.data,
    SERVICE_TABLE.service_package_use
  );
  const live = (where: string, params: readonly string[]): UseRow[] =>
    uses.list({
      where: `${where} AND deleted_at IS NULL`,
      params: [...params],
    });

  /** What `over` of a part costs, net at the labour's VAT: the customer pays the part's price. */
  const priceOf = (partId: string, over: number, vatRate: number): number => {
    const part = db
      .prepare(
        `SELECT p.vat_rate AS vatRate, COALESCE(v.sale_price, 0) AS price
           FROM product_product p JOIN product_variant v ON v.product_id = p.id
          WHERE p.id = ? ORDER BY v.sort LIMIT 1`
      )
      .get(partId) as { vatRate: number; price: number };
    return netOf(
      Math.round(
        part.price * (over / 10_000) * ((10_000 + part.vatRate) / 10_000)
      ),
      vatRate
    );
  };

  /** The part line's excess in the labour, set again from its quantity. */
  const settle = (use: UseRow, quantity: number): void => {
    const over = Math.max(0, quantity - use.included);
    const vatRate = labour.vatOf(use.work_order_id);
    const charged = over === 0 ? 0 : priceOf(use.part_id, over, vatRate);
    if (charged === use.charged) return;
    uses.update(use.id, use.version, { charged });
    labour.add(use.work_order_id, charged - use.charged, vatRate);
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
          charged: 0,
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
