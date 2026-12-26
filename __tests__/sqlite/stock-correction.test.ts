import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { orderAndReceive, partCard, partLine } from "../support/parts";
import {
  deliver,
  refusalOf,
  reportPage,
  save,
  SLOW,
  valueOf,
} from "../support/world";

type View = {
  stock: { onHand: number };
  locations: {
    warehouseId: string;
    locationId: string | null;
    shelf: string;
    onHand: number;
  }[];
};
type Moved = {
  id: string;
  date: string;
  kind: string;
  direction: number;
  quantity: number;
  shelf: string | null;
  note: string | null;
  isReversal: boolean;
  isCorrection: boolean;
};

const DAY = "2026-12-14";
const LATER = "2026-12-16";

describe("the quantity counted on a shelf", () => {
  let world: TestWorld;
  let now: string;
  let part: string;
  beforeEach(() => {
    now = `${DAY}T09:00:00.000Z`;
    world = createTestWorld({ now: () => Date.parse(now) });
    part = partCard(world, "BALATA").id;
  });
  afterEach(() => {
    world.close();
  });

  const view = (product = part): View =>
    valueOf<View>(world.call("parts.part.view", { product }));
  const onHand = (): number => view().stock.onHand;
  const enter = (quantity: number, shelf?: string): void => {
    valueOf(
      world.call("parts.stock.enter", {
        product: part,
        quantity,
        ...(shelf === undefined ? {} : { shelf }),
      })
    );
  };
  const count = (
    counted: number,
    input: object = {}
  ): { movements: string[]; difference: number } =>
    valueOf(
      world.call("parts.stock.count", {
        product: part,
        counted,
        seen: onHand(),
        ...input,
      })
    );
  const movements = (): Moved[] =>
    valueOf<{ rows: Moved[] }>(
      world.call("parts.part.movements", { product: part })
    ).rows;
  const costs = () =>
    world.read<{ average: number; value: number }>(
      `SELECT c.avg_cost AS average, SUM(s.value) AS value FROM stock_item_cost c
         JOIN stock_summary s ON s.variant_id = c.variant_id
         JOIN product_variant v ON v.id = c.variant_id WHERE v.product_id = ?`,
      part
    )[0];
  /** A job that uses the part, more than is held too. */
  const use = (quantity: number): void => {
    const type = save(world, "workorder.type", { code: "ONR", name: "Onarım" });
    const account = save(world, "party.account", {
      name: "Ayşe Yılmaz",
      kind: "individual",
    });
    const { id } = save(world, "workorder.work-order", {
      type: type.id,
      account: account.id,
    });
    partLine(world, id, part, quantity);
    deliver(world, id);
  };
  const corrections = (day: string) =>
    reportPage(world, "R37", {
      period: { from: day, to: day },
      kind: "correction",
    }).rows.map(({ values }) => [values.kind_label, values.quantity]);

  it(
    "writes the difference today, up and down, at the cost held, and touches no money",
    () => {
      enter(100_000, "A-01");
      const money = () => [
        world.read("SELECT COUNT(*) AS n FROM treasury_movement"),
        world.read("SELECT COUNT(*) AS n FROM party_movement"),
        world.read("SELECT COUNT(*) AS n FROM commercialdocument_document"),
      ];
      const before = money();
      expect(count(120_000)).toMatchObject({ difference: 20_000 });
      expect(costs()).toEqual({ average: 4_000_000, value: 480_000 });
      expect(count(70_000)).toMatchObject({ difference: -50_000 });
      expect(costs()).toEqual({ average: 4_000_000, value: 280_000 });
      expect(money()).toEqual(before);
      // Typed as it is: nothing is written.
      expect(count(70_000)).toEqual({ movements: [], difference: 0 });
      expect(
        movements().map((row) => [
          row.date,
          row.kind,
          row.direction * row.quantity,
          row.shelf,
        ])
      ).toEqual(
        expect.arrayContaining([
          [DAY, "opening", 100_000, "A-01"],
          [DAY, "stock_correction", 20_000, "A-01"],
          [DAY, "stock_correction", -50_000, "A-01"],
        ])
      );
      expect(movements()).toHaveLength(3);
      expect(corrections(DAY)).toEqual(
        expect.arrayContaining([
          ["Stok düzeltmesi", 20_000],
          ["Stok düzeltmesi", -50_000],
        ])
      );
    },
    SLOW
  );

  it(
    "takes a part never entered in at its card's price, on a shelf shown with nothing on it",
    () => {
      const [place] = view().locations;
      expect(place).toMatchObject({ shelf: "", onHand: 0 });
      count(30_000, {
        place: { warehouse: place?.warehouseId, location: null },
      });
      expect(onHand()).toBe(30_000);
      expect(costs()).toEqual({ average: 4_000_000, value: 120_000 });
      // Counted again on no shelf.
      valueOf(
        world.call("parts.stock.count", {
          product: part,
          counted: 20_000,
          seen: 30_000,
          place: { warehouse: place?.warehouseId, location: null },
        })
      );
      expect(onHand()).toBe(20_000);
    },
    SLOW
  );

  it(
    "counts one shelf alone, and all the part has over its shelves",
    () => {
      enter(20_000, "A-01");
      enter(30_000, "B-02");
      const shelves = (): Record<string, number> =>
        Object.fromEntries(
          view().locations.map((row) => [row.shelf, row.onHand])
        );
      const second = view().locations.find((row) => row.shelf === "B-02");
      valueOf(
        world.call("parts.stock.count", {
          product: part,
          counted: 40_000,
          seen: 30_000,
          place: {
            warehouse: second?.warehouseId,
            location: second?.locationId,
          },
        })
      );
      expect(shelves()).toEqual({ "A-01": 20_000, "B-02": 40_000 });
      // Down over the total: its own shelf first, then the other; never below zero.
      const { movements: written } = count(10_000);
      expect(written).toHaveLength(2);
      expect(shelves()).toEqual({ "B-02": 10_000 });
      // The two are one count: taken back together.
      valueOf(world.call("parts.stock.takeBack", { movement: written[1] }));
      expect(shelves()).toEqual({ "A-01": 20_000, "B-02": 40_000 });
    },
    SLOW
  );

  it(
    "sets a part below zero right, on the shelf that is below it",
    () => {
      enter(10_000, "A-01");
      use(30_000);
      expect(onHand()).toBe(-20_000);
      expect(count(50_000)).toMatchObject({ difference: 70_000 });
      expect(onHand()).toBe(50_000);
      expect(view().locations.every((row) => row.onHand >= 0)).toBe(true);
      expect(costs()?.average).toBe(4_000_000);
    },
    SLOW
  );

  it(
    "is refused when the part was used since the screen was read, and written on the new quantity",
    () => {
      enter(100_000);
      const seen = onHand();
      use(20_000);
      const refused = refusalOf(
        world.call("parts.stock.count", {
          product: part,
          counted: 90_000,
          seen,
        })
      );
      expect(refused).toMatchObject({ code: "CONFLICT", reason: "stockMoved" });
      expect(onHand()).toBe(80_000);
      expect(count(90_000)).toMatchObject({ difference: 10_000 });
    },
    SLOW
  );

  it(
    "is taken back on the day that is done; the day it was written says the same",
    () => {
      enter(100_000);
      const [movement] = count(70_000).movements as [string];
      for (const note of ["", "Sayım", "", "Kırık", "Kırık çıktı"]) {
        valueOf(world.call("parts.stock.note", { movement, note }));
        expect(movements().find((row) => row.id === movement)?.note).toBe(
          note === "" ? null : note
        );
      }
      const told = corrections(DAY);
      expect(told).toEqual([["Stok düzeltmesi", -30_000]]);
      now = `${LATER}T09:00:00.000Z`;
      valueOf(world.call("parts.stock.takeBack", { movement }));
      expect(onHand()).toBe(100_000);
      expect(corrections(DAY)).toEqual(told);
      expect(corrections(LATER)).toEqual([["Stok düzeltmesi iptali", 30_000]]);
      const rows = movements();
      expect(rows[0]).toMatchObject({
        date: LATER,
        isReversal: true,
        isCorrection: false,
      });
      expect(rows.find((row) => row.id === movement)).toMatchObject({
        note: "Kırık çıktı",
        isCorrection: false,
      });
      expect(
        refusalOf(world.call("parts.stock.takeBack", { movement })).reason
      ).toBe("correctionTakenBack");
      // On its own day it leaves nothing in the report.
      const [again] = count(90_000).movements;
      valueOf(world.call("parts.stock.takeBack", { movement: again }));
      expect(corrections(LATER)).toEqual([["Stok düzeltmesi iptali", 30_000]]);
    },
    SLOW
  );

  it(
    "is not for a service, a part kept by its serials, or another movement",
    () => {
      const refused = (product: string): unknown =>
        refusalOf(
          world.call("parts.stock.count", { product, counted: 10_000, seen: 0 })
        ).reason;
      expect(
        refused(
          save(world, "catalog.product", {
            code: "ISC",
            name: "İşçilik",
            kind: "service",
          }).id
        )
      ).toBe("partNotStocked");
      const serial = partCard(world, "SERI", { tracking: "serial" }).id;
      const supplier = save(world, "party.account", {
        name: "Yedek Parça A",
        kind: "corporate",
      }).id;
      orderAndReceive(
        world,
        [{ supplier, product: serial, quantity: 10_000 }],
        ["S1"]
      );
      expect(refused(serial)).toBe("partTracked");
      expect(refused("yok")).toBe("productNotFound");
      enter(10_000);
      const [entry] = movements() as [Moved];
      expect(entry.isCorrection).toBe(false);
      expect(
        refusalOf(world.call("parts.stock.takeBack", { movement: entry.id }))
          .reason
      ).toBe("correctionNotFound");
    },
    SLOW
  );
});
