import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { rowOf, save, SLOW, valueOf } from "../support/world";

type Page = { rows: Record<string, unknown>[]; total: number };

// S05 (engine document section 9): a 12 months / 10.000 km plan on a vehicle; two readings 90
// days apart, 10.000 → 13.000 km. The forecast comes first (2027-06-10 before the calendar's
// 2027-08-14), the reminder 15 days earlier (2027-05-26), and the recall list has the row then.
describe("S05: the meter's forecast", () => {
  it(
    "takes the earlier of the forecast and the calendar, lists it on its reminder day, leaves a jump out",
    () => {
      const world = createTestWorld({
        now: () => Date.parse("2026-11-12T09:00:00.000Z"),
      });
      try {
        const owner = save(world, "party.account", {
          name: "Kemal Aydın",
          kind: "individual",
          phone: "0532 555 66 77",
        });
        const car = save(world, "vehicle.profile", {
          plate: "34 SAY 05",
          owner: owner.id,
        });
        const object = car.object as string;
        const plan = save(world, "asset.plan", {
          object,
          name: "Periyodik bakım",
          interval_unit: "month",
          interval_every: 12,
          meter_every: 10_000,
          start_on: "2026-08-14",
          start_meter: 10_000,
          reminder_days: 15,
        });
        expect(plan.due_on).toBe("2027-08-14");
        for (const [at, value] of [
          ["2026-08-14T08:00:00.000Z", 10_000],
          ["2026-11-12T08:00:00.000Z", 13_000],
        ] as const)
          expect(
            valueOf<{ suspicious: boolean }>(
              world.call("asset.meter.post", { object, at, value })
            ).suspicious
          ).toBe(false);
        expect(rowOf(world.call("asset.plan:get", plan.id)).due_on).toBe(
          "2027-06-10"
        );
        // A jump of 3.000 km in a day (over 1.500) is suspicious and left out of the forecast.
        expect(
          valueOf<{ suspicious: boolean }>(
            world.call("asset.meter.post", {
              object,
              at: "2026-11-13T08:00:00.000Z",
              value: 16_000,
            })
          ).suspicious
        ).toBe(true);
        expect(rowOf(world.call("asset.plan:get", plan.id)).due_on).toBe(
          "2027-06-10"
        );

        // The day before the reminder day: nothing yet; on it, one row, due on the forecast.
        expect(
          valueOf(world.call("recall.scan", { on: "2027-05-25" }))
        ).toEqual({ added: 0, changed: 0 });
        expect(
          valueOf(world.call("recall.scan", { on: "2027-05-26" }))
        ).toEqual({ added: 1, changed: 0 });
        // The scan runs again (at night and at start-up): the row does not double.
        expect(
          valueOf(world.call("recall.scan", { on: "2027-05-27" }))
        ).toEqual({ added: 0, changed: 0 });
        const list = world.call<Page>("recall.recall:list", {});
        expect(list.total).toBe(1);
        expect(list.rows[0]).toMatchObject({
          account: owner.id,
          object,
          reason: "maintenance",
          title: "Periyodik bakım (34 SAY 05)",
          due_on: "2027-06-10",
          status: "listed",
          consent: true,
          phone: "+905325556677",
        });
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
