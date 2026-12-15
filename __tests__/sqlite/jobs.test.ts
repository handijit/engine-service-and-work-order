import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import {
  refusalOf,
  reportRows,
  rowOf,
  save,
  SLOW,
  valueOf,
} from "../support/world";

const DAY = 86_400_000;

// The scheduler's jobs of section 5.3 (M5) as the data process runs them, and R05 over the staff's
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
          stage_set: "standart",
        });
        const order = () =>
          save(world, "workorder.work-order", {
            type: type.id,
            account: owner.id,
            object: car.object,
          });
        const move = (id: string, transitions: readonly string[]): void => {
          for (const transition of transitions)
            valueOf(
              world.call("workorder.transition", {
                id,
                version: rowOf(world.call("workorder.work-order:get", id))
                  .version,
                transition,
              })
            );
        };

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
        move(delivered.id, ["start", "complete", "deliver"]);
        expect(
          world.read(
            `SELECT id FROM reminder_task WHERE kind = 'feedback.call'`
          )
        ).toEqual([]);
        expect(() => world.call("feedback.scheduleCall")).toThrow(
          /Unknown channel/
        );

        // A closed work order keeps nothing new (S29).
        move(delivered.id, ["close"]);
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

describe("R05: the occupancy over the working hours", () => {
  it(
    "counts an usta's weekly hours less the days away, another's daily capacity",
    () => {
      const world = createTestWorld({
        now: () => Date.parse("2026-11-16T09:00:00.000Z"),
      });
      try {
        const technician = save(world, "staff.employee", { name: "Usta" });
        save(world, "planning.resource", {
          name: "Usta",
          employee: technician.id,
        });
        save(world, "planning.resource", {
          name: "Kalfa",
          employee: save(world, "staff.employee", { name: "Kalfa" }).id,
          daily_capacity_min: 600,
        });
        valueOf(
          world.call("staff.availability.save", {
            employee: technician.id,
            hours: [1, 2, 3, 4, 5].map((weekday) => ({
              weekday,
              start: "08:30",
              end: "18:00",
            })),
          })
        );
        valueOf(
          world.call("staff.availability.markAbsent", {
            employee: technician.id,
            from: "2026-11-12",
            to: "2026-11-12",
          })
        );
        const rows = reportRows(world, "R05", {
          period: { from: "2026-11-09", to: "2026-11-15" },
        });
        // Monday to Friday, 570 minutes a day, Thursday away; the kalfa 600 a day of the seven.
        expect(
          Object.fromEntries(rows.map((row) => [row.name, row.capacity_min]))
        ).toEqual({ Usta: 4 * 570, Kalfa: 7 * 600 });
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
