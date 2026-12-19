import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { refusalOf, SLOW, valueOf } from "../support/world";

type Row = { id: string; version: number; grade: string; score: number };

// S06 (engine document section 9): three calls, one of the "gaz kokusu" rule (urgent), an ordinary
// one waiting 30 hours and one set "yüksek" by hand with its reason: the queue is grade, score,
// earlier arrival; the waiting points are 30; the reason is kept; a change without one is refused.
describe("S06: the priority queue", () => {
  it(
    "orders by grade, score and arrival, with the waiting points and the user's grade",
    () => {
      let now = Date.parse("2026-12-18T06:00:00.000Z");
      const world = createTestWorld({
        now: () => now,
        sector: {
          settings: {
            "request.triage": [
              {
                key: "gas_smell",
                label: "Gaz kokusu var",
                kind: "flag",
                warning: {
                  when: "true",
                  text: "Gaz kokusu: acil hattı 187'yi arayın.",
                },
              },
            ],
            "request.priorityRules": [
              {
                field: "triage.gas_smell",
                value: "true",
                points: 90,
                description: "Gaz kokusu",
              },
            ],
          },
        },
      });
      try {
        const create = (name: string, triage: object): string =>
          valueOf<{ id: string }>(
            world.call("request.create", {
              name,
              description: "Kombi çalışmıyor",
              triage,
            })
          ).id;
        const ordinary = create("Ali Şahin", {});
        now += 30 * 60 * 60 * 1000;
        const handGraded = create("Hasan Doğan", {});
        const gas = create("Zeynep Çelik", { gas_smell: true });
        const get = (id: string): Row =>
          valueOf<Row>(world.call("request.get", { id }));
        expect(
          refusalOf(
            world.call("request.priority.override", {
              id: handGraded,
              version: get(handGraded).version,
              grade: "high",
              reason: "",
            })
          ).code
        ).toBe("INVALID");
        valueOf(
          world.call("request.priority.override", {
            id: handGraded,
            version: get(handGraded).version,
            grade: "high",
            reason: "Evde bebek var",
          })
        );
        valueOf(world.call("request.refresh"));
        const queue = valueOf<{ rows: Row[] }>(
          world.call("request.queue", { tab: "open" })
        ).rows;
        expect(queue.map((row) => row.id)).toEqual([gas, handGraded, ordinary]);
        expect(get(gas)).toMatchObject({ grade: "urgent", score: 90 });
        const explained = valueOf<{
          waitingPoints: number;
          overrideReason: string;
        }>(world.call("request.priority.explain", { id: ordinary }));
        expect(explained.waitingPoints).toBeGreaterThanOrEqual(29);
        expect(explained.waitingPoints).toBeLessThanOrEqual(30);
        expect(
          valueOf<{ overrideReason: string; grade: string }>(
            world.call("request.priority.explain", { id: handGraded })
          )
        ).toMatchObject({ grade: "high", overrideReason: "Evde bebek var" });
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
