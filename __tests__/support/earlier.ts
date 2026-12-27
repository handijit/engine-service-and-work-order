import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { brotliDecompressSync } from "node:zlib";

import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";

import { valueOf } from "./world";

/** The day after the last entry of the files below. */
const EARLIER_NOW = Date.parse("2026-12-20T07:00:00.000Z");

/**
 * The published versions whose tables differ, one of each: the files beside this folder were
 * written by those very packages (four months of jobs, prims, invoices, payments, stock and every
 * place a job can stand at), and the `.json` is what the version itself answered of its file.
 */
const EARLIER_VERSIONS = [
  "11.0.0",
  "12.0.0",
  "13.1.0",
  "13.6.0",
  "13.8.1",
  "14.2.0",
  "14.4.0",
  "14.5.2",
  "15.1.1",
  "15.1.4",
  "15.1.5",
  "15.1.6",
] as const;

type Row = Readonly<Record<string, unknown>>;
type Earlier = {
  readonly jobs: Readonly<Record<string, string>>;
  readonly facts: Readonly<Record<string, unknown>>;
  /** How many rows each table had. */
  readonly rows: Readonly<Record<string, number>>;
  /** The slips given, as they were printed. */
  readonly papers: readonly {
    readonly output: string;
    readonly record: string;
    readonly text: string;
  }[];
};

const FILES = join(import.meta.dirname, "..", "fixtures", "earlier");

const earlierOf = (version: string): Earlier =>
  JSON.parse(readFileSync(join(FILES, `${version}.json`), "utf8")) as Earlier;

/** The version's file, written at `path`. */
const writeEarlier = (version: string, path: string): void => {
  writeFileSync(
    path,
    brotliDecompressSync(readFileSync(join(FILES, `${version}.db.br`)))
  );
};

/** What the version's own file answers `sql`, before anything opens it. */
const readEarlier = <T>(version: string, sql: string): T[] =>
  withEarlier(version, (path) => {
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      return db
        .prepare(sql)
        .all()
        .map((row) => ({ ...row }) as T);
    } finally {
      db.close();
    }
  });

/** Works with the version's file in a folder of its own. */
const withEarlier = <T>(version: string, work: (path: string) => T): T => {
  const folder = mkdtempSync(join(tmpdir(), "earlier-version-"));
  try {
    const path = join(folder, "service.db");
    writeEarlier(version, path);
    return work(path);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
};

/** What an update never changes, read of the open file as its own version answered it. */
const factsOf = (world: TestWorld): Record<string, unknown> => {
  const read = (sql: string): Row[] =>
    world.read(sql).map((row) => ({ ...row }));
  const monthOf = (month: string): unknown => {
    const { entries } = valueOf<{ entries: readonly Row[] }>(
      world.call("commission.month", { month })
    );
    return {
      people: entries
        .map((entry) => [
          entry.name,
          entry.baseAmount,
          entry.commissionAmount,
          entry.deductionAmount,
          entry.payableAmount,
        ])
        .filter((entry) => entry.slice(1).some((amount) => amount !== 0))
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    };
  };
  const debtors = valueOf<{ rows: readonly Row[] } | readonly Row[]>(
    world.call("billing.debtors", {})
  );
  return {
    balances: Object.fromEntries(
      read(
        `SELECT a.id, c.name FROM party_account a JOIN party_contact c ON c.id = a.contact_id
          WHERE a.deleted_at IS NULL ORDER BY a.id`
      ).map(({ id, name }) => [
        `${String(name)} ${String(id).slice(-6)}`,
        valueOf<{ balance: number }>(
          world.call("billing.account.state", { account: id })
        ).balance,
      ])
    ),
    till: read(
      `SELECT account_id AS a, currency, SUM(amount) AS n, COUNT(*) AS k FROM treasury_movement
        WHERE deleted_at IS NULL GROUP BY 1, 2 ORDER BY 1`
    ),
    stock: read(
      `SELECT variant_id AS v, warehouse_id AS w, quantity AS q, value FROM stock_summary
        WHERE quantity <> 0 ORDER BY 1, 2`
    ),
    stockMoves: read(
      "SELECT COUNT(*) AS n, SUM(direction * quantity) AS q FROM stock_movement"
    )[0],
    // The period reports: each month's finished jobs.
    revenue: read(
      `SELECT substr(day, 1, 7) AS m, COUNT(*) AS n, SUM(net) AS net, SUM(vat) AS vat,
          SUM(gross) AS gross, SUM(part_net) AS part, SUM(labour_net) AS labour
         FROM service_job_finish WHERE deleted_at IS NULL GROUP BY 1 ORDER BY 1`
    ),
    jobTotals: Object.fromEntries(
      read(
        `SELECT w.code, a.net, a.vat, a.gross FROM workorder_work_order w
           JOIN service_work_order_amount a ON a.work_order_id = w.id
          WHERE w.deleted_at IS NULL ORDER BY 1`
      ).map((row) => [row.code, [row.net, row.vat, row.gross]])
    ),
    primPeriods: read(
      `SELECT label, status, (SELECT SUM(amount) FROM commission_line l
          WHERE l.period_id = p.id AND l.deleted_at IS NULL) AS amount
         FROM commission_period p WHERE deleted_at IS NULL ORDER BY starts_on`
    ),
    primMonths: Object.fromEntries(
      ["2026-08", "2026-09", "2026-10", "2026-11", "2026-12"].map((month) => [
        month,
        monthOf(month),
      ])
    ),
    invoices: read(
      `SELECT type, status, COUNT(*) AS n, SUM(vat_total) AS vat, SUM(payable_amount) AS pay
         FROM commercialdocument_document WHERE deleted_at IS NULL GROUP BY 1, 2 ORDER BY 1, 2`
    ),
    debtors: (Array.isArray(debtors)
      ? (debtors as readonly Row[])
      : (debtors as { rows: readonly Row[] }).rows
    )
      .map((row) => [row.name, row.balance])
      .sort(),
    staff: read(
      `SELECT kind, COUNT(*) AS n, SUM(amount) AS a FROM employee_ledger_entry
        WHERE deleted_at IS NULL GROUP BY 1 ORDER BY 1`
    ),
  };
};

export {
  EARLIER_NOW,
  EARLIER_VERSIONS,
  earlierOf,
  factsOf,
  readEarlier,
  withEarlier,
  writeEarlier,
};
