import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { deliver, refusalOf, save, SLOW, valueOf } from "../support/world";

const DAY = 86_400_000;

// The scheduler's jobs of section 5.3 as the data process runs them, and R05 over the staff's
// working hours.
describe("the nightly scans: uncollected goods, no satisfaction call", () => {
  it(
    "opens one task a notice step and no call for a delivered work order",
    () => {
      let now = Date.parse("2026-11-12T09:00:00.000Z");
      const world = createTestWorld({ now: () => now });
      try {
        const owner = save(world, "party.account", {
          name: "Zeynep Kaya",
          kind: "individual",
          phone: "0533 111 22 33",
        });
        const car = save(world, "vehicle.profile", {
          plate: "06 ABC 06",
          owner: owner.id,
        });
        const type = save(world, "workorder.type", {
          code: "LASTIK",
          name: "Lastik değişimi",
        });
        const order = () =>
          save(world, "workorder.work-order", {
            type: type.id,
            account: owner.id,
            object: car.object,
          });
        // A set kept and ready to be taken: a task at 7 days, none again, the next at 15.
        const kept = valueOf<{ id: string; label: string }>(
          world.call("safekeeping.item.receive", {
            account: owner.id,
            object: car.object,
            type: "general",
            label: "LT-0001",
            description: "Kışlık lastikler",
          })
        );
        valueOf(world.call("safekeeping.ready", { item: kept.id }));
        const scan = () =>
          valueOf<{ opened: number }>(
            world.call("safekeeping.uncollected.scan")
          ).opened;
        expect(scan()).toBe(0);
        now += 8 * DAY;
        expect(scan()).toBe(1);
        expect(scan()).toBe(0);
        now += 8 * DAY;
        expect(scan()).toBe(1);
        expect(
          world.read<{ title: string }>(
            `SELECT title FROM reminder_task WHERE kind = 'safekeeping.uncollected'
              ORDER BY created_at`
          )
        ).toEqual([
          {
            title:
              "LT-0001 etiketli emanet 7 gündür teslim alınmadı: sahibine haber verin",
          },
          {
            title:
              "LT-0001 etiketli emanet 15 gündür teslim alınmadı: sahibine haber verin",
          },
        ]);

        // Guard (7.0): a delivery opens no satisfaction call and there is no nightly call job.
        const delivered = order();
        deliver(world, delivered.id);
        expect(
          world.read(
            `SELECT id FROM reminder_task WHERE kind = 'feedback.call'`
          )
        ).toEqual([]);
        expect(() => world.call("feedback.scheduleCall")).toThrow(
          /Unknown channel/
        );

        // A closed work order keeps nothing new (S29).
        expect(
          refusalOf(
            world.call("safekeeping.item.receive", {
              workOrder: delivered.id,
              type: "general",
            })
          )
        ).toMatchObject({ code: "WRONG_STATUS", reason: "workOrderEnded" });
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
