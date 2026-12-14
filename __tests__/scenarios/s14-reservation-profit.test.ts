import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import {
  lineOf,
  orderAndReceive,
  orderSetup,
  partCard,
  partLine,
  step,
} from "../support/parts";
import { reportPage, reportRows, save, SLOW, valueOf } from "../support/world";

type Usage = {
  product: string;
  onHand: number;
  workOrders: { id: string; quantity: number }[];
}[];

// S14 (engine document section 9): 3 units in stock, two orders of 2 units each; the second waits;
// the first drops to 1 and the second is tried again; the first completes, reopens, takes 3 and
// completes again; the second completes too.
describe("S14: reservation and profitability", () => {
  it(
    "reserves all or nothing, moves only the difference, warns below zero and costs from issues",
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
        const disc = partCard(world, "DISK", { purchase: 4_000_000 });
        // The opening stock: a purchase order of 3 received.
        orderAndReceive(world, [
          { supplier: supplier.id, product: disc.id, quantity: 30_000 },
        ]);
        const open = () =>
          save(world, "workorder.work-order", {
            type: type.id,
            account: account.id,
          }).id;
        const first = open();
        const second = open();
        const firstLine = partLine(world, first, disc.id, 20_000);
        const secondLine = partLine(world, second, disc.id, 20_000);
        expect(lineOf(world, first, firstLine).stock).toMatchObject({
          reserved: 20_000,
          toOrder: false,
        });
        // All or nothing: 1 left, the second holds none.
        expect(lineOf(world, second, secondLine).stock).toMatchObject({
          reserved: 0,
          toOrder: true,
        });

        const line = lineOf(world, first, firstLine);
        valueOf(
          world.call("workorder.line.update", {
            id: line.id,
            version: line.version,
            quantity: 10_000,
          })
        );
        expect(
          valueOf(world.call("parts.toOrder.retry", { product: disc.id }))
        ).toMatchObject({ reserved: 1 });
        expect(lineOf(world, second, secondLine).stock?.reserved).toBe(20_000);

        step(world, first, "start");
        expect(step(world, first, "complete").warnings).toEqual([]);
        step(world, first, "reopen", "Müşteri ikinci diski de istedi");
        const reopened = lineOf(world, first, firstLine);
        valueOf(
          world.call("workorder.line.update", {
            id: reopened.id,
            version: reopened.version,
            quantity: 30_000,
          })
        );
        expect(step(world, first, "complete").warnings).toEqual([]);
        // Only the difference moved: 1, then 2.
        expect(
          world.read<{ quantity: number }>(
            "SELECT quantity FROM stock_movement WHERE source_id = ? ORDER BY created_at",
            first
          )
        ).toEqual([{ quantity: 10_000 }, { quantity: 20_000 }]);

        step(world, second, "start");
        const warned = step(world, second, "complete").warnings;
        expect(warned).toEqual([
          expect.objectContaining({ reason: "negativeStock", onHand: -20_000 }),
        ]);
        // R37: the short stock and the orders that used it.
        const usage = valueOf<Usage>(world.call("parts.countVariance.usage"));
        expect(usage).toEqual([
          expect.objectContaining({
            product: disc.id,
            onHand: -20_000,
            // Where it is short and since when (E34).
            warehouse: expect.any(String),
            since: "2026-11-12",
            workOrders: [
              expect.objectContaining({ id: first, quantity: 30_000 }),
              expect.objectContaining({ id: second, quantity: 20_000 }),
            ],
          }),
        ]);
        // The part cost comes from the issues at the average cost (400,00 TL a unit).
        const [profit] = valueOf<{ partCost: number }[]>(
          world.call("workorder.profitability", { workOrders: [first] })
        );
        expect(profit?.partCost).toBe(120_000);
        // The same in R37: the short card, and its issues on the two orders.
        const short = reportPage(world, "R37");
        const quantities = (kind: string) =>
          short.rows
            .filter((row) => row.key.startsWith(`${kind}:`))
            .reduce((total, row) => total + Number(row.values.quantity), 0);
        expect(quantities("n")).toBe(-20_000);
        // The short row names its day and its warehouse (E34).
        const negative = short.rows.find((row) => row.key.startsWith("n:"));
        expect(negative?.values.day).toBe("2026-11-12");
        expect(String(negative?.values.warehouse)).not.toBe("");
        expect(quantities("u")).toBe(-50_000);
        expect(
          short.rows
            .filter((row) => row.key.startsWith("u:"))
            .map((row) => row.values.kind_label)
        ).toContain("Eksik parçanın kullanıldığı iş emri");
        // R16 reads the part cost of the order's lines.
        const profitRows = reportRows(world, "R16");
        expect(
          profitRows.find(
            (row) =>
              row.code ===
              world.read<{ code: string }>(
                "SELECT code FROM workorder_work_order WHERE id = ?",
                first
              )[0]?.code
          )
        ).toMatchObject({ cost: 120_000 });
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
