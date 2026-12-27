// A large file of a published earlier version (14.5.2, the last with the old tables, unless another
// is named) brought to today's: how long the update takes, and the screens of a business that never
// closed a day. The file is the fixture that version wrote, its jobs with all that hangs on them
// copied over two years. A separate measurement like `perf.mjs`: a miss is printed, not failed.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { brotliDecompressSync } from "node:zlib";

import { createTestWorld } from "../build/testing.mjs";
import {
  closeDay,
  firstDayEnd,
  listTargets,
  measure,
  once,
  reportTargets,
  tillTargets,
} from "./perf-tools.mjs";

const NOW = Date.parse("2026-12-20T07:00:00.000Z");
/** `node scripts/perf-earlier.mjs 11.0.0 150`: another version's file, another number of copies. */
const [VERSION = "14.5.2", copies = "1000"] = process.argv.slice(2);
const COPIES = Number(copies);
const DAY = 86_400_000;
/** The jobs and what hangs on them; the cards, the people and the approved prims stay one. */
const COPIED = [
  "workorder_work_order",
  "workorder_line",
  "workorder_coverage",
  "workorder_total",
  "workflow_transition",
  "commercialdocument_document",
  "commercialdocument_line",
  "commercialdocument_tax",
  "commercialdocument_event",
  "customerapproval_request",
  "customerapproval_request_line",
  "customerapproval_result",
  "customerapproval_result_line",
  "customerapproval_evidence",
  "party_movement",
  "party_allocation",
  "party_open_item",
  "treasury_movement",
  "stock_movement",
  "stock_reservation",
  "service_external_job",
  "service_package_use",
  "service_part_wait",
  "service_stage_work",
];
/** What is one of a kind in a table, told apart by the copy. */
const NAMED = new Set([
  "code",
  "code_key",
  "number",
  "dispatch_no",
  "dispatch_key",
  "event_key",
]);
/** The sums kept beside the rows. */
const SUMS = {
  party_balance: ["debit", "credit", "debit_base", "credit_base"],
  treasury_balance: ["balance", "balance_base"],
};
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const DATE = /^\d{4}-\d{2}-\d{2}/;

const enlarge = (path) => {
  const file = new DatabaseSync(path);
  file.exec("PRAGMA foreign_keys = OFF; PRAGMA journal_mode = WAL; BEGIN");
  // Never closed a day: no payment belongs to one.
  file.exec("UPDATE treasury_movement SET session_id = NULL");
  file.exec("DELETE FROM treasury_session");
  const there = file.prepare("SELECT 1 FROM sqlite_master WHERE name = ?");
  const tables = COPIED.filter((table) => there.get(table)).map((table) => {
    const rows = file.prepare(`SELECT * FROM ${table}`).all();
    const columns = file
      .prepare(`SELECT name FROM pragma_table_info(?)`)
      .all(table)
      .map(({ name }) => name);
    return {
      rows,
      columns,
      insert: file.prepare(
        `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`
      ),
    };
  });
  const moving = new Set(
    tables.flatMap(({ rows }) => rows.map(({ id }) => id).filter(Boolean))
  );
  for (let copy = 1; copy <= COPIES; copy++) {
    const mark = copy.toString(16).padStart(6, "0");
    const back = (copy % 600) * DAY;
    const other = (id) =>
      moving.has(id) ? `${id.slice(0, 24)}${mark}${id.slice(30)}` : id;
    const valueOf = (column, value) => {
      if (typeof value !== "string") return value;
      if (NAMED.has(column)) return `${value}-${copy}`;
      if (DATE.test(value)) {
        const moved = new Date(Date.parse(value) - back).toISOString();
        return value.length === 10 ? moved.slice(0, 10) : moved;
      }
      return value.replace(UUID, other);
    };
    for (const { rows, columns, insert } of tables)
      for (const each of rows)
        insert.run(...columns.map((column) => valueOf(column, each[column])));
  }
  for (const [table, columns] of Object.entries(SUMS))
    file.exec(
      `UPDATE ${table} SET ${columns.map((column) => `${column} = ${column} * ${COPIES + 1}`).join(", ")}`
    );
  const count = (table) =>
    file.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
  const said = COPIED.slice(0, 2)
    .concat("treasury_movement", "party_movement")
    .map((table) => `${count(table)} ${table}`)
    .join(", ");
  file.exec("COMMIT; PRAGMA wal_checkpoint(TRUNCATE)");
  file.close();
  return said;
};

const folder = mkdtempSync(join(tmpdir(), "perf-earlier-"));
try {
  const path = join(folder, "service.db");
  writeFileSync(
    path,
    brotliDecompressSync(
      readFileSync(
        join(
          import.meta.dirname,
          `../__tests__/fixtures/earlier/${VERSION}.db.br`
        )
      )
    )
  );
  console.log(`\nA file of ${VERSION}: ${enlarge(path)}`);
  let world;
  once("the update to today's tables, its backup read back", () => {
    world = createTestWorld({ now: () => NOW, file: path });
  });
  const asked = { today: "2026-12-20", day: "2026-11-11", name: "Ayşe" };
  try {
    firstDayEnd(world);
    measure("After the update, never closed a day", tillTargets(world, asked));
    measure("The document lists", listTargets(world, asked));
    measure("Every report, a flat list", reportTargets(world, asked));
    closeDay(world, "day end: the first close");
  } finally {
    world.close();
  }
} finally {
  rmSync(folder, { recursive: true, force: true });
}
