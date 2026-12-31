import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { orderSetup, partCard } from "../support/parts";
import { save, valueOf } from "../support/world";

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
  it("keeps a package as a service card of its own code, listed apart from the others", () => {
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

  it("brings the package's parts at no price and charges what is used beyond them on a line of its own", () => {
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
    const charged = () =>
      lines(order)
        .filter((line) => line.unitPrice !== 0)
        .sort((one, two) => two.kind.localeCompare(one.kind))
        .map(({ description, quantity, unitPrice }) => [
          description,
          quantity,
          unitPrice,
        ]);
    const PACK = ["Split klima montajı", 10_000, 300_000_000];
    const over = (quantity: number, price = 6_000_000) => [
      "Parça BORU (paket aşımı)",
      quantity,
      price,
    ];
    const added = valueOf<{ parts: [string, string] }>(
      world.call("workorder.line.addService", {
        workOrder: order,
        service: pack,
      })
    );
    const [pipeLine, bracketLine] = added.parts;
    expect(charged()).toEqual([PACK]);
    expect(lineOf(order, pipeLine)).toMatchObject({
      kind: "part",
      description: "Parça BORU (pakete dahil)",
      quantity: 30_000,
      unitPrice: 0,
      included: 30_000,
    });
    const overLine = () =>
      lines(order).find((line) =>
        line.description.endsWith("(paket aşımı)")
      ) as ReturnType<typeof lines>[number];
    // Five metres used of the three included: two charged at the part's own price, 600,00 each.
    setQuantity(order, pipeLine, 50_000);
    expect(charged()).toEqual([PACK, over(20_000)]);
    setQuantity(order, pipeLine, 60_000);
    expect(charged()).toEqual([PACK, over(30_000)]);
    expect(lineOf(order, overLine().id)).toMatchObject({
      kind: "part",
      // The part's own line takes the six metres off the stock.
      stock: null,
    });
    // The price the user changed stays; only the quantity follows the part.
    valueOf(
      world.call("workorder.line.update", {
        id: overLine().id,
        version: overLine().version,
        unitPrice: 5_000_000,
      })
    );
    setQuantity(order, pipeLine, 50_000);
    expect(charged()).toEqual([PACK, over(20_000, 5_000_000)]);
    // Within the package again.
    setQuantity(order, pipeLine, 20_000);
    expect(charged()).toEqual([PACK]);
    setQuantity(order, pipeLine, 40_000);
    expect(charged()).toEqual([PACK, over(10_000)]);
    // Given up by the user, it stays away until the quantity changes; then it goes with the part.
    const remove = (id: string): void => {
      valueOf(
        world.call("workorder.line.remove", {
          id,
          version: lineOf(order, id).version,
        })
      );
    };
    remove(overLine().id);
    valueOf(
      world.call("workorder.line.update", {
        id: pipeLine,
        version: lineOf(order, pipeLine).version,
        unitPrice: 0,
      })
    );
    expect(charged()).toEqual([PACK]);
    setQuantity(order, pipeLine, 30_000);
    setQuantity(order, pipeLine, 50_000);
    expect(charged()).toEqual([PACK, over(20_000)]);
    // Two packages include twice of their parts; a quantity typed stays as it is.
    const packLine = (): string =>
      (lines(order).find((line) => line.kind === "service") as { id: string })
        .id;
    setQuantity(order, packLine(), 20_000);
    expect(charged()).toEqual([[PACK[0], 20_000, PACK[2]]]);
    expect(lineOf(order, pipeLine)).toMatchObject({
      quantity: 50_000,
      included: 60_000,
    });
    expect(lineOf(order, bracketLine).quantity).toBe(20_000);
    setQuantity(order, packLine(), 10_000);
    expect(charged()).toEqual([PACK, over(20_000)]);
    expect(lineOf(order, bracketLine).quantity).toBe(10_000);
    remove(pipeLine);
    expect(charged()).toEqual([PACK]);
    // The package removed takes its parts and what went over it along.
    remove(packLine());
    expect(lines(order)).toEqual([]);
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
    expect(lines(order).filter((line) => line.kind !== "part")).toMatchObject([
      { kind: "service", description: "Kombi bakımı", unitPrice: 150_000_000 },
    ]);
  });
});
