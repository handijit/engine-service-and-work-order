import type { WorkOrderLayers } from "@handijitcom/domain-work-order";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { rowOf, save, SLOW, valueOf } from "../support/world";

type Board = {
  columns: { key: string; label: string }[];
  cards: { id: string; column: string }[];
};

/** The oto servis stage set (its sector package's): seven stages over the core states. */
const WORKSHOP_STAGES = [
  { key: "kabul", label: "Kabul", state: "open" },
  { key: "tespit", label: "Tespit", state: "open" },
  { key: "onay_bekliyor", label: "Onay bekliyor", state: "awaiting_approval" },
  { key: "parca_bekliyor", label: "Parça bekliyor", state: "awaiting_parts" },
  { key: "onarimda", label: "Onarımda", state: "in_progress" },
  { key: "hazir", label: "Hazır", state: "completed" },
  { key: "teslim", label: "Teslim", state: "delivered" },
];

/** A sector's workshop flow with its stage sets. */
const flowsOf = (
  ...sets: { key: string; label: string; stages: typeof WORKSHOP_STAGES }[]
): WorkOrderLayers => ({
  workshop: [{ source: "paket.test", stageSets: sets }],
});

/** The board by stage of a world. */
const boardOf = (world: TestWorld): Board =>
  valueOf<Board>(world.call("planning.workshopBoard", {}));

/** A work order of `type` moved through `transitions`. */
const orderThrough = (
  world: TestWorld,
  type: string,
  account: string,
  transitions: readonly string[]
): string => {
  const order = save(world, "workorder.work-order", { type, account });
  for (const transition of transitions)
    valueOf(
      world.call("workorder.transition", {
        id: order.id,
        version: rowOf(world.call("workorder.work-order:get", order.id))
          .version,
        transition,
      })
    );
  return order.id;
};

// E12: the workshop board's columns are the sector's stages, not the engine's states.
describe("the workshop board by stage", () => {
  it(
    "shows the sector's stages and puts each card in its stage, the delivered off the board",
    () => {
      const world = createTestWorld({
        now: () => Date.parse("2026-11-12T07:00:00.000Z"),
        sector: {
          workOrderFlows: flowsOf({
            key: "oto",
            label: "Oto servis",
            stages: WORKSHOP_STAGES,
          }),
        },
      });
      try {
        const account = save(world, "party.account", {
          name: "Ayşe Yılmaz",
          kind: "individual",
        }).id;
        const type = save(world, "workorder.type", {
          code: "MEK",
          name: "Mekanik",
          stage_set: "oto",
        }).id;
        const through = (transitions: readonly string[]) =>
          orderThrough(world, type, account, transitions);
        const open = through([]);
        const working = through(["start"]);
        const approval = through(["start", "await_approval"]);
        const parts = through(["start", "await_parts"]);
        const outside = through(["start", "send_external"]);
        const ready = through(["start", "complete"]);
        const delivered = through(["start", "complete", "deliver"]);

        const board = boardOf(world);
        // The seven stages in the flow's order of states, the delivered one ("Teslim") left
        // out with its work.
        expect(board.columns.map((column) => column.label)).toEqual([
          "Kabul",
          "Tespit",
          "Onarımda",
          "Onay bekliyor",
          "Parça bekliyor",
          "Hazır",
        ]);
        const column = (id: string) =>
          board.cards.find((card) => card.id === id)?.column;
        expect(column(open)).toBe("kabul");
        expect(column(working)).toBe("onarimda");
        expect(column(approval)).toBe("onay_bekliyor");
        expect(column(parts)).toBe("parca_bekliyor");
        // A side state the set has no stage for stands in the work's stage.
        expect(column(outside)).toBe("onarimda");
        expect(column(ready)).toBe("hazir");
        expect(column(delivered)).toBeUndefined();

        // A card moved to the intake's second stage stays there.
        const moved = valueOf<{ version: number }>(
          world.call("planning.moveCard", {
            workOrder: open,
            version: rowOf(world.call("workorder.work-order:get", open))
              .version,
            stage: "tespit",
          })
        );
        expect(moved.version).toBeGreaterThan(1);
        expect(
          boardOf(world).cards.find((card) => card.id === open)?.column
        ).toBe("tespit");
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "follows the set the open work's types name; a state before every stage takes the first",
    () => {
      const world = createTestWorld({
        now: () => Date.parse("2026-11-12T07:00:00.000Z"),
        sector: {
          workOrderFlows: flowsOf(
            { key: "genel", label: "Genel", stages: WORKSHOP_STAGES },
            {
              key: "kisa",
              label: "Kısa",
              stages: [
                { key: "is", label: "İşte", state: "in_progress" },
                { key: "bitti", label: "Bitti", state: "completed" },
              ],
            }
          ),
        },
      });
      try {
        const account = save(world, "party.account", {
          name: "Ali Kaya",
          kind: "individual",
        }).id;
        const type = save(world, "workorder.type", {
          code: "KISA",
          name: "Kısa iş",
          stage_set: "kisa",
        }).id;
        const open = orderThrough(world, type, account, []);
        const board = boardOf(world);
        expect(board.columns.map((column) => column.key)).toEqual([
          "is",
          "bitti",
        ]);
        expect(board.cards.find((card) => card.id === open)?.column).toBe("is");
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "falls back to the engine's states for a program without a stage set",
    () => {
      const world = createTestWorld({
        now: () => Date.parse("2026-11-12T07:00:00.000Z"),
        sector: { workOrderFlows: {} },
      });
      try {
        const board = boardOf(world);
        expect(board.columns[0]).toEqual({ key: "open", label: "Açık" });
        expect(board.columns.map((column) => column.key)).not.toContain(
          "delivered"
        );
        expect(board.cards).toEqual([]);
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
