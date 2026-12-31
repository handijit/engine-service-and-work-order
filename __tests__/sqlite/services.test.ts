import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { orderAndReceive, orderSetup, partCard } from "../support/parts";
import {
  deliver,
  refusalOf,
  rowOf,
  save,
  setLabour,
  SLOW,
  valueOf,
} from "../support/world";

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

// ux/oto-servis.md 1.11: the works done often and one picked on a job.
describe("ready works", () => {
  it(
    "keeps a service with its price, kind of work, hours and parts; lists, changes and removes it",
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
      // One cell of the list written: the rest of the card stays.
      valueOf(
        world.call("catalog.service.save", {
          id,
          version: service.version,
          price: 19_000_000,
        })
      );
      expect(
        valueOf<Service>(world.call("catalog.service.get", { id }))
      ).toMatchObject({
        name: "Periyodik bakım 10.000",
        price: 19_000_000,
        vatRate: 2000,
        workHours: 2,
      });
      valueOf(
        world.call("catalog.service.save", {
          id,
          version: service.version + 1,
          price: 18_000_000,
        })
      );
      // A new one needs its name, its price and its rate.
      expect(
        refusalOf(world.call("catalog.service.save", { name: "Eksik" }))
      ).toMatchObject({ code: "INVALID", reason: "serviceIncomplete" });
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
          version: service.version + 2,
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
    "adds a picked service as a line of its own, its words to what was done and its parts as lines",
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
      setLabour(world, order.id, {
        unitPrice: 1_000_000,
        employee: usta.id,
        workDone: "Kontrol",
      });
      const added = valueOf<{
        parts: string[];
        skipped: string[];
        short: string[];
      }>(
        world.call("workorder.line.addService", {
          workOrder: order.id,
          service,
        })
      );
      expect(added.parts).toHaveLength(2);
      expect(added.skipped).toEqual([]);
      // The filter is short: named, the order's state unchanged (ux/oto-servis.md 1.7).
      expect(added.short).toEqual([
        rowOf(world.call("catalog.product:get", filter.id)).name,
      ]);
      expect(
        rowOf(world.call("workorder.work-order:get", order.id))
      ).toMatchObject({
        status: "in_progress",
        work_done: "Kontrol\nYağ ve filtre değişimi",
      });
      const [labour, picked, first, second] = lines(order.id) as [
        Line,
        Line,
        Line,
        Line,
      ];
      // The labour typed for work of no list stays as it was; the service has its own name and price,
      // and the job's one staff member.
      expect(labour).toMatchObject({
        kind: "labour",
        quantity: 10_000,
        unitPrice: 1_000_000,
        productId: null,
        employeeId: usta.id,
      });
      expect(picked).toMatchObject({
        kind: "service",
        description: "Periyodik bakım",
        quantity: 10_000,
        unitPrice: 12_000_000,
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
      // An amount changed on the job, an added part removed: the service stays as it was.
      setLabour(world, order.id, { unitPrice: 9_000_000 });
      valueOf(
        world.call("workorder.line.remove", {
          id: second.id,
          version: second.version,
        })
      );
      expect(
        lines(order.id).map((line) => [line.kind, line.unitPrice])
      ).toEqual([
        ["labour", 9_000_000],
        ["service", 12_000_000],
        ["part", first.unitPrice],
      ]);
      expect(
        valueOf<Service>(world.call("catalog.service.get", { id: service }))
      ).toMatchObject({
        price: 12_000_000,
        description: "Yağ ve filtre değişimi",
        parts: [{ product: oil.id }, { product: filter.id }],
      });
      // Picked again with another price: the user's wins, on a line of its own.
      valueOf(
        world.call("workorder.line.addService", {
          workOrder: order.id,
          service,
          price: 5_000_000,
        })
      );
      const services = lines(order.id).filter(({ kind }) => kind === "service");
      expect(services.map((line) => line.unitPrice)).toEqual([
        12_000_000, 5_000_000,
      ]);
      expect(
        valueOf<number | null>(
          world.call("workorder.serviceHours", { workOrder: order.id })
        )
      ).toBe(6);
      // The staff member chosen for the job is each service's; without one, no one's.
      setLabour(world, order.id, { unitPrice: 0, employee: null });
      expect(
        lines(order.id)
          .filter(({ kind }) => kind !== "part")
          .map((line) => [line.kind, line.employeeId])
      ).toEqual([
        ["service", null],
        ["service", null],
      ]);
      // A service taken off leaves its parts; without a service the job has no hours of one.
      const partsBefore = lines(order.id).filter(({ kind }) => kind === "part");
      for (const { id } of services) {
        const { version } = lines(order.id).find(
          (line) => line.id === id
        ) as Line;
        valueOf(world.call("workorder.line.remove", { id, version }));
      }
      expect(lines(order.id)).toEqual(partsBefore);
      expect(
        valueOf<number | null>(
          world.call("workorder.serviceHours", { workOrder: order.id })
        )
      ).toBeNull();
    },
    SLOW
  );

  it(
    "skips a part gone since and names it; a service without a description leaves what was done as it is",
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
        kind: "service",
        description: "Ön düzen",
        unitPrice: 6_000_000,
      });
      expect(
        rowOf(world.call("workorder.work-order:get", order.id)).work_done
      ).toBeNull();
      // No service of its hours: İşi planla keeps its own.
      expect(
        valueOf<number | null>(
          world.call("workorder.serviceHours", { workOrder: order.id })
        )
      ).toBeNull();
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

  it(
    "says how often a service was done this month, what it came to and when it was done last",
    () => {
      const service = valueOf<string>(
        world.call("catalog.service.save", {
          name: "Fren bakımı",
          price: 12_000_000,
          vatRate: 2000,
        })
      );
      const account = save(world, "party.account", {
        name: "Ali Can",
        kind: "individual",
      }).id;
      const type = save(world, "workorder.type", { code: "F", name: "Fren" });
      const jobOf = (): string =>
        save(world, "workorder.work-order", { type: type.id, account }).id;
      const figures = (): unknown =>
        valueOf(world.call("catalog.service.figures", {}));
      const first = jobOf();
      valueOf(
        world.call("workorder.line.addService", {
          workOrder: first,
          service,
          quantity: 20_000,
        })
      );
      // Not counted until the job is handed over.
      expect(figures()).toEqual([]);
      deliver(world, first);
      const day = (
        rowOf(world.call("workorder.work-order:get", first)) as unknown as {
          delivered_on?: string;
        }
      ).delivered_on;
      expect(figures()).toEqual([
        {
          id: service,
          quantity: 20_000,
          jobs: 1,
          net: 200_000,
          lastOn: day ?? (expect.any(String) as string),
        },
      ]);
    },
    SLOW
  );

  it(
    "comes to a job priced without VAT at its price without it, and goes with the parts it brought",
    () => {
      const oil = partCard(world, "YAG").id;
      const service = valueOf<string>(
        world.call("catalog.service.save", {
          name: "Yağ değişimi",
          price: 12_000_000,
          vatRate: 2000,
          parts: [{ product: oil, quantity: 40_000 }],
        })
      );
      const job = save(world, "workorder.work-order", {
        type: save(world, "workorder.type", { code: "Y", name: "Yağ" }).id,
        account: save(world, "party.account", {
          name: "Ali Can",
          kind: "individual",
        }).id,
      }).id;
      type Lines = {
        lines: {
          id: string;
          version: number;
          kind: string;
          unitPrice: number;
          brought: string[];
        }[];
        amount: { gross: number };
      };
      const read = (): Lines =>
        valueOf(world.call("workorder.line.list", { workOrder: job }));
      const add = (): unknown =>
        valueOf(
          world.call("workorder.line.addService", { workOrder: job, service })
        );
      valueOf(
        world.call("workorder.line.add", {
          workOrder: job,
          product: oil,
          quantity: 10_000,
        })
      );
      add();
      const included = read().amount.gross;
      const [own] = read().lines.filter((line) => line.kind === "part");
      const first = read().lines.find((line) => line.kind === "service");
      // The part put on the job by hand is not the service's.
      expect(first?.brought).toHaveLength(1);
      expect(first?.brought).not.toContain(own?.id);
      valueOf(
        world.call("workorder.line.remove", {
          id: first?.id,
          version: first?.version,
          withParts: true,
        })
      );
      expect(read().lines.map((line) => line.id)).toEqual([own?.id]);
      valueOf(
        world.call("workorder.line.remove", {
          id: own?.id,
          version: own?.version,
        })
      );
      valueOf(
        world.call("workorder.change", {
          workOrder: job,
          vatIncluded: false,
        })
      );
      valueOf(
        world.call("workorder.line.add", {
          workOrder: job,
          product: oil,
          quantity: 10_000,
        })
      );
      add();
      expect(
        read().lines.find((line) => line.kind === "service")?.unitPrice
      ).toBe(10_000_000);
      // The customer pays what the cards say either way.
      expect(read().amount.gross).toBe(included);
    },
    SLOW
  );
});
