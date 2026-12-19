import { readdirSync } from "node:fs";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { createEngineDataHost } from "@handijitcom/engine-kit/sqlite";
import type { EngineModule } from "@handijitcom/engine-kit/sqlite";
import { SERVICE_MIGRATION_CHAIN } from "@handijitcom/engine-service-and-work-order/sqlite";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { backupOf } from "../support/backup";
import { SLOW, valueOf } from "../support/world";

/** The packages that joined the chain in 11.1.0 (engine document section 3.3). */
const JOINED = [
  "billingschedule",
  "casefile",
  "opportunity",
  "contract",
  "sla",
  "fieldvisit",
] as const;

/** Oto servis's module set (its sector file): no request, contract, sales, field or warranty. */
const OTO_SERVIS_MODULES = [
  "core",
  "party",
  "attachments",
  "messaging",
  "catalog",
  "staff",
  "asset",
  "forms",
  "workorder",
  "billing",
  "planning",
  "outputs",
  "dashboard",
  "transfer",
  "sample",
  "shell",
  "vehicle",
  "intake",
  "parts",
  "approval",
  "recall",
  "commission",
  "personnel",
] as const;

const joined = (module: EngineModule): boolean =>
  (JOINED as readonly string[]).includes(module.name);

/** The chain as engine 11.0 migrated a file: without the six packages. */
const CHAIN_11_0 = SERVICE_MIGRATION_CHAIN.filter((module) => !joined(module));

/** The data host's version of a chain: data's own step, then one per module step. */
const versionOf = (chain: readonly EngineModule[]): number =>
  chain.reduce((count, module) => count + module.steps.length, 1);

const DATABASE = "service.db";

/** A file's tables and indexes as SQLite keeps them, its schema version apart. */
const schemaOf = (path: string): string[] => {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return (
      db
        .prepare(
          "SELECT type || ' ' || name || ' ' || coalesce(sql, '') AS item FROM sqlite_schema WHERE name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY type, name"
        )
        .all() as { item: string }[]
    ).map((row) => row.item);
  } finally {
    db.close();
  }
};

/** Every table's row count. */
const countsOf = (world: TestWorld): Record<string, number> =>
  Object.fromEntries(
    world
      .read<{
        name: string;
      }>(
        "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name"
      )
      .map(({ name }) => [
        name,
        (
          world.read<{ n: number }>(
            `SELECT count(*) AS n FROM "${name}"`
          )[0] as {
            n: number;
          }
        ).n,
      ])
  );

/**
 * What a restore must bring over: every table's rows. The program that opens the file installs
 * its own modules' printout templates, its calls' priority rules and its documents' number series
 * (the quotes' `TKL`; journaled), so those tables and the journal may only grow.
 */
const expectWhole = (
  restored: Record<string, number>,
  source: Record<string, number>
): void => {
  const installs = [
    "doctemplate_template",
    "doctemplate_revision",
    "data_journal",
    "sla_priority_rule",
    "commercialdocument_series",
  ];
  expect(Object.keys(restored).sort()).toEqual(Object.keys(source).sort());
  for (const [name, count] of Object.entries(source)) {
    if (installs.includes(name))
      expect(restored[name], name).toBeGreaterThanOrEqual(count);
    else expect(restored[name], name).toBe(count);
  }
};

/** An empty file as engine 11.0's data host made it, in a folder of its own. */
const fileOf11_0 = (): { readonly path: string; readonly done: () => void } => {
  const directory = mkdtempSync(join(tmpdir(), "engine-service-11-0-"));
  const host = createEngineDataHost({
    engine: { name: "service", prefix: "service_" },
    modules: CHAIN_11_0,
    records: [],
    operations: () => ({}),
    databaseFile: DATABASE,
  });
  const init = host.answer(1, {
    type: "init",
    dataDirectory: join(directory, "data"),
    backupDirectory: join(directory, "backups"),
  });
  expect(init.ok).toBe(true);
  host.close();
  return {
    path: join(directory, "data", DATABASE),
    done: () => rmSync(directory, { recursive: true, force: true }),
  };
};

/**
 * Takes an open world's file back to what engine 11.0 left: the six packages' tables and their
 * version tables gone, the schema version that of 11.0's chain.
 */
