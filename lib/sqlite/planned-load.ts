import { addDays } from "@handijitcom/date";
import { createStore } from "@handijitcom/data/sqlite";
import type { Resource } from "@handijitcom/domain-scheduling";

import { SERVICE_TABLE } from "./schema";
import type { ServiceWorld } from "./world";

/** The minutes a holding `sa` of a query keeps a person for. */
const HELD_MINUTES_SQL =
  "CAST(round((julianday(sa.ends_at) - julianday(sa.starts_at)) * 1440) AS INTEGER)";

type PlannedLoad = {
  /**
   * Runs a change of what holds people (a plan entry, an appointment): what its past days held
   * stays theirs (`service_planned_load`).
   */
  readonly change: <T>(
    owner: { readonly type: string; readonly id: string },
    work: () => T
  ) => T;
  /** Keeps the daily capacity a person had until yesterday before it is changed. */
  readonly capacity: (before: Resource, minutes: number | null) => void;
};

/** What "iş yükü" was told of the days gone by, kept through later changes of the plan. */
const plannedLoad = (world: ServiceWorld): PlannedLoad => {
  const { db, data } = world.engine.context;
  const loads = createStore(data, SERVICE_TABLE.service_planned_load);
  const capacities = createStore(data, SERVICE_TABLE.service_resource_capacity);
  const heldBefore = db.prepare(
    `SELECT sa.resource_id AS resource, substr(sa.starts_at, 1, 10) AS day,
       ${HELD_MINUTES_SQL} AS minutes FROM scheduling_allocation sa
      WHERE sa.owner_type = ? AND sa.owner_id = ? AND substr(sa.starts_at, 1, 10) < ?`
  );
  return {
    change: ({ type, id }, work) => {
      const today = world.today();
      const held = (sign: 1 | -1) =>
        (
          heldBefore.all(type, id, today) as {
            resource: string;
            day: string;
            minutes: number;
          }[]
        ).map((row) => ({ ...row, minutes: sign * row.minutes }));
      const before = held(1);
      const done = work();
      const moved = new Map<
        string,
        { resource: string; day: string; minutes: number }
      >();
      for (const row of [...before, ...held(-1)]) {
        const key = `${row.resource}:${row.day}`;
        moved.set(key, {
          ...row,
          minutes: row.minutes + (moved.get(key)?.minutes ?? 0),
        });
      }
      for (const { resource, day, minutes } of moved.values())
        if (minutes !== 0)
          loads.insert({ resource_id: resource, day, minutes });
      return done;
    },
    capacity: (before, minutes) => {
      if (before.dailyCapacityMin === minutes) return;
      const validTo = addDays(world.today(), -1);
      const kept = capacities.list({
        where: "resource_id = ? AND valid_to = ?",
        params: [before.id, validTo],
      });
      // Changed again today: what stood until yesterday is kept already.
      if (kept.length === 0)
        capacities.insert({
          resource_id: before.id,
          valid_to: validTo,
          minutes: before.dailyCapacityMin,
        });
    },
  };
};

export type { PlannedLoad };
export { HELD_MINUTES_SQL, plannedLoad };
