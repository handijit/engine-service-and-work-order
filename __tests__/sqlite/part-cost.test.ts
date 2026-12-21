import { createDataContext } from "@handijitcom/data/sqlite";
import { createStockService } from "@handijitcom/domain-stock/sqlite";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { orderAndReceive, partCard } from "../support/parts";
import { rowOf, save, SLOW, valueOf, writer } from "../support/world";
import type { Row } from "../support/world";

const PIECE = 10_000;
const PRICE = 4_000_000;

let world: TestWorld;
let supplier: Row;
beforeEach(() => {
  world = createTestWorld();
  supplier = save(world, "party.account", {
    name: "Yedek Parça A",
    kind: "corporate",
  });
});
afterEach(() => {
  world.close();
});

const enter = (product: string, quantity = 10 * PIECE): unknown =>
  valueOf(world.call("parts.stock.enter", { product, quantity }));
/** The card's purchase price changed (null clears it). */
const price = (product: string, purchase_price: number | null): Row =>
  save(world, "catalog.product", {
    id: product,
    version: rowOf(world.call("catalog.product:get", product)).version,
    purchase_price,
  });
const average = (product: string): number | undefined =>
  world.read<{ avg_cost: number }>(
    `SELECT c.avg_cost FROM stock_item_cost c JOIN product_variant v ON v.id = c.variant_id
      WHERE v.product_id = ?`,
    product
  )[0]?.avg_cost;
const costs = (product: string): number[] =>
  world
    .read<{ unit_cost: number }>(
      `SELECT m.unit_cost FROM stock_movement m JOIN product_variant v ON v.id = m.variant_id
        WHERE v.product_id = ? ORDER BY m.created_at, m.id`,
      product
    )
    .map((row) => row.unit_cost);
const listed = (missing: boolean): unknown[] =>
  (
    world.call("catalog.product:list", {
      filters: { kind: ["stock"], "cost-missing": missing },
    }) as { rows: Row[] }
  ).rows.map((row) => row.code);
const isMissing = (product: string): boolean =>
  valueOf<{ costMissing: boolean }>(world.call("parts.part.view", { product }))
    .costMissing;

describe("a part's cost without a purchase price", () => {
  it(
    "keeps the average when stock is entered or received onto a card whose price is blank",
    () => {
      const card = partCard(world, "P1", { purchase: PRICE });
      enter(card.id);
      price(card.id, null);
      enter(card.id);
      expect(average(card.id)).toBe(PRICE);
      orderAndReceive(world, [
        { supplier: supplier.id, product: card.id, quantity: 5 * PIECE },
      ]);
      expect(average(card.id)).toBe(PRICE);
      expect(costs(card.id)).toEqual([PRICE, PRICE, PRICE]);
      // A price of 0 is none either.
      price(card.id, 0);
      enter(card.id);
      expect(average(card.id)).toBe(PRICE);
      // A priced entry still moves the average: 35 held at 400, 35 more at 800.
      price(card.id, 2 * PRICE);
      enter(card.id, 35 * PIECE);
      expect(average(card.id)).toBe(1.5 * PRICE);
    },
    SLOW
  );

  it(
    "receives a serial and a lot of an unpriced card at the average too",
    () => {
      const serial = partCard(world, "S1", {
        purchase: PRICE,
        tracking: "serial",
      });
      const lot = partCard(world, "L1", { purchase: PRICE, tracking: "lot" });
      const receive = (product: string, extra: object): void => {
        const [order] = valueOf<[string]>(
          world.call("parts.purchaseOrder.draft", {
            items: [{ supplier: supplier.id, product, quantity: PIECE }],
          })
        );
        const { version } = rowOf(
          world.call("parts.purchase-order:get", order)
        );
        valueOf(
          world.call("parts.purchaseOrder.issue", { id: order, version })
        );
        const [line] = world.read<{ id: string }>(
          "SELECT id FROM commercialdocument_line WHERE document_id = ?",
          order
        );
        valueOf(
          world.call("parts.receive", {
            order,
            lines: [{ line: line?.id, quantity: PIECE, ...extra }],
          })
        );
      };
      receive(serial.id, { serials: ["A1"] });
      receive(lot.id, { lot: "P1" });
      price(serial.id, null);
      price(lot.id, null);
      receive(serial.id, { serials: ["A2"] });
      receive(lot.id, { lot: "P2" });
      expect(costs(serial.id)).toEqual([PRICE, PRICE]);
      expect(costs(lot.id)).toEqual([PRICE, PRICE]);
    },
    SLOW
  );

  it(
    'marks and filters the parts whose cost is not known ("Alış fiyatı eksik")',
    () => {
      const priced = partCard(world, "A", { purchase: PRICE });
      const blank = save(world, "catalog.product", {
        code: "B",
        name: "Fiyatsız parça",
      });
      // Labour keeps no stock: it never lacks a cost.
      save(world, "catalog.product", {
        code: "ISC",
        name: "İşçilik",
        kind: "labor",
      });
      expect(priced).toMatchObject({ cost_missing: false });
      expect(blank).toMatchObject({ cost_missing: true });
      expect(listed(true)).toEqual(["B"]);
      expect(listed(false)).toEqual(["A"]);
      // Stock entered without a price has no cost; the card's price alone does not give it one.
      enter(blank.id);
      expect(average(blank.id)).toBe(0);
      expect(price(blank.id, PRICE)).toMatchObject({ cost_missing: true });
      expect(isMissing(blank.id)).toBe(true);
      // Its stock gone, the next priced entry sets the average by itself.
      const variant = world.read<{ id: string; warehouse: string }>(
        `SELECT v.id AS id, s.warehouse_id AS warehouse FROM product_variant v
          JOIN stock_summary s ON s.variant_id = v.id WHERE v.product_id = ?`,
        blank.id
      )[0] as { id: string; warehouse: string };
      const db = writer(world);
      createStockService(createDataContext(db)).post(null, [
        {
          variantId: variant.id as never,
          warehouseId: variant.warehouse as never,
          direction: -1,
          quantity: (10 * PIECE) as never,
          kind: "scrap",
        },
      ]);
      db.close();
      expect(isMissing(blank.id)).toBe(false);
      enter(blank.id);
      expect(average(blank.id)).toBe(PRICE);
      expect(listed(true)).toEqual([]);
    },
    SLOW
  );
});

describe("a part's movements", () => {
  it(
    "pages past the first 200, each movement once",
    () => {
      const card = partCard(world, "P1");
      for (let count = 0; count < 205; count += 1) enter(card.id, PIECE);
      const page = (offset: number) =>
        valueOf<{ total: number; rows: { id: string }[] }>(
          world.call("parts.part.movements", {
            product: card.id,
            offset,
            limit: 100,
          })
        );
      const pages = [page(0), page(100), page(200)];
      expect(pages.map((each) => [each.total, each.rows.length])).toEqual([
        [205, 100],
        [205, 100],
        [205, 5],
      ]);
      expect(
        new Set(pages.flatMap((each) => each.rows.map((row) => row.id))).size
      ).toBe(205);
    },
    SLOW
  );
});