const rewindTo11_0 = (world: TestWorld): void => {
  const db = new DatabaseSync(join(world.directory, "data", DATABASE));
  try {
    db.exec("PRAGMA foreign_keys = OFF");
    // A module's tables include its version table (`<name>_schema`).
    for (const module of SERVICE_MIGRATION_CHAIN.filter(joined))
      for (const table of module.tables)
        db.exec(`DROP TABLE IF EXISTS "${table.name}"`);
    db.exec(`PRAGMA user_version = ${String(versionOf(CHAIN_11_0))}`);
  } finally {
    db.close();
  }
};

// S12-çapraz (engine document section 9): a backup of one module set opens with another, and an
// oto servis file as engine 11.0 left it migrates forward with the chain the six packages joined:
// the data host copies the file first, the six add only their own empty tables, every row stays.
describe("S12-çapraz: one module set's file in another, an 11.0 file on the new chain", () => {
  it(
    "migrates an oto servis file of 11.0 forward by adding the six packages' tables",
    () => {
      const world = createTestWorld({ modules: OTO_SERVIS_MODULES });
      const fresh = fileOf11_0();
      try {
        expect(
          valueOf<{ rows: number }>(world.call("sample.load")).rows
        ).toBeGreaterThan(0);
        rewindTo11_0(world);
        // The rewound file is exactly what 11.0's chain makes: nothing else of the schema moved.
        expect(schemaOf(join(world.directory, "data", DATABASE))).toEqual(
          schemaOf(fresh.path)
        );
        const before = countsOf(world);

        world.restart();

        // The data host copied the file before it migrated it (ORTAK section 8).
        const from = versionOf(CHAIN_11_0);
        const to = versionOf(SERVICE_MIGRATION_CHAIN);
        expect(to).toBeGreaterThan(from);
        expect(
          readdirSync(join(world.directory, "backups")).filter((name) =>
            name.startsWith(`surum-${String(from)}-${String(to)}-oncesi-`)
          )
        ).toHaveLength(1);
        expect(
          world.read<{ user_version: number }>("PRAGMA user_version")[0]
        ).toEqual({ user_version: to });

        // Only the six packages' tables are new, all empty; every other table kept its rows.
        const after = countsOf(world);
        const added = Object.keys(after).filter((name) => !(name in before));
        expect(added.sort()).toEqual(
          SERVICE_MIGRATION_CHAIN.filter(joined)
            .flatMap((module) => module.tables.map((table) => table.name))
            .sort()
        );
        for (const name of added.filter((table) => !table.endsWith("_schema")))
          expect(after[name], name).toBe(0);
        for (const [name, count] of Object.entries(before))
          expect(after[name], name).toBe(count);
        expect(
          valueOf<{ journal: { ok: boolean } }>(
            world.call("transfer.integrity")
          ).journal.ok
        ).toBe(true);
      } finally {
        fresh.done();
        world.close();
      }
    },
    SLOW
  );

  it(
    "restores one module set's backup whole in another, both ways",
    async () => {
      const oto = createTestWorld({ modules: OTO_SERVIS_MODULES });
      const host = createTestWorld();
      const otherHost = createTestWorld();
      const otherOto = createTestWorld({ modules: OTO_SERVIS_MODULES });
      const journalOk = (world: TestWorld): boolean =>
        valueOf<{ journal: { ok: boolean } }>(world.call("transfer.integrity"))
          .journal.ok;
      try {
        valueOf(oto.call("sample.load"));
        const fromOto = await backupOf(oto).create("manual");
        await backupOf(otherHost).restore(fromOto.path);
        expectWhole(countsOf(otherHost), countsOf(oto));
        expect(journalOk(otherHost)).toBe(true);

        // The host's file (every module) in oto servis's set: the tables of the modules it lacks
        // keep their rows.
        valueOf(host.call("sample.load"));
        const fromHost = await backupOf(host).create("manual");
        await backupOf(otherOto).restore(fromHost.path);
        expectWhole(countsOf(otherOto), countsOf(host));
        expect(journalOk(otherOto)).toBe(true);
      } finally {
        oto.close();
        host.close();
        otherHost.close();
        otherOto.close();
      }
    },
    SLOW
  );
});
