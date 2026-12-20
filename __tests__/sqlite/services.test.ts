import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { orderAndReceive, orderSetup, partCard, step } from "../support/parts";
import { refusalOf, rowOf, save, SLOW, valueOf } from "../support/world";

type Service = {
  id: string;
  version: number;
  code: string;
  name: string;
  workType: string | null;
  workTypeName: string | null;
  price: number;
  vatRate: number;
  description: string;
  workHours: number | null;
  parts: {
    product: string;
    name: string;
    quantity: number;
    unit: string;
    isGone: boolean;
  }[];
};
type Line = {
  id: string;
  version: number;
  kind: string;
  description: string;
  quantity: number;
  unitPrice: number;
  vatRate: number;
  productId: string | null;
  deductStock: boolean;
  employeeId: string | null;
};

let world: TestWorld;
beforeEach(() => {
  world = createTestWorld({
    now: () => Date.parse("2026-12-18T09:00:00.000Z"),
  });
});
afterEach(() => {
  world.close();
});

const lines = (order: string): Line[] =>
  valueOf<{ lines: Line[] }>(
    world.call("workorder.line.list", { workOrder: order })
  ).lines;

// ux/oto-servis.md 1.11: Hizmetler and the labour line of a service.
describe("Hizmetler", () => {
  it(
    "keeps a service with its price with VAT, kind of work, hours and parts; lists, changes and removes it",
    () => {
      const { type } = orderSetup(world);
      const oil = partCard(world, "YAG");
      const filter = partCard(world, "FLT");
      expect(
        valueOf<{ rows: Service[] }>(world.call("catalog.service.list", {}))
          .rows
      ).toEqual([]);
      const id = valueOf<string>(
        world.call("catalog.service.save", {
          name: "Periyodik bakım 10.000",
          workType: type.code,
          price: 18_000_000,
          vatRate: 2000,
          description: "Yağ ve filtre değişimi",
          workHours: 2,
          parts: [
            { product: oil.id, quantity: 40_000 },
            { product: filter.id, quantity: 10_000 },
          ],
        })
      );
      const service = valueOf<Service>(
        world.call("catalog.service.get", { id })
      );
      expect(service).toMatchObject({
        code: "H-000001",
        workType: "ONR",
        workTypeName: "Onarım",
        price: 18_000_000,
        workHours: 2,
        // Each part with its unit, as a montaj paketi's included quantity reads it.
        parts: [
          { product: oil.id, quantity: 40_000, unit: "adet", isGone: false },
          { product: filter.id, quantity: 10_000, unit: "adet", isGone: false },
        ],
      });
      // A service of no kind of work, no parts, an unknown kind's code shown as it is.
      const plain = valueOf<string>(
        world.call("catalog.service.save", {
          name: "Rot balans",
          price: 3_000_000,
          vatRate: 2000,
        })
      );
      const odd = valueOf<string>(
        world.call("catalog.service.save", {
          name: "Tuhaf",
          workType: "YOK",
          price: 1_000_000,
          vatRate: 2000,
        })
      );
      expect(
        valueOf<Service>(world.call("catalog.service.get", { id: plain }))
      ).toMatchObject({ code: "H-000002", workTypeName: null, parts: [] });
      expect(
        valueOf<Service>(world.call("catalog.service.get", { id: odd }))
          .workTypeName
      ).toBe("YOK");
      // Saved without its version: the one read.
      valueOf(
        world.call("catalog.service.save", {
          id: plain,
          name: "Rot ve balans",
          price: 3_500_000,
          vatRate: 2000,
        })
      );
      expect(
        valueOf<Service>(world.call("catalog.service.get", { id: plain }))
      ).toMatchObject({ name: "Rot ve balans", price: 3_500_000 });
      // A service is not a part: Parça ve stok does not list it.
      expect(
        (
          world.call("catalog.product:list", {
            filters: { kind: ["stock"] },
          }) as { rows: { id: string }[] }
        ).rows.map((row) => row.id)
      ).not.toContain(id);
      expect(
        valueOf<{ rows: Service[] }>(
          world.call("catalog.service.list", { search: "onarım" })
        ).rows.map((row) => row.id)
      ).toEqual([id]);
      expect(
        valueOf<{ rows: Service[] }>(
          world.call("catalog.service.list", { search: "fren" })
        ).rows
      ).toEqual([]);
      valueOf(
        world.call("catalog.service.save", {
          id,
          version: service.version,
          name: "Periyodik bakım",
          workType: null,
          price: 20_000_000,
          vatRate: 2000,
          workHours: null,
          parts: [],
        })
      );
      const changed = valueOf<Service>(
        world.call("catalog.service.get", { id })
      );
      expect(changed).toMatchObject({
        name: "Periyodik bakım",
        workType: null,
        workTypeName: null,
        price: 20_000_000,
        workHours: null,
        parts: [],
      });
      expect(
        refusalOf(world.call("catalog.service.remove", { id, version: 99 }))
          .reason
      ).toBe("versionConflict");
      valueOf(
        world.call("catalog.service.remove", { id, version: changed.version })
      );
      expect(refusalOf(world.call("catalog.service.get", { id })).reason).toBe(
        "serviceNotFound"
      );
      expect(
        refusalOf(world.call("catalog.service.get", { id: oil.id })).reason
      ).toBe("serviceNotFound");
    },
    SLOW
  );

  it(
    "fills the labour line from a picked service and adds its parts as part lines; each stays the line's own",
    () => {
      const { type, account } = orderSetup(world);
      const oil = partCard(world, "YAG");
      const filter = partCard(world, "FLT");
      const supplier = save(world, "party.account", {
        name: "Tedarikçi",
        kind: "corporate",
      });
      // The oil is in stock; the filter is not.
      orderAndReceive(world, [
        { supplier: supplier.id, product: oil.id, quantity: 100_000 },
      ]);
      const usta = save(world, "staff.employee", { name: "Ali Usta" });
      const service = valueOf<string>(
        world.call("catalog.service.save", {
          name: "Periyodik bakım",
          price: 12_000_000,
          vatRate: 2000,
          description: "Yağ ve filtre değişimi",
          workHours: 3,
          parts: [
            { product: oil.id, quantity: 40_000 },
            { product: filter.id, quantity: 10_000 },
          ],
        })
      );
      const order = save(world, "workorder.work-order", {
        type: type.id,
        account: account.id,
      });
      step(world, order.id, "start");
      // Picked as it is: 1 labour line (its net of 1.200 TL with VAT), 2 part lines.
      const added = valueOf<{
        labour: string;
        parts: string[];
        skipped: string[];
        short: string[];
      }>(
        world.call("workorder.line.addService", {
          workOrder: order.id,
          service,
          employee: usta.id,
        })
      );
      expect(added.parts).toHaveLength(2);
      expect(added.skipped).toEqual([]);
      // The filter is short: named, the order's state unchanged (ux/oto-servis.md 1.7).
      expect(added.short).toEqual([
        rowOf(world.call("catalog.product:get", filter.id)).name,
      ]);
      expect(
        rowOf(world.call("workorder.work-order:get", order.id)).status
      ).toBe("in_progress");
      const [labour, first, second] = lines(order.id) as [Line, Line, Line];
      expect(labour).toMatchObject({
        kind: "labour",
        description: "Yağ ve filtre değişimi",
        quantity: 10_000,
        unitPrice: 10_000_000,
        vatRate: 2000,
        productId: service,
        employeeId: usta.id,
      });
      const priceOf = (productId: string): number =>
        rowOf(world.call("catalog.product:get", productId))
          .sale_price as number;
      expect([first, second]).toMatchObject([
        {
          kind: "part",
          productId: oil.id,
          quantity: 40_000,
          unitPrice: priceOf(oil.id),
          deductStock: true,
        },
        {
          kind: "part",
          productId: filter.id,
          quantity: 10_000,
          unitPrice: priceOf(filter.id),
          deductStock: true,
        },
      ]);
      // İşi planla offers the service's hours.
      expect(
        valueOf<number | null>(
          world.call("workorder.serviceHours", { workOrder: order.id })
        )
      ).toBe(3);
      // A filled value changed on the line; an added part removed: the service stays as it was.
      valueOf(
        world.call("workorder.line.update", {
          id: labour.id,
          version: labour.version,
          unitPrice: 9_000_000,
          description: "Yağ değişimi",
        })
      );
      valueOf(
        world.call("workorder.line.remove", {
          id: second.id,
          version: second.version,
        })
      );
      expect(lines(order.id).map((line) => line.description)).toEqual([
        "Yağ değişimi",
        first.description,
      ]);
      expect(
        valueOf<Service>(world.call("catalog.service.get", { id: service }))
      ).toMatchObject({
        price: 12_000_000,
        description: "Yağ ve filtre değişimi",
        parts: [{ product: oil.id }, { product: filter.id }],
      });
      // Picked and changed before it is added: the user's values win.
      valueOf(
        world.call("workorder.line.addService", {
          workOrder: order.id,
          service,
          description: "Yalnız işçilik",
          unitPrice: 5_000_000,
          vatRate: 1000,
        })
      );
      expect(lines(order.id).at(-3)).toMatchObject({
        description: "Yalnız işçilik",
        unitPrice: 5_000_000,
        vatRate: 1000,
        employeeId: null,
      });
    },
    SLOW
  );

  it(
    "skips a part gone since and names it; a service without parts or description adds its labour alone",
    () => {
      const { type, account } = orderSetup(world);
      const kept = partCard(world, "KEP");
      const gone = partCard(world, "GON");
      const service = valueOf<string>(
        world.call("catalog.service.save", {
          name: "Ön düzen",
          price: 6_000_000,
          vatRate: 2000,
          parts: [
            { product: kept.id, quantity: 10_000 },
            { product: gone.id, quantity: 20_000 },
          ],
        })
      );
      valueOf(
        world.call("catalog.product:remove", {
          id: gone.id,
          version: rowOf(world.call("catalog.product:get", gone.id)).version,
        })
      );
      expect(
        valueOf<Service>(world.call("catalog.service.get", { id: service }))
          .parts
      ).toMatchObject([{ isGone: false }, { isGone: true }]);
      const order = save(world, "workorder.work-order", {
        type: type.id,
        account: account.id,
      });
      const added = valueOf<{ parts: string[]; skipped: string[] }>(
        world.call("workorder.line.addService", {
          workOrder: order.id,
          service,
        })
      );
      expect(added.parts).toHaveLength(1);
      expect(added.skipped).toEqual([gone.name]);
      expect(lines(order.id)[0]).toMatchObject({
        kind: "labour",
        description: "Ön düzen",
      });
      // No service of its hours: İşi planla keeps its own.
      expect(
        valueOf<number | null>(
          world.call("workorder.serviceHours", { workOrder: order.id })
        )
      ).toBeNull();
      // A free labour line still needs no service (zero services is the start).
      valueOf(
        world.call("workorder.line.add", {
          workOrder: order.id,
          kind: "labour",
          description: "Serbest işçilik",
          quantity: 10_000,
          unitPrice: 1_000_000,
          vatRate: 2000,
        })
      );
      expect(lines(order.id).at(-1)).toMatchObject({
        kind: "labour",
        productId: null,
        description: "Serbest işçilik",
      });
      expect(
        refusalOf(
          world.call("workorder.line.addService", {
            workOrder: order.id,
            service: kept.id,
          })
        ).reason
      ).toBe("serviceNotFound");
    },
    SLOW
  );
});
