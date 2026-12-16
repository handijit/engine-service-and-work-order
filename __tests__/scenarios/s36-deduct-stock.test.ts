import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import {
  lineOf,
  orderAndReceive,
  orderSetup,
  partCard,
  step,
} from "../support/parts";
import { SLOW, refusalOf, reportRows, save, valueOf } from "../support/world";

type Group = { lines: { line: string }[] };

// "Stoktan düş" (ux/oto-servis.md 1.4, the owner's decision of 16 Dec 2026): a part line with it
// off never touches the stock — no reservation, no issue, no "Sipariş edilecek", no stock
// warning — while its amount counts in the order's total.
describe("S36: a part line with Stoktan düş off", () => {
  it(
    "holds, waits for and issues nothing, warns of nothing, counts its amount",
    () => {
      const world = createTestWorld({
        now: () => Date.parse("2026-11-12T09:00:00.000Z"),
      });
      try {
        const { type, account } = orderSetup(world);
        const supplier = save(world, "party.account", {
          name: "Yedek Parça A",
          kind: "corporate",
        });
        const disc = partCard(world, "DISK");
        const pump = partCard(world, "POMPA");
        orderAndReceive(world, [
          { supplier: supplier.id, product: disc.id, quantity: 10_000 },
        ]);
        const order = save(world, "workorder.work-order", {
          type: type.id,
          account: account.id,
        }).id;
        const add = (
          product: string,
          quantity: number,
          deductStock?: boolean
        ) =>
          valueOf<string>(
            world.call("workorder.line.add", {
              workOrder: order,
              kind: "part",
              product,
              quantity,
              ...(deductStock === undefined ? {} : { deductStock }),
            })
          );
        const kept = add(disc.id, 10_000);
        // Off: more than the stock has, and a part the stock has none of.
        const loose = add(disc.id, 30_000, false);
        const missing = add(pump.id, 10_000, false);
        expect(lineOf(world, order, kept).stock).toMatchObject({
          reserved: 10_000,
        });
        for (const line of [loose, missing])
          expect(lineOf(world, order, line).stock).toBeNull();
        expect(valueOf<Group[]>(world.call("parts.toOrder.list"))).toEqual([]);
        expect(world.read("SELECT id FROM service_part_wait")).toEqual([]);
        // An order from the line is refused: it is no stocked part.
        expect(
          refusalOf(
            world.call("parts.purchaseOrder.draft", {
              items: [{ supplier: supplier.id, line: missing }],
            })
          )
        ).toMatchObject({ code: "WRONG_STATUS", reason: "lineNotStocked" });
        expect(
          refusalOf(world.call("parts.line.stockOptions", { line: missing }))
        ).toMatchObject({ code: "WRONG_STATUS", reason: "lineNotStocked" });

        // Its amount counts: 600 TL a unit, five units.
        const { total } = valueOf<{ total: { partNet: number } }>(
          world.call("workorder.line.list", { workOrder: order })
        );
        expect(total.partNet).toBe(300_000);

        // Started and completed without waiting for parts or a stock warning; only the kept
        // line leaves the stock.
        expect(step(world, order, "start").warnings).toEqual([]);
        expect(step(world, order, "complete").warnings).toEqual([]);
        expect(
          world.read<{ quantity: number }>(
            "SELECT quantity FROM stock_movement WHERE source_id = ?",
            order
          )
        ).toEqual([{ quantity: 10_000 }]);

        // Turned on again after a reopening, the line is issued on the next completion.
        step(world, order, "reopen", "Parça depodan verildi");
        const line = lineOf(world, order, missing);
        valueOf(
          world.call("workorder.line.update", {
            id: line.id,
            version: line.version,
            deductStock: true,
          })
        );
        expect(lineOf(world, order, missing).stock).toMatchObject({
          toOrder: true,
        });
        // The profit report reads the issues; the off line has no cost of its own.
        const [profit] = valueOf<{ partCost: number; uncostedLines: number }[]>(
          world.call("workorder.profitability", { workOrders: [order] })
        );
        expect(profit).toMatchObject({ partCost: 40_000, uncostedLines: 1 });
        expect(reportRows(world, "R16")).toBeDefined();
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
