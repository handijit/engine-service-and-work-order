import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { lineOf, orderSetup, partCard, partLine } from "../support/parts";
import { reportRows, rowOf, save, SLOW, valueOf } from "../support/world";

type Group = { supplier: string | null; lines: { line: string }[] };

// S07 (engine document section 9): a part not in stock → "Sipariş edilecek" → a purchase order
// drafted per supplier → goods receipt: the waiting lines reserve in their order. A short part
// never moves the work order by itself (ux/oto-servis.md 1.7): the user marks it "Parça
// bekliyor" and takes the mark off with "Parça geldi".
describe("S07: a part waits, is ordered and arrives", () => {
  it(
    "keeps no reservation while short, drafts per supplier, reserves in order; the state is the user's",
    () => {
      const world = createTestWorld({
        now: () => Date.parse("2026-11-12T09:00:00.000Z"),
      });
      try {
        const { type, account } = orderSetup(world);
        const supplierA = save(world, "party.account", {
          name: "Yedek Parça A",
          kind: "corporate",
        });
        const supplierB = save(world, "party.account", {
          name: "Yedek Parça B",
          kind: "corporate",
        });
        const pump = partCard(world, "POMPA");
        const filter = partCard(world, "FILTRE");
        const open = () =>
          save(world, "workorder.work-order", {
            type: type.id,
            account: account.id,
          });
        const first = open();
        const second = open();
        const pumpFirst = partLine(world, first.id, pump.id, 20_000);
        const pumpSecond = partLine(world, second.id, pump.id, 10_000);
        const filterSecond = partLine(world, second.id, filter.id, 10_000);
        // A job short of a part stays under way; the user marks it as waiting.
        const wait = (order: string, waiting: boolean) =>
          valueOf(
            world.call("workorder.partsWaiting.set", {
              workOrder: order,
              waiting,
            })
          );
        const statusOf = (order: string) =>
          rowOf(world.call("workorder.work-order:get", order)).status;
        for (const order of [first.id, second.id]) {
          expect(statusOf(order)).toBe("in_progress");
          wait(order, true);
          expect(statusOf(order)).toBe("awaiting_parts");
        }
        // Each short line's wait is open to order: the waits' list, the dashboard's figure and
        // "Sipariş edilecek" count the same three lines.
        expect(
          world.read("SELECT status FROM service_part_wait ORDER BY created_at")
        ).toEqual([
          { status: "to_order" },
          { status: "to_order" },
          { status: "to_order" },
        ]);
        const figures = valueOf<{
          figures: {
            id: string;
            result: { rows: { values: { count: number } }[] };
          }[];
        }>(world.call("dashboard.tiles")).figures;
        expect(
          figures.find((figure) => figure.id === "parts.waiting")?.result
            .rows[0]?.values
        ).toEqual({ count: 3 });
        // The line holds no reservation and waits ("Sipariş edilecek").
        expect(lineOf(world, first.id, pumpFirst).stock).toEqual({
          reserved: 0,
          issued: 0,
          toOrder: true,
        });
        const groups = valueOf<Group[]>(world.call("parts.toOrder.list"));
        expect(
          groups.flatMap((group) => group.lines.map((line) => line.line))
        ).toEqual([pumpFirst, pumpSecond, filterSecond]);

        // One draft per supplier; the lines' waits stay to order until it is issued,
        // but no line is offered again.
        const drafts = valueOf<string[]>(
          world.call("parts.purchaseOrder.draft", {
            items: [
              { supplier: supplierA.id, line: pumpFirst },
              { supplier: supplierA.id, line: pumpSecond },
              { supplier: supplierB.id, line: filterSecond },
            ],
            deliveryDate: "2026-11-14",
          })
        );
        expect(drafts).toHaveLength(2);
        const waits = world.read<{ status: string; supplier: string }>(
          "SELECT status, supplier_account_id AS supplier FROM service_part_wait ORDER BY created_at"
        );
        expect(waits.map((wait) => wait.status)).toEqual([
          "to_order",
          "to_order",
          "to_order",
        ]);
        expect(valueOf<Group[]>(world.call("parts.toOrder.list"))).toEqual([]);

        const issue = (orderId: string) => {
          const draft = rowOf(world.call("parts.purchase-order:get", orderId));
          valueOf(
            world.call("parts.purchaseOrder.issue", {
              id: draft.id,
              version: draft.version,
            })
          );
          return world.read<{ id: string; quantity: number }>(
            "SELECT id, quantity FROM commercialdocument_line WHERE document_id = ? ORDER BY position",
            orderId
          );
        };
        const [orderA, orderB] = drafts as [string, string];
        const linesA = issue(orderA);
        // The issued order's waits are ordered; the other draft's still wait to be ordered.
        expect(
          world
            .read<{ status: string }>(
              "SELECT status FROM service_part_wait ORDER BY created_at"
            )
            .map((wait) => wait.status)
        ).toEqual(["ordered", "ordered", "to_order"]);
        // The first line's goods: the first order's line reserves; its order stays waiting.
        const firstReceipt = valueOf<{
          reserved: number;
          resumed: string[];
        }>(
          world.call("parts.receive", {
            order: orderA,
            lines: [{ line: linesA[0]?.id, quantity: 20_000 }],
          })
        );
        expect(firstReceipt).toMatchObject({ reserved: 1, resumed: [] });
        // The order's lines with what came of each, for the goods receipt screen.
        expect(
          valueOf<{
            status: string;
            lines: { quantity: number; received: number; tracking: string }[];
          }>(world.call("parts.purchaseOrder.lines", { id: orderA }))
        ).toMatchObject({
          status: "final",
          lines: [
            { quantity: 20_000, received: 20_000, tracking: "none" },
            { quantity: 10_000, received: 0, tracking: "none" },
          ],
        });
        expect(lineOf(world, first.id, pumpFirst).stock).toMatchObject({
          reserved: 20_000,
          toOrder: false,
        });
        expect(lineOf(world, second.id, pumpSecond).stock?.toOrder).toBe(true);
        expect(
          rowOf(world.call("workorder.work-order:get", first.id)).status
        ).toBe("awaiting_parts");
        // "Parça geldi": the user takes the mark off.
        wait(first.id, false);
        expect(
          rowOf(world.call("workorder.work-order:get", first.id)).status
        ).toBe("in_progress");
        // The rest: the second order's pump reserves, but its filter still waits.
        expect(
          valueOf(
            world.call("parts.receive", {
              order: orderA,
              lines: [{ line: linesA[1]?.id, quantity: 10_000 }],
            })
          )
        ).toMatchObject({ reserved: 1, resumed: [] });
        expect(
          rowOf(world.call("workorder.work-order:get", second.id)).status
        ).toBe("awaiting_parts");
        const linesB = issue(orderB);
        expect(
          valueOf(
            world.call("parts.receive", {
              order: orderB,
              lines: [{ line: linesB[0]?.id, quantity: 10_000 }],
              supplierDocument: "IRS-778",
            })
          )
        ).toMatchObject({ reserved: 1, resumed: [] });
        expect(
          rowOf(world.call("workorder.work-order:get", second.id)).status
        ).toBe("awaiting_parts");
        expect(
          world.read("SELECT status FROM service_part_wait ORDER BY created_at")
        ).toEqual([
          { status: "arrived" },
          { status: "arrived" },
          { status: "arrived" },
        ]);
        // İş emirleri > Parçası gelen: the work orders a part arrived for, counted for the tab.
        const arrivedFor = valueOf<{ rows: { id: string }[]; total: number }>(
          world.call("workorder.view.list", { partsArrived: true })
        );
        expect(arrivedFor.rows.map((row) => row.id).sort()).toEqual(
          [first.id, second.id].sort()
        );
        // R04: the three waits, by supplier, each arrived on the day it began.
        const waited = reportRows(world, "R04");
        expect(
          waited.map((row) => [row.supplier, row.status_label]).sort()
        ).toEqual([
          ["Yedek Parça A", "Geldi"],
          ["Yedek Parça A", "Geldi"],
          ["Yedek Parça B", "Geldi"],
        ]);
        for (const row of waited)
          expect(row).toMatchObject({
            since: "2026-11-12",
            expected_on: "2026-11-14",
            arrived_on: "2026-11-12",
            waited_days: 0,
          });
        // The order is delivered whole: closed by its receipts (domain-commercial-document).
        expect(
          rowOf(world.call("parts.purchase-order:get", orderA)).status
        ).toBe("closed");
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it("lists a job waiting for a part nobody wrote", () => {
    const world = createTestWorld({
      now: () => Date.parse("2026-11-12T09:00:00.000Z"),
    });
    try {
      const { type, account } = orderSetup(world);
      const order = save(world, "workorder.work-order", {
        type: type.id,
        account: account.id,
      });
      valueOf(
        world.call("workorder.partsWaiting.set", {
          workOrder: order.id,
          waiting: true,
        })
      );
      expect(reportRows(world, "R04")).toMatchObject([
        {
          code: order.code,
          part: "Parçası yazılmamış",
          status_label: "Sipariş edilecek",
          since: "2026-11-12",
          waited_days: 0,
        },
      ]);
    } finally {
      world.close();
    }
  });
});
