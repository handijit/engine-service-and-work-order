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

/**
 * What the version told, its jobs' totals as they are now where only the VAT's rounding was the
 * version's own (over the whole job, never by the line as the debt): a kuruş at most.
 */
const toldAsOwed = <Facts extends Row>(told: Facts, now: Row): Facts => {
  const totals = now.jobTotals as Record<string, readonly number[]>;
  return {
    ...told,
    jobTotals: Object.fromEntries(
      Object.entries(told.jobTotals as typeof totals).map(([code, was]) => {
        const is = totals[code] ?? [];
        const isRounding =
          is[0] === was[0] &&
          Math.abs((is[1] as number) - (was[1] as number)) <= 1 &&
          (is[2] as number) - (was[2] as number) ===
            (is[1] as number) - (was[1] as number);
        return [code, isRounding ? is : was];
      })
    ),
  };
};

/** How many records each of the tables has now. */
const countsOf = (
  world: TestWorld,
  tables: readonly string[]
): Record<string, number> =>
  Object.fromEntries(
    tables.map((table) => [
      table,
      (
        world.read<{ n: number }>(`SELECT COUNT(*) AS n FROM "${table}"`) as [
          { n: number },
        ]
      )[0].n,
    ])
  );

/** A job as its lists tell it: what it comes to, what is left of it and where it stands. */
type EarlierJob = {
  id: string;
  code: string;
  status: string;
  total: number;
  open: number;
};
const JOBS_SQL = `SELECT w.id AS id, w.code AS code, w.status AS status,
    COALESCE(SUM(m.amount), 0) AS total, COALESCE(SUM(o.open_amount), 0) AS open
  FROM workorder_work_order w
  LEFT JOIN party_movement m ON m.source_type = 'workorder.work_order' AND m.source_id = w.id
    AND m.side = 'debit' AND m.reversal_of IS NULL AND m.reversed_by IS NULL
  LEFT JOIN party_open_item o ON o.movement_id = m.id
 WHERE w.deleted_at IS NULL GROUP BY w.id ORDER BY w.code`;
/** Today's two stages of the ones 1.x had before the work was over. */
const STAGES: Readonly<Record<string, string>> = {
  planned: "open",
  open: "in_progress",
  awaiting_approval: "in_progress",
  en_route: "in_progress",
};

/** Each job of the version's own file, its stage by today's names. */
const jobsBefore = (version: string): EarlierJob[] => {
  const hasStages = Number(version.split(".")[0]) < 15;
  return readEarlier<EarlierJob>(version, JOBS_SQL).map((job) => ({
    ...job,
    status: hasStages ? (STAGES[job.status] ?? job.status) : job.status,
  }));
};
/** The same of an open file. */
const jobsNow = (world: TestWorld): EarlierJob[] =>
  world.read<EarlierJob>(JOBS_SQL).map((job) => ({ ...job }));

type Told = {
  total: number;
  received: number;
  remaining: number;
  toReturn: number;
};
/** The jobs whose Toplam, Alınan and Kalan do not agree on their page: none. */
const unevenJobs = (world: TestWorld): object[] =>
  jobsNow(world).flatMap(({ id, code, status }) => {
    const told = valueOf<Told>(
      world.call("workorder.money", { workOrder: id })
    );
    return status === "cancelled" ||
      told.total === told.remaining + told.received - told.toReturn
      ? []
      : [{ code, ...told }];
  });

/** The accounts whose open debts and credits do not add up to their balance: none. */
const unevenAccounts = (world: TestWorld): Row[] =>
  world.read(
    `SELECT b.account_id FROM party_balance b WHERE b.debit - b.credit <> (
       SELECT coalesce(sum(CASE side WHEN 'debit' THEN open_amount ELSE -open_amount END), 0)
         FROM party_open_item o WHERE o.account_id = b.account_id AND o.currency = b.currency)`
  );

export {
  countsOf,
  jobsBefore,
  jobsNow,
  unevenAccounts,
  unevenJobs,
  toldAsOwed,
  EARLIER_NOW,
  EARLIER_VERSIONS,
  earlierOf,
  factsOf,
  readEarlier,
  withEarlier,
  writeEarlier,
};
