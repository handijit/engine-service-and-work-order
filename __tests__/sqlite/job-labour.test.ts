import { jobLabour } from "@handijitcom/engine-service-and-work-order";
import type { LabourLine } from "@handijitcom/engine-service-and-work-order";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { orderSetup } from "../support/parts";
import { save, valueOf } from "../support/world";

type Line = LabourLine & {
  id: string;
  version: number;
  unitPrice: number;
  employeeId: string | null;
};

let world: TestWorld;
let order: string;
beforeEach(() => {
  world = createTestWorld({
    now: () => Date.parse("2026-12-18T09:00:00.000Z"),
  });
  const { type, account } = orderSetup(world);
  order = save(world, "workorder.work-order", {
    type: type.id,
    account: account.id,
  }).id;
});
afterEach(() => {
  world.close();
});

const lines = (): Line[] =>
  valueOf<{ lines: Line[] }>(
    world.call("workorder.line.list", { workOrder: order })
  ).lines;
const shown = () => jobLabour(lines(), "İşçilik");
const owed = (): number =>
  valueOf<{ amount: { gross: number } }>(
    world.call("workorder.line.list", { workOrder: order })
  ).amount.gross;
const card = (name: string, price: number): string =>
  valueOf<string>(
    world.call("catalog.service.save", { name, price, vatRate: 2000 })
  );
const pick = (service: string, more: object = {}): string =>
  valueOf<{ line: string }>(
    world.call("workorder.line.addService", {
      workOrder: order,
      service,
      ...more,
    })
  ).line;
const setLabour = (change: object): void => {
  valueOf(world.call("workorder.labour.save", { workOrder: order, ...change }));
};
const prices = (): [string, number][] =>
  lines().map(({ description, net }) => [description, net]);

// Engine document section 5.2: a job has one labour on the screen, whatever rows its file keeps.
describe("a job's one labour", () => {
  it("adds what is picked from cards up with what is typed, names joined", () => {
    pick(card("Ekran değişimi", 48_000_000));
    pick(card("Batarya değişimi", 19_000_000), { quantity: 20_000 });
    expect(shown()).toEqual({
      net: 860_000,
      names: ["Ekran değişimi", "Batarya değişimi × 2"],
    });
    setLabour({ unitPrice: 5_000_000, name: "Kasa temizliği" });
    expect(shown()).toEqual({
      net: 910_000,
      names: ["Ekran değişimi", "Batarya değişimi × 2", "Kasa temizliği"],
    });
  });

  it("says the hours of an earlier version's hourly row, and no name for a plain labour", () => {
    const row = {
      kind: "service",
      description: "Motor söküm",
      quantity: 15_000,
      unitCode: "HUR",
      net: 120_000,
    };
    expect(
      jobLabour(
        [
          { ...row, kind: "labour", description: "İşçilik", quantity: 10_000 },
          row,
          { ...row, kind: "part", description: "Conta" },
        ],
        "İşçilik"
      )
    ).toEqual({ net: 240_000, names: ["Motor söküm (1,5 saat)"] });
  });

  it("puts an amount over the picked rows on the labour itself", () => {
    pick(card("Ekran değişimi", 48_000_000));
    setLabour({ total: 500_000 });
    expect(prices()).toEqual([
      ["Ekran değişimi", 480_000],
      ["İşçilik", 20_000],
    ]);
    expect(owed()).toBe(500_000);
    // The same as the rows' own: no labour line stays beside them.
    setLabour({ total: 480_000 });
    expect(prices()).toEqual([["Ekran değişimi", 480_000]]);
  });

  it("takes an amount under the picked rows from the last one back; no row goes", () => {
    pick(card("Ekran değişimi", 48_000_000));
    pick(card("Batarya değişimi", 19_000_000));
    setLabour({ unitPrice: 3_000_000 });
    setLabour({ total: 600_000 });
    expect(prices()).toEqual([
      ["Ekran değişimi", 480_000],
      ["Batarya değişimi", 120_000],
    ]);
    setLabour({ total: 100_000 });
    expect(prices()).toEqual([
      ["Ekran değişimi", 100_000],
      ["Batarya değişimi", 0],
    ]);
    setLabour({ total: 0 });
    expect(shown()).toEqual({
      net: 0,
      names: ["Ekran değişimi", "Batarya değişimi"],
    });
    expect(owed()).toBe(0);
  });

  it("leaves what a row of several cannot carry on the labour, to the kuruş", () => {
    pick(card("Jant düzeltme", 10_000_000), { quantity: 30_000 });
    setLabour({ total: 100_001 });
    expect(prices()).toEqual([
      ["Jant düzeltme", 0],
      ["İşçilik", 100_001],
    ]);
    expect(owed()).toBe(100_001);
  });

  it("names no staff member away: a labour typed later has the job's own", () => {
    const usta = save(world, "staff.employee", { name: "Hasan Usta" }).id;
    pick(card("Ekran değişimi", 48_000_000));
    setLabour({ employee: usta });
    setLabour({ total: 480_000 });
    setLabour({ total: 500_000 });
    expect(lines().map(({ employeeId }) => employeeId)).toEqual([usta, usta]);
  });
});
