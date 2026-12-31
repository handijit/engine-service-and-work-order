import { DatabaseSync } from "node:sqlite";

import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { expect, it } from "vitest";

import {
  EARLIER_NOW,
  EARLIER_VERSIONS,
  countsOf,
  earlierOf,
  factsOf,
  jobsBefore,
  jobsNow,
  toldAsOwed,
  unevenAccounts,
  unevenJobs,
  withEarlier,
} from "../support/earlier";
import { SLOW } from "../support/world";

type Row = Readonly<Record<string, unknown>>;

const REASONS = ["maintenance", "deferred", "renewal", "season"];
const STATUSES = ["listed", "invited", "booked", "converted", "dismissed"];
const rowsOf = (rows: readonly unknown[]): Row[] =>
  rows.map((row) => ({ ...(row as Row) }));

/** One reminder of every reason at every status, as the file's own version kept them. */
const writeReminders = (file: string): Row[] => {
  const db = new DatabaseSync(file);
  try {
    const one = (sql: string) => (db.prepare(sql).get() as { id: string }).id;
    const account = one("SELECT id FROM party_account ORDER BY id LIMIT 1");
    const object = one("SELECT id FROM asset_object ORDER BY id LIMIT 1");
    const job = one("SELECT id FROM workorder_work_order ORDER BY id LIMIT 1");
    const insert = db.prepare(
      `INSERT INTO service_recall (id, version, created_at, updated_at, deleted_at, source_type,
         source_id, account_id, object_id, reason_code, due_on, status, invited_at, work_order_id)
       VALUES (?, 3, '2026-11-01T08:00:00.000Z', '2026-11-02T08:00:00.000Z', ?, 'manual', ?, ?, ?,
         ?, ?, ?, ?, ?)`
    );
    // Each version takes the reasons it knew.
    const { sql } = db
      .prepare("SELECT sql FROM sqlite_schema WHERE name = 'service_recall'")
      .get() as { sql: string };
    let count = 0;
    for (const reason of REASONS.filter((each) => sql.includes(`'${each}'`)))
      for (const status of STATUSES) {
        count += 1;
        const id = `c0000000-0000-7000-8000-0000000000${String(count + 10)}`;
        insert.run(
          id,
          // One that was removed stays removed.
          count === 7 ? "2026-11-03T08:00:00.000Z" : null,
          id,
          account,
          count % 2 === 0 ? null : object,
          reason,
          `2027-02-${String(count).padStart(2, "0")}`,
          status,
          status === "listed" ? null : "2026-11-02T08:00:00.000Z",
          status === "converted" ? job : null
        );
      }
    return rowsOf(db.prepare("SELECT * FROM service_recall ORDER BY id").all());
  } finally {
    db.close();
  }
};

// An update rebuilds the table of the reminders: 1.x, 2.0.0 and 2.1.0 wrote it.
it.each([...EARLIER_VERSIONS, "16.0.4"])(
  "keeps every reminder of a file of %s, and takes a vehicle paper's",
  (version) => {
    withEarlier(version, (file) => {
      const before = writeReminders(file);
      expect(before.length).toBeGreaterThanOrEqual(15);
      const world = createTestWorld({ now: () => EARLIER_NOW, file });
      const kept = (): Row[] => {
        const now = new Map(
          rowsOf(world.read("SELECT * FROM service_recall")).map((row) => [
            row.id,
            row,
          ])
        );
        return before.map((row) =>
          Object.fromEntries(
            Object.keys(row).map((column) => [
              column,
              now.get(row.id)?.[column],
            ])
          )
        );
      };
      try {
        expect(kept()).toEqual(before);
        world.restart();
        expect(kept()).toEqual(before);
        expect(world.read("PRAGMA foreign_key_check")).toEqual([]);
      } finally {
        world.close();
      }
    });
  },
  SLOW
);

it.each([
  ["2.1.0", "16.0.4"],
  ["2.2.0", "17.0.2"],
])(
  "carries a file of %s with every balance, till, stock, month, prim and invoice as it was",
  (_program, version) => {
    const { facts, rows } = earlierOf(version);
    const world = withEarlier(version, (file) =>
      createTestWorld({ now: () => EARLIER_NOW, file })
    );
    try {
      const now = factsOf(world);
      expect(now).toEqual(toldAsOwed(facts, now));
      expect(countsOf(world, Object.keys(rows))).toEqual(rows);
      expect(jobsNow(world)).toEqual(jobsBefore(version));
      expect(unevenJobs(world)).toEqual([]);
      expect(unevenAccounts(world)).toEqual([]);
      world.restart();
      expect(factsOf(world)).toEqual(now);
    } finally {
      world.close();
    }
  },
  SLOW
);
