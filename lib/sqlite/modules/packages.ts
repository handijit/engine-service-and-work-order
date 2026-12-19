import { createStore } from "@handijitcom/data/sqlite";
import type { WorkOrderEvent } from "@handijitcom/domain-work-order";

import { SERVICE_TABLE } from "../schema";
import type { ServiceWorld } from "../world";

type UseRow = {
  id: string;
  version: number;
  work_order_id: string;
  package_id: string;
  package_line_id: string;
  part_id: string;
  included: number;
  line_id: string;
  surcharge_line_id: string | null;
};

/** A package picked on a work order: its line and each part's line with what it includes. */
type PackageUse = {
  readonly workOrder: string;
  readonly package: string;
  readonly packageLine: string;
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
  /**
   * A line is being removed: the lines that go with it (a package's parts and their surcharges,
   * a part's surcharge).
   */
  readonly removing: (line: string) => readonly string[];
  /** What the package of a part line includes of it (`Qty4`), by line; lines of none left out. */
  readonly included: (lines: readonly string[]) => ReadonlyMap<string, number>;
};

/**
 * Montaj paketleri (kombi servis, engine document section 1.1: "klima montaj paketleri ve dahil
 * miktarları", "montaj paketi aşımında ek ücret kalemi"). A package is a Hizmet card whose price
 * includes its parts up to their quantities (`service_package`, `catalog.service.save`
 * `isPackage`). Picked on a work order (`workorder.line.addService`), its parts come as lines at
 * no price, each kept with what the package includes (`service_package_use`). A part line used
 * beyond it (its quantity changed in Kalemi düzenle or in the field return) makes its surcharge
 * line, "Paket aşımı: <part>" (kind `surcharge`), the quantity over at the part's own price; set
 * again whenever the part line changes (its price as the user left it), removed when the quantity
 * falls back, and removed with the part line. The package's line takes its parts' lines with it.
 */
const registerPackages = (world: ServiceWorld): void => {
  const { workOrders } = world.services;
  const db = world.engine.context.db;
  const uses = createStore<UseRow>(
    world.engine.context.data,
    SERVICE_TABLE.service_package_use
  );
  const live = (where: string, params: readonly string[]): UseRow[] =>
    uses.list({
      where: `${where} AND deleted_at IS NULL`,
      params: [...params],
    });

  /** The part line's surcharge set again from its quantity (the line was just written). */
  const settle = (use: UseRow): void => {
    const line = workOrders.getLine({ id: use.line_id }) as NonNullable<
      ReturnType<typeof workOrders.getLine>
    >;
    const over = line.quantity - use.included;
    const surcharge =
      use.surcharge_line_id === null
        ? null
        : workOrders.getLine({ id: use.surcharge_line_id });
    if (over <= 0) {
      if (surcharge !== null)
        workOrders.removeLine({ id: surcharge.id, version: surcharge.version });
      if (use.surcharge_line_id !== null)
        uses.update(use.id, use.version, { surcharge_line_id: null });
      return;
    }
    if (surcharge !== null) {
      if (surcharge.quantity !== over)
        workOrders.updateLine({
          id: surcharge.id,
          version: surcharge.version,
          quantity: over,
        } as never);
      return;
    }
    // The part's own price, as a part line of its card takes it (a part's price is without VAT).
    const part = db
      .prepare(
        `SELECT p.name AS name, p.vat_rate AS vatRate, COALESCE(v.sale_price, 0) AS price
           FROM product_product p JOIN product_variant v ON v.product_id = p.id
          WHERE p.id = ? ORDER BY v.sort LIMIT 1`
      )
      .get(use.part_id) as { name: string; vatRate: number; price: number };
    const added = workOrders.addLine({
      workOrderId: use.work_order_id,
      kind: "surcharge",
      description: `${world.texts.packageSurcharge} ${part.name}`,
      quantity: over,
      unitCode: line.unitCode,
      unitPrice: part.price,
      vatRate: part.vatRate,
    } as never);
    uses.update(use.id, use.version, { surcharge_line_id: added.id });
  };

  world.engine.context.events.on("workorder.line.saved", (raised) => {
    const event = raised as unknown as Extract<
      WorkOrderEvent,
      { type: "workorder.line.saved" }
    >;
    for (const use of live("line_id = ?", [event.lineId])) settle(use);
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
          package_line_id: use.packageLine,
          part_id: part.part,
          included: part.included,
          line_id: part.line,
          surcharge_line_id: null,
        });
      }
    },
    removing: (line) => {
      const along: string[] = [];
      for (const use of live("package_line_id = ? OR line_id = ?", [
        line,
        line,
      ])) {
        if (use.package_line_id === line) along.push(use.line_id);
        if (use.surcharge_line_id !== null) along.push(use.surcharge_line_id);
        uses.remove(use.id, use.version);
      }
      // A surcharge removed by hand: the part line's next change makes it again.
      for (const use of live("surcharge_line_id = ?", [line]))
        uses.update(use.id, use.version, { surcharge_line_id: null });
      return along;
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
