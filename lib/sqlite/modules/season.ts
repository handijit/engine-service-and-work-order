import { isMonthDay } from "@handijitcom/domain-safekeeping";
import { addDays, zonedTimeToInstant } from "@handijitcom/date";
import { OBJECT_ENTITY } from "@handijitcom/domain-asset";
import { z } from "zod";

import type { ServiceWorld } from "../world";

/** A kept item of domain-safekeeping, as a recall row's source (its season's invitation). */
const ITEM_SOURCE = "safekeeping.item";

/** A tyre season and the day of the year it starts (`recall.seasons`). */
const seasonSetting = z.array(
  z.object({
    season: z.enum(["summer", "winter"]),
    startsOn: z.string().regex(/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/),
  })
);
type Season = z.output<typeof seasonSetting>[number];

/** A season's occurrence: the season, its first day and the day the next season starts. */
type Occurrence = {
  readonly season: Season["season"];
  readonly startsOn: string;
  readonly endsOn: string;
};

/**
 * The seasons whose invitation window holds `today`: a season's window opens `lead` days before
 * its first day and closes when the next season starts. With the winter at 11-15 and the summer
 * at 04-01 and 30 days, 20 December is the winter's (from 15 November) and 10 March both the
 * winter's and the coming summer's.
 */
const seasonsDue = (
  seasons: readonly Season[],
  lead: number,
  today: string
): Occurrence[] => {
  const year = Number(today.slice(0, 4));
  const starts = [year - 1, year, year + 1, year + 2]
    .flatMap((each) =>
      seasons.map((season) => ({
        season: season.season,
        startsOn: `${String(each)}-${season.startsOn}`,
      }))
    )
    .sort((a, b) => a.startsOn.localeCompare(b.startsOn));
  return starts.flatMap((start, index) => {
    const next = starts
      .slice(index + 1)
      .find((each) => each.startsOn > start.startsOn);
    if (next === undefined) return [];
    const opens = addDays(start.startsOn, -lead);
    return today >= opens && today < next.startsOn
      ? [{ ...start, endsOn: next.startsOn }]
      : [];
  });
};

/** What the recall scan finds of a season: a kept set of that season, for its owner. */
type SeasonFound = {
  readonly sourceType: string;
  readonly sourceId: string;
  readonly account: string;
  readonly object: string | null;
  readonly reason: "season";
  readonly dueOn: string;
};

/**
 * The season's sets due on `today` (engine document section 5.2 recall, `season`): each tyre set
 * still on the shelf (taken in or stored) whose season's window holds the day, once per set and
 * season (the row's unique source and due day: the season's first day). A program without
 * seasons (`recall.seasons` empty) lists none.
 */
const seasonRows = (world: ServiceWorld, today: string): SeasonFound[] => {
  // A day no year has (31.02, taken by an earlier version) lists nothing instead of failing.
  const seasons = seasonSetting
    .parse(world.setting("recall.seasons"))
    .filter(({ startsOn }) => isMonthDay(startsOn));
  const lead = Number(world.setting("recall.seasonLeadDays"));
  const db = world.engine.context.db;
  return seasonsDue(seasons, lead, today).flatMap((occurrence) =>
    (
      db
        .prepare(
          `SELECT i.id AS id, i.account_id AS account, i.asset_type AS asset_type,
             i.asset_id AS asset_id
           FROM safekeeping_item i JOIN safekeeping_position p ON p.item_id = i.id
           WHERE i.deleted_at IS NULL AND i.type = 'tire_set' AND i.tire_season = ?
             AND p.status IN ('received', 'stored') AND p.received_at < ?
           ORDER BY p.received_at, i.id`
        )
        .all(
          occurrence.season,
          // A set taken in after its season began came off the car: not due for that season.
          new Date(
            zonedTimeToInstant(occurrence.startsOn, "00:00", {
              timeZone: world.timeZone,
            })
          ).toISOString()
        ) as {
        id: string;
        account: string;
        asset_type: string | null;
        asset_id: string | null;
      }[]
    ).map((item) => ({
      sourceType: ITEM_SOURCE,
      sourceId: item.id,
      account: item.account,
      object: item.asset_type === OBJECT_ENTITY ? item.asset_id : null,
      reason: "season" as const,
      dueOn: occurrence.startsOn,
    }))
  );
};

/**
 * Where the next season appointment goes (`recall.season.slot`): the first day from `from` on,
 * Sunday left out, that has fewer appointments than the day's capacity
 * (`recall.seasonCapacity`), at 09:00 plus a slot (`recall.seasonSlotMinutes`) per appointment
 * already that day. The user changes it in the appointment's form.
 */
const seasonSlot = (
  world: ServiceWorld,
  from: string
): { startsAt: string; endsAt: string } => {
  // A day takes one set at least, a slot is 5 minutes to 4 hours: the search always ends.
  const capacity = Math.max(1, Number(world.setting("recall.seasonCapacity")));
  const slot = Math.min(
    240,
    Math.max(5, Number(world.setting("recall.seasonSlotMinutes")))
  );
  const count = world.engine.context.db.prepare(
    `SELECT COUNT(*) AS count FROM scheduling_appointment
      WHERE deleted_at IS NULL AND status <> 'cancelled' AND substr(starts_at, 1, 10) = ?`
  );
  const at = (day: string, minutes: number): string =>
    `${day}T${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  for (let offset = 0; ; offset += 1) {
    const day = addDays(from, offset);
    const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
    const booked = (count.get(day) as { count: number }).count;
    // A day full by the capacity, or whose next slot would run past the evening, is skipped.
    const start = 9 * 60 + booked * slot;
    if (weekday === 0 || booked >= capacity || start + slot >= 24 * 60)
      continue;
    return { startsAt: at(day, start), endsAt: at(day, start + slot) };
  }
};

export type { Occurrence, Season };
export { ITEM_SOURCE, seasonRows, seasonsDue, seasonSetting, seasonSlot };
