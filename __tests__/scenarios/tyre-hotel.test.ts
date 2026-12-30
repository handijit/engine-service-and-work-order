import { SERVICE_MODULE_CODES } from "@handijitcom/engine-service-and-work-order";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { seasonsDue } from "../../lib/sqlite/modules/season";
import { weekStart, yearsBetween } from "../../lib/sqlite/modules/storage";
import { safekeepingUndoLabels } from "../../lib/sqlite/safekeeping-texts";
import {
  refusalOf,
  reportRows,
  rowOf,
  save,
  SLOW,
  valueOf,
} from "../support/world";

type Stored = {
  id: string;
  version: number;
  label: string;
  status: string;
  account: string;
  phone: string | null;
  objectCode: string;
  size: string | null;
  bin: string | null;
  advice: string[];
  ageYears: number | null;
  plannedOut: string | null;
};
type Page<T> = { rows: T[]; total: number };

/** Lastik oteli's sector: tyre sets, the two seasons, the 3 mm and 6-year advice. */
const TYRE_HOTEL = {
  terms: {
    custody: "Lastik takımı",
    "custody.plural": "Lastik takımları",
    "custody.acc": "lastik takımını",
  },
  settings: {
    "safekeeping.kind": "tire_set",
    "recall.seasons": [
      { season: "winter", startsOn: "11-15" },
      { season: "summer", startsOn: "04-01" },
    ],
  },
};

/** A clock the test moves: the company's moment of each write. */
const clockAt = (instant: string) => {
  let at = Date.parse(instant);
  return {
    now: () => at,
    set: (next: string) => {
      at = Date.parse(next);
    },
  };
};

const customer = (world: TestWorld, name: string, phone?: string) =>
  save(world, "party.account", {
    name,
    kind: "individual",
    ...(phone === undefined ? {} : { phone }),
  });

/** A montaj ustası: a staff card and its place in the plan. */
const ustaOf = (world: TestWorld) =>
  save(world, "planning.resource", {
    name: "Ali Usta",
    employee: save(world, "staff.employee", { name: "Ali Usta" }).id,
  });

/** Writes a setting over the version it has. */
const setting = (world: TestWorld, key: string, value: unknown) => {
  const read = valueOf<Record<string, { version: number | null }>>(
    world.call("core.settings.get", { keys: [key] })
  );
  const version = read[key]?.version ?? null;
  valueOf(
    world.call("core.settings.save", {
      key,
      value,
      ...(version === null ? {} : { version }),
    })
  );
};

const receive = (world: TestWorld, input: object) =>
  valueOf<{ id: string; label: string }>(
    world.call("safekeeping.item.receive", {
      // A car's summer and winter sets may both be kept.
      accept: ["same_asset"],
      ...input,
    })
  );

