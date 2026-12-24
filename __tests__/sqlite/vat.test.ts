import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { orderSetup } from "../support/parts";
import { rowOf, save, setLabour, SLOW, valueOf } from "../support/world";
import type { Row } from "../support/world";

let world: TestWorld;
let order: Row;
beforeEach(() => {
  world = createTestWorld();
  const { type, account } = orderSetup(world);
  order = save(world, "workorder.work-order", {
    type: type.id,
    account: account.id,
  });
});
afterEach(() => {
  world.close();
});

/** Ayarlar › Firma "KDV oranı". */
const companyRate = (value: number, version?: number): number =>
  valueOf<number>(
    world.call("core.settings.save", {
      key: "company.vat_rate",
      value,
      ...(version === undefined ? {} : { version }),
    })
  );
const card = (code: string, vat?: number | null): Row =>
  save(world, "catalog.product", {
    code,
    name: `Parça ${code}`,
    kind: "stock",
    unit: "adet",
    sale_price: 1_000_000,
    ...(vat === undefined ? {} : { vat_rate: vat }),
  });
const add = (input: object): string =>
  valueOf<string>(
    world.call("workorder.line.add", {
      workOrder: order.id,
      quantity: 10_000,
      ...input,
    })
  );
type Line = { id: string; version: number; kind: string; vatRate: number };
const lines = (): Line[] =>
  valueOf<{ lines: Line[] }>(
    world.call("workorder.line.list", { workOrder: order.id })
  ).lines;
const rateOf = (id: string): number | undefined =>
  lines().find((line) => line.id === id)?.vatRate;

describe("the VAT rate of a line (TASARIM §6)", () => {
  it(
    "is the company's for labour, a written part and a card without its own; a line keeps the rate it was written with",
    () => {
      const plain = card("SADE");
      const own = card("ONLUK", 1000);
      const free = card("SIFIR", 0);
      expect([plain, own, free].map((row) => row["vat_rate"])).toEqual([
        null,
        1000,
        0,
      ]);
      const labour = setLabour(world, order.id, { unitPrice: 1_000_000 });
      const early = add({ product: plain.id });
      expect([labour, early].map(rateOf)).toEqual([2000, 2000]);

      companyRate(1800);
      const late = add({ product: plain.id });
      const written = add({ description: "Conta", unitPrice: 1_000_000 });
      expect([late, written].map(rateOf)).toEqual([1800, 1800]);
      expect(
        [add({ product: own.id }), add({ product: free.id })].map(rateOf)
      ).toEqual([1000, 0]);

      // What was written before stays: its labour repriced, its quantity changed.
      setLabour(world, order.id, { unitPrice: 2_000_000 });
      const { version } = lines().find(({ id }) => id === early) as Line;
      valueOf(
        world.call("workorder.line.update", {
          id: early,
          version,
          quantity: 20_000,
        })
      );
      expect([labour, early].map(rateOf)).toEqual([2000, 2000]);
    },
    SLOW
  );

  it(
    "takes a company rate of zero as a rate",
    () => {
      companyRate(0);
      expect(rateOf(setLabour(world, order.id, { unitPrice: 1_000_000 }))).toBe(
        0
      );
      expect(rateOf(add({ product: card("SADE").id }))).toBe(0);
    },
    SLOW
  );

  it(
    "saves a service without a rate of its own",
    () => {
      const id = valueOf<string>(
        world.call("catalog.service.save", {
          name: "Yağ değişimi",
          price: 5_000_000,
          vatRate: null,
        })
      );
      expect(
        rowOf(world.call("catalog.product:get", id))["vat_rate"]
      ).toBeNull();
    },
    SLOW
  );
});
