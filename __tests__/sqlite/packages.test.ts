import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { orderSetup, partCard } from "../support/parts";
import { save, setLabour, valueOf } from "../support/world";

type Line = {
  id: string;
  version: number;
  kind: string;
  description: string;
  quantity: number;
  unitPrice: number;
  vatRate: number;
  included: number | null;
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
const lineOf = (order: string, id: string): Line =>
  lines(order).find((line) => line.id === id) as Line;
const setQuantity = (order: string, id: string, quantity: number): void => {
  valueOf(
    world.call("workorder.line.update", {
      id,
      version: lineOf(order, id).version,
      quantity,
    })
  );
};

// Engine document section 1.1, kombi servis: "klima montaj paketleri ve dahil miktarları",
// what is used beyond them is charged.
describe("Montaj paketleri", () => {
  it("keeps a package as a service card of its own code, listed apart from the services", () => {
    const pipe = partCard(world, "BORU");
    const service = valueOf<string>(
      world.call("catalog.service.save", {
        name: "Kombi bakımı",
        price: 150_000_000,
        vatRate: 2000,
      })
    );
    const pack = valueOf<string>(
      world.call("catalog.service.save", {
        name: "Split klima montajı",
        price: 300_000_000,
        vatRate: 2000,
        parts: [{ product: pipe.id, quantity: 30_000 }],
        isPackage: true,
      })
    );
    expect(
      valueOf<{ code: string; isPackage: boolean }>(
        world.call("catalog.service.get", { id: pack })
      )
    ).toMatchObject({ code: "MP-000001", isPackage: true });
    const listed = (packages?: boolean): string[] =>
      valueOf<{ rows: { id: string }[] }>(
        world.call(
          "catalog.service.list",
          packages === undefined ? {} : { packages }
        )
      ).rows.map((row) => row.id);
    expect(listed(true)).toEqual([pack]);
    expect(listed(false)).toEqual([service]);
    expect(listed().sort()).toEqual([pack, service].sort());
    // Saved again, it stays a package.
    valueOf(
      world.call("catalog.service.save", {
        id: pack,
        name: "Split klima montajı (9-12 bin BTU)",
        price: 320_000_000,
        vatRate: 2000,
        parts: [{ product: pipe.id, quantity: 30_000 }],
      })
    );
    expect(listed(true)).toEqual([pack]);
  });

  it("brings the package's parts at no price and charges what is used beyond them in the labour", () => {
    const { type, account } = orderSetup(world);
    const pipe = partCard(world, "BORU");
    const bracket = partCard(world, "KONSOL");
    const pack = valueOf<string>(
      world.call("catalog.service.save", {
        name: "Split klima montajı",
        price: 300_000_000,
        vatRate: 2000,
        parts: [
          { product: pipe.id, quantity: 30_000 },
          { product: bracket.id, quantity: 10_000 },
        ],
        isPackage: true,
      })
    );
    const order = save(world, "workorder.work-order", {
      type: type.id,
      account: account.id,
    }).id;
    const labour = (): number =>
      lines(order).find((line) => line.kind === "labour")?.unitPrice ?? 0;
    const added = valueOf<{ parts: [string, string] }>(
      world.call("workorder.line.addService", {
        workOrder: order,
        service: pack,
      })
    );
    const [pipeLine, bracketLine] = added.parts;
    expect(labour()).toBe(300_000_000);
    expect(lineOf(order, pipeLine)).toMatchObject({
      kind: "part",
      description: "Parça BORU (pakete dahil)",
      quantity: 30_000,
      unitPrice: 0,
      included: 30_000,
    });
    // Five metres used of the three included: two charged at the part's own price, 600,00 each.
    setQuantity(order, pipeLine, 50_000);
    expect(labour()).toBe(312_000_000);
    setQuantity(order, pipeLine, 60_000);
    expect(labour()).toBe(318_000_000);
    // The labour the user changed keeps the change; only what goes over follows the part.
    setLabour(world, order, { unitPrice: 310_000_000 });
    setQuantity(order, pipeLine, 50_000);
    expect(labour()).toBe(304_000_000);
    // Its own price changed, the quantity as it is: nothing to set again.
    valueOf(
      world.call("workorder.line.update", {
        id: pipeLine,
        version: lineOf(order, pipeLine).version,
        unitPrice: 0,
      })
    );
    expect(labour()).toBe(304_000_000);
    // Within the package again; and never below nothing.
    setQuantity(order, pipeLine, 20_000);
    expect(labour()).toBe(292_000_000);
    setQuantity(order, pipeLine, 40_000);
    expect(labour()).toBe(298_000_000);
    // A part removed takes what it went over by with it.
    valueOf(
      world.call("workorder.line.remove", {
        id: pipeLine,
        version: lineOf(order, pipeLine).version,
      })
    );
    expect(labour()).toBe(292_000_000);
    setQuantity(order, bracketLine, 20_000);
    setLabour(world, order, { unitPrice: 1_000_000 });
    setQuantity(order, bracketLine, 10_000);
    expect(labour()).toBe(0);
    // With the labour taken off, what goes over is the labour.
    setLabour(world, order, { unitPrice: 0 });
    setQuantity(order, bracketLine, 20_000);
    expect(labour()).toBe(6_000_000);
  });

  it("brings a service's parts at their own price, kept with no package", () => {
    const { type, account } = orderSetup(world);
    const filter = partCard(world, "FLT");
    const service = valueOf<string>(
      world.call("catalog.service.save", {
        name: "Kombi bakımı",
        price: 150_000_000,
        vatRate: 2000,
        parts: [{ product: filter.id, quantity: 10_000 }],
      })
    );
    const order = save(world, "workorder.work-order", {
      type: type.id,
      account: account.id,
    }).id;
    const added = valueOf<{ parts: [string] }>(
      world.call("workorder.line.addService", { workOrder: order, service })
    );
    setQuantity(order, added.parts[0], 20_000);
    expect(lineOf(order, added.parts[0])).toMatchObject({
      unitPrice: 6_000_000,
      included: null,
    });
    expect(lines(order).find((line) => line.kind === "labour")?.unitPrice).toBe(
      150_000_000
    );
  });
});