describe("the tyre hotel's storage reads, rack layout and seasons", () => {
  it("knows a DOT week's day and a tyre's age in whole years", () => {
    expect(weekStart("0118")).toBe("2018-01-01");
    expect(weekStart("5223")).toBe("2023-12-25");
    expect(weekStart("")).toBeNull();
    expect(yearsBetween("2018-01-01", "2026-12-20")).toBe(8);
    expect(yearsBetween("2023-12-25", "2026-12-20")).toBe(2);
  });

  it("names a kept item's undo steps in the sector's word", () => {
    expect(
      safekeepingUndoLabels((key) =>
        key === "custody" ? "Lastik takımı" : key
      )
    ).toEqual({
      receive: "Lastik takımı alındı",
      place: "Lastik takımı rafa yerleşti",
      ready: "Lastik takımı teslime hazır",
      move: "Lastik takımı göze kondu",
    });
  });

  it("opens a season's window before it starts and closes it at the next one", () => {
    const seasons = TYRE_HOTEL.settings["recall.seasons"] as {
      season: "winter" | "summer";
      startsOn: string;
    }[];
    expect(seasonsDue(seasons, 30, "2026-12-20")).toEqual([
      { season: "winter", startsOn: "2026-11-15", endsOn: "2027-04-01" },
    ]);
    expect(seasonsDue(seasons, 30, "2027-03-10")).toEqual([
      { season: "winter", startsOn: "2026-11-15", endsOn: "2027-04-01" },
      { season: "summer", startsOn: "2027-04-01", endsOn: "2027-11-15" },
    ]);
    expect(seasonsDue(seasons, 30, "2026-07-01")).toEqual([
      { season: "summer", startsOn: "2026-04-01", endsOn: "2026-11-15" },
    ]);
    expect(seasonsDue([], 30, "2026-07-01")).toEqual([]);
    // One season a year: its window runs to the next year's.
    expect(
      seasonsDue([{ season: "winter", startsOn: "11-15" }], 0, "2026-12-20")
    ).toEqual([
      { season: "winter", startsOn: "2026-11-15", endsOn: "2027-11-15" },
    ]);
  });

  it(
    "lays out blocks, lists the sets with their owner, vehicle, bin and advice, moves them, counts Bugün",
    () => {
      // Sunday 20 December 2026, 12:00 in Istanbul.
      const world = createTestWorld({
        now: () => Date.parse("2026-12-20T09:00:00.000Z"),
        sector: TYRE_HOTEL,
      });
      try {
        expect(valueOf(world.call("safekeeping.layout"))).toEqual([]);
        expect(
          valueOf(
            world.call("safekeeping.layout.addBlock", {
              code: "a",
              shelves: 2,
              bins: 3,
            })
          )
        ).toMatchObject({ bins: 6 });
        expect(
          refusalOf(
            world.call("safekeeping.layout.addBlock", {
              code: "A",
              shelves: 1,
              bins: 1,
            })
          )
        ).toMatchObject({ code: "INVALID", reason: "blockTaken" });
        const blockB = valueOf<{ id: string }>(
          world.call("safekeeping.layout.addBlock", {
            code: "B",
            shelves: 1,
            bins: 2,
          })
        );
        expect(valueOf(world.call("safekeeping.layout"))).toMatchObject([
          { code: "A", shelves: 2, bins: 6, occupied: 0 },
          { code: "B", shelves: 1, bins: 2, occupied: 0 },
        ]);

        const ayse = customer(world, "Ayşe Yılmaz", "0532 111 22 33");
        const mert = customer(world, "Mert Kaya");
        const car = save(world, "vehicle.profile", {
          plate: "34 ABC 123",
          owner: ayse.id,
        });
        // Worn and old: 2,5 mm, made in the first week of 2018.
        const winter = receive(world, {
          account: ayse.id,
          object: car.object,
          type: "tire_set",
          pieces: 4,
          tire: {
            size: "205/55 r16",
            brand: "Michelin",
            season: "winter",
            weekCode: "0118",
            treadDepth: 25_000,
            withRim: true,
            loadIndex: "91H",
          },
        });
        const summer = receive(world, {
          account: ayse.id,
          object: car.object,
          type: "tire_set",
          tire: {
            size: "205/55 R16",
            season: "summer",
            weekCode: "5223",
            treadDepth: 70_000,
          },
        });
        const box = receive(world, {
          account: mert.id,
          type: "general",
          description: "Jant kapağı",
        });

        // The free bins in pick order; an item's own suggestion first.
        const free = valueOf<{ code: string }[]>(
          world.call("safekeeping.bins.free", {})
        );
        expect(free.map((bin) => bin.code)).toEqual([
          "A-01-01",
          "A-01-02",
          "A-01-03",
          "A-02-01",
          "A-02-02",
          "A-02-03",
          "B-01-01",
          "B-01-02",
        ]);
        const forWinter = valueOf<{ id: string; code: string }[]>(
          world.call("safekeeping.bins.free", { item: winter.id })
        );
        expect(forWinter[0]?.code).toBe("A-01-01");
        expect(forWinter).toHaveLength(8);
        const binOf = (code: string) =>
          (free as unknown as { id: string; code: string }[]).find(
            (bin) => bin.code === code
          )?.id as string;
        expect(
          valueOf(
            world.call("safekeeping.move", {
              item: winter.id,
              bin: binOf("A-01-01"),
            })
          )
        ).toMatchObject({ bin: "A-01-01" });
        expect(
          refusalOf(
            world.call("safekeeping.move", {
              item: summer.id,
              bin: binOf("A-01-01"),
            })
          ).code
        ).toBe("CONFLICT");
        valueOf(
          world.call("safekeeping.move", {
            item: summer.id,
            bin: binOf("A-02-03"),
          })
        );
        const suggested = valueOf<{ code: string }[]>(
          world.call("safekeeping.bins.free", { item: box.id })
        );
        expect(suggested[0]?.code).toBe("A-01-02");

        // The list: open sets, newest first, with the owner, the plate, the bin and the advice.
        const list = valueOf<Page<Stored>>(
          world.call("safekeeping.view.list", {})
        );
        expect(list.total).toBe(3);
        const byId = new Map(list.rows.map((row) => [row.id, row]));
        expect(byId.get(winter.id)).toMatchObject({
          label: winter.label,
          status: "stored",
          account: "Ayşe Yılmaz",
          phone: "0532 111 22 33",
          objectCode: "34 ABC 123",
          size: "205/55 R16",
          bin: "A-01-01",
          advice: ["tread", "age"],
          ageYears: 8,
        });
        expect(byId.get(summer.id)).toMatchObject({
          advice: [],
          ageYears: 2,
          bin: "A-02-03",
        });
        expect(byId.get(box.id)).toMatchObject({
          phone: null,
          objectCode: "",
          size: null,
          advice: [],
          ageYears: null,
          bin: null,
        });
        const search = (text: string) =>
          valueOf<Page<Stored>>(
            world.call("safekeeping.view.list", { search: text })
          ).rows.map((row) => row.id);
        expect(search("34abc")).toEqual(
          expect.arrayContaining([winter.id, summer.id])
        );
        expect(search(winter.label.toLowerCase())).toEqual([winter.id]);
        expect(search("205/55r16")).toHaveLength(2);
        expect(search("mert")).toEqual([box.id]);
        expect(search("   ")).toHaveLength(3);
        expect(
          valueOf<Page<Stored>>(
            world.call("safekeeping.view.list", {
              object: car.object,
              account: ayse.id,
            })
          ).total
        ).toBe(2);
        expect(
          valueOf<Page<Stored>>(
            world.call("safekeeping.view.list", { statuses: ["released"] })
          ).total
        ).toBe(0);

        // A set's page: its ledger and notices.
        valueOf(
          world.call("safekeeping.notice.record", {
            items: [winter.id],
            channel: "phone",
            body: "Aradık",
          })
        );
        expect(
          valueOf(world.call("safekeeping.view.get", { id: winter.id }))
        ).toMatchObject({
          item: { id: winter.id },
          history: [
            { kind: "intake", bin: null },
            { kind: "place", bin: "A-01-01" },
          ],
          notices: [{ channel: "phone", body: "Aradık" }],
        });
        expect(
          refusalOf(
            world.call("safekeeping.view.get", {
              id: "0190a7c2-0000-7000-8000-000000000000",
            })
          ).code
        ).toBe("NOT_FOUND");

        // Ready to be collected: its waiting starts.
        valueOf(world.call("safekeeping.ready", { item: box.id }));
        expect(
          valueOf<Page<Stored & { waitingDays: number | null }>>(
            world.call("safekeeping.view.list", { account: mert.id })
          ).rows[0]?.waitingDays
        ).toBe(0);

        // Bugün: the set planned out today, today's appointments, the free bins.
        const stored = rowOf(world.call("safekeeping.item:get", winter.id));
        save(world, "safekeeping.item", {
          id: winter.id,
          version: stored.version,
          planned_out: "2026-12-20",
        });
        const usta = ustaOf(world);
        save(world, "planning.appointment", {
          starts_at: "2026-12-20T10:00",
          ends_at: "2026-12-20T10:30",
          resources: [usta.id],
          account: ayse.id,
          object: car.object,
          title: "Sezon değişimi",
        });
        // Bugün çıkacak: the sets planned out on a day.
        expect(
          valueOf<Page<Stored>>(
            world.call("safekeeping.view.list", { plannedOut: "2026-12-20" })
          ).rows.map((row) => row.id)
        ).toEqual([winter.id]);
        expect(valueOf(world.call("safekeeping.view.today", {}))).toMatchObject(
          {
            goingOut: [{ id: winter.id, plannedOut: "2026-12-20" }],
            appointments: 1,
            // Ready today: nobody is called for it before a week has gone by.
            uncollected: 0,
            freeBins: 6,
            bins: 8,
          }
        );

        // The occupancy grid names each bin's shelf.
        const grid = valueOf<{
          cells: { code: string; shelf: string | null }[];
        }>(world.call("safekeeping.occupancy", {}));
        expect(grid.cells.every((cell) => cell.shelf !== null)).toBe(true);

        // A block with a set stays; an empty one leaves; an unknown one is not found.
        const [blockA] = valueOf<{ id: string }[]>(
          world.call("safekeeping.layout")
        );
        expect(
          refusalOf(
            world.call("safekeeping.layout.removeBlock", {
              id: (blockA as { id: string }).id,
            })
          )
        ).toMatchObject({ code: "INVALID", reason: "blockInUse" });
        valueOf(
          world.call("safekeeping.layout.removeBlock", { id: blockB.id })
        );
        expect(valueOf(world.call("safekeeping.layout"))).toHaveLength(1);
        expect(
          refusalOf(
            world.call("safekeeping.layout.removeBlock", { id: blockB.id })
          ).code
        ).toBe("NOT_FOUND");

        // No advice when the thresholds are off.
        for (const key of ["safekeeping.treadMin", "safekeeping.maxAgeYears"])
          setting(world, key, 0);
        expect(
          valueOf<Page<Stored>>(
            world.call("safekeeping.view.list", { object: car.object })
          ).rows.flatMap((row) => row.advice)
        ).toEqual([]);

        // Diş derinliği geçmişi: a tyre hotel's report, each set's tread.
        const rows = reportRows(world, "R41");
        expect(rows).toHaveLength(2);
        expect(rows.map((row) => row.tread)).toEqual(
          expect.arrayContaining([25_000, 70_000])
        );
        expect(rows.find((row) => row.tread === 25_000)).toMatchObject({
          plate: "34 ABC 123",
          season_label: "Kış",
          worn: 0,
        });
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "invites a season's sets once, books them by the day's capacity and closes them on hand-back",
    () => {
      const clock = clockAt("2026-06-10T09:00:00.000Z");
      const world = createTestWorld({ now: clock.now, sector: TYRE_HOTEL });
      try {
        valueOf(
          world.call("safekeeping.layout.addBlock", {
            code: "A",
            shelves: 1,
            bins: 6,
          })
        );
        const ayse = customer(world, "Ayşe Yılmaz", "0532 111 22 33");
        const car = save(world, "vehicle.profile", {
          plate: "34 ABC 123",
          owner: ayse.id,
        });
        const freeBins = [1, 2, 3, 4, 5, 6].map(
          (bin) => `A-01-0${String(bin)}`
        );
        const store = (season: string, size = "205/55 R16") => {
          const set = receive(world, {
            account: ayse.id,
            object: car.object,
            type: "tire_set",
            tire: { size, season },
          });
          valueOf(
            world.call("safekeeping.place", {
              binScan: freeBins.shift(),
              labelScan: set.label,
            })
          );
          return set;
        };
        // In June: a winter set and an all-season one go on the shelf; a summer one too.
        const winter = store("winter");
        store("all_season", "195/65 R15");
        const summer = store("summer", "225/45 R17");
        // A winter set kept without its vehicle: invited all the same, by its owner.
        const loose = receive(world, {
          account: ayse.id,
          type: "tire_set",
          tire: { size: "175/65 R14", season: "winter" },
        });
        // In December: a winter set taken in after the winter began (it came off a car).
        clock.set("2026-12-01T09:00:00.000Z");
        store("winter", "215/60 R16");
        clock.set("2026-12-20T09:00:00.000Z");

        expect(valueOf(world.call("recall.scan"))).toEqual({ added: 2 });
        expect(valueOf(world.call("recall.scan"))).toEqual({ added: 0 });
        expect(
          world
            .call<
              Page<{ source: string; object: string | null; plate: string }>
            >("recall.recall:list", { filters: { reason: ["season"] } })
            .rows.find((each) => each.source === loose.id)
        ).toMatchObject({ object: null, plate: "" });
        const [row] = world
          .call<
            Page<{
              id: string;
              version: number;
              title: string;
              reason: string;
              due_on: string;
              object: string;
            }>
          >("recall.recall:list", { filters: { reason: ["season"] } })
          .rows.filter((each) => each.object !== null);
        expect(row).toMatchObject({
          title: `Kış lastikleri 205/55 R16 (${winter.label})`,
          due_on: "2026-11-15",
          object: car.object,
        });

        // The day's capacity: tomorrow (Monday) at 09:00, then after one booking at 09:30; a
        // full day goes on to the next, a Sunday is passed over.
        expect(valueOf(world.call("recall.season.slot"))).toEqual({
          startsAt: "2026-12-21T09:00",
          endsAt: "2026-12-21T09:30",
        });
        const usta = ustaOf(world);
        const booked = save(world, "planning.appointment", {
          starts_at: "2026-12-21T09:00",
          ends_at: "2026-12-21T09:30",
          resources: [usta.id],
          account: ayse.id,
          object: car.object,
          title: "Sezon değişimi",
        });
        expect(
          valueOf(world.call("recall.season.slot", { from: "2026-12-20" }))
        ).toEqual({
          startsAt: "2026-12-21T09:30",
          endsAt: "2026-12-21T10:00",
        });
        setting(world, "recall.seasonCapacity", 1);
        expect(valueOf(world.call("recall.season.slot", {}))).toMatchObject({
          startsAt: "2026-12-22T09:00",
        });
        // A slot too long for the rest of a day moves on too.
        setting(world, "recall.seasonCapacity", 100);
        setting(world, "recall.seasonSlotMinutes", 240);
        for (let hour = 0; hour < 3; hour += 1)
          save(world, "planning.appointment", {
            starts_at: `2026-12-22T${String(13 + hour)}:00`,
            ends_at: `2026-12-22T${String(13 + hour)}:30`,
            resources: [usta.id],
            account: ayse.id,
            title: "Balans",
          });
        expect(
          valueOf(world.call("recall.season.slot", { from: "2026-12-22" }))
        ).toMatchObject({ startsAt: "2026-12-23T09:00" });

        // The booking plans the set out on the appointment's day; an unknown one is refused.
        expect(
          refusalOf(
            world.call("recall.markBooked", {
              id: row?.id,
              version: row?.version,
              appointment: "0190a7c2-0000-7000-8000-000000000000",
            })
          ).code
        ).toBe("NOT_FOUND");
        valueOf(
          world.call("recall.markBooked", {
            id: row?.id,
            version: row?.version,
            appointment: booked.id,
          })
        );
        expect(
          rowOf(world.call("safekeeping.item:get", winter.id)).planned_out
        ).toBe("2026-12-21");
        // Sezon daveti says when.
        expect(
          rowOf(world.call("recall.recall:get", row?.id)).booked_for
        ).toMatch(/^2026-12-21T\d{2}:\d{2}/);

        // Handed back for its car: its row is done.
        valueOf(
          world.call("safekeeping.release", {
            item: winter.id,
            labelScan: winter.label,
          })
        );
        expect(rowOf(world.call("recall.recall:get", row?.id)).status).toBe(
          "converted"
        );
        // The set handed back says the day it left.
        expect(
          valueOf<{ item: { closedOn: string | null; status: string } }>(
            world.call("safekeeping.view.get", { id: winter.id })
          ).item
        ).toMatchObject({ status: "released", closedOn: "2026-12-20" });

        // In March the summer set is listed for the coming summer; marked booked by hand.
        clock.set("2027-03-10T09:00:00.000Z");
        expect(valueOf(world.call("recall.scan"))).toEqual({ added: 1 });
        const summerRow = world
          .call<Page<{ id: string; version: number; title: string }>>(
            "recall.recall:list",
            { filters: { status: ["listed"] } }
          )
          .rows.find((each) => each.title.includes(summer.label));
        expect(summerRow?.title).toContain("Yaz lastikleri");
        valueOf(
          world.call("recall.markBooked", {
            id: summerRow?.id,
            version: summerRow?.version,
          })
        );

        // A general item says what it is.
        const box = receive(world, {
          account: ayse.id,
          type: "general",
          description: "Jant kapağı",
        });
        expect(box.label).not.toBe("");
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "lists no season and no tread report where the program keeps no tyres",
    () => {
      const world = createTestWorld({
        now: () => Date.parse("2026-12-20T09:00:00.000Z"),
        modules: SERVICE_MODULE_CODES.filter(
          (module) => module !== "safekeeping"
        ),
        sector: { settings: TYRE_HOTEL.settings },
      });
      const general = createTestWorld({
        now: () => Date.parse("2026-12-20T09:00:00.000Z"),
      });
      try {
        expect(valueOf(world.call("recall.scan"))).toEqual({ added: 0 });
        const titles = (of: TestWorld) =>
          valueOf<{ reports: { title: string }[] }[]>(
            of.call("dashboard.report.list", {})
          ).flatMap((group) => group.reports.map((report) => report.title));
        expect(titles(general)).not.toContain("Diş derinliği geçmişi");
      } finally {
        world.close();
        general.close();
      }
    },
    SLOW
  );
});
