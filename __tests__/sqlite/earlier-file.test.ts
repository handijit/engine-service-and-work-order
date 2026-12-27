import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { defineEngineModule } from "@handijitcom/engine-kit/sqlite";
import { createServiceDataHost } from "@handijitcom/engine-service-and-work-order/sqlite";
import { HOST_MODULES } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { withCheckedBackup } from "../../lib/sqlite/checked-backup";
import { EARLIER_NOW, writeEarlier } from "../support/earlier";
import { SLOW } from "../support/world";

/** The moment a clean file was opened beside the earlier one, as its name says. */
const ASIDE_AT = Date.parse("2026-12-20T06:00:00.000Z");
const ASIDE = "service.db.eski-surum-20261220-060000";

let folder = "";
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "earlier-file-"));
  mkdirSync(join(folder, "data"));
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});
const at = (name: string): string => join(folder, "data", name);

/** The program's data process over the folder, as it is started. */
const start = (now: number = EARLIER_NOW) => {
  const host = createServiceDataHost({ modules: HOST_MODULES, now: () => now });
  const opened = host.answer(1, {
    type: "init",
    dataDirectory: join(folder, "data"),
    backupDirectory: join(folder, "backups"),
  });
  const call = <T>(channel: string, input?: unknown): T => {
    const reply = host.answer(2, { type: "op", channel, input, actorId: null });
    if (!reply.ok) throw new Error(reply.error.message);
    const { result } = reply as { result: { ok?: boolean; value?: unknown } };
    return (result?.ok === true ? result.value : result) as T;
  };
  return { host, opened, call, close: () => host.close() };
};
const read = <T>(name: string, sql: string): T => {
  const db = new DatabaseSync(at(name));
  try {
    return db.prepare(sql).get() as T;
  } finally {
    db.close();
  }
};
const jobsIn = (name: string): number =>
  read<{ n: number }>(name, "SELECT COUNT(*) AS n FROM workorder_work_order").n;
const versionIn = (name: string): number =>
  read<{ user_version: number }>(name, "PRAGMA user_version").user_version;
const asides = (): string[] =>
  readdirSync(join(folder, "data")).filter(
    (name) => name.includes(".eski-surum-") && !/-(wal|shm)$/.test(name)
  );
const addCustomer = (name: string): void => {
  const program = start(ASIDE_AT);
  expect(program.opened.ok).toBe(true);
  program.call("party.account:save", { name, kind: "individual" });
  program.close();
};

describe("the update of an earlier version's file", () => {
  it(
    "keeps a whole copy of the file as it was",
    () => {
      writeEarlier("14.5.2", at("service.db"));
      const jobs = jobsIn("service.db");
      const version = versionIn("service.db");
      const program = start();
      expect(program.opened.ok).toBe(true);
      program.close();
      expect(versionIn("service.db")).toBeGreaterThan(version);
      const [copy] = readdirSync(join(folder, "backups")).filter((name) =>
        name.startsWith(`surum-${String(version)}-`)
      );
      copyFileSync(join(folder, "backups", copy as string), at("copy.db"));
      expect(versionIn("copy.db")).toBe(version);
      expect(jobsIn("copy.db")).toBe(jobs);
      expect(asides()).toEqual([]);
    },
    SLOW
  );

  it(
    "that fails leaves the file as it was, says so, and is done once the cause is gone",
    () => {
      writeEarlier("14.5.2", at("service.db"));
      const version = versionIn("service.db");
      const jobs = jobsIn("service.db");
      // What the last step needs is missing: every step before it has run by then.
      const rename = (from: string, to: string): void => {
        const db = new DatabaseSync(at("service.db"));
        db.exec(
          `ALTER TABLE communication_trigger RENAME COLUMN ${from} TO ${to}`
        );
        db.close();
      };
      rename("stage", "stage_gone");
      const failed = start();
      failed.close();
      expect(failed.opened).toMatchObject({
        ok: false,
        error: { code: "BLOCKED", details: { reason: "migrationFailed" } },
      });
      expect(versionIn("service.db")).toBe(version);
      expect(jobsIn("service.db")).toBe(jobs);
      expect(
        read("service.db", "SELECT COUNT(*) AS n FROM customerapproval_request")
      ).toEqual({ n: 2 });

      rename("stage_gone", "stage");
      const done = start();
      expect(done.opened.ok).toBe(true);
      done.close();
      expect(jobsIn("service.db")).toBe(jobs);
    },
    SLOW
  );

  it(
    "never touches a damaged file",
    () => {
      writeEarlier("14.5.2", at("service.db"));
      truncateSync(at("service.db"), 1_000_000);
      const before = readFileSync(at("service.db"));
      const program = start();
      program.close();
      // The program opens to say so and to bring a backup back.
      expect(program.opened).toMatchObject({ result: { health: "corrupt" } });
      expect(readFileSync(at("service.db")).equals(before)).toBe(true);
    },
    SLOW
  );

  it("does not start without a copy that reads back whole", () => {
    const database = at("service.db");
    const backups = join(folder, "backups");
    mkdirSync(backups);
    const create = (path: string, rows: number): void => {
      const db = new DatabaseSync(path);
      for (const table of [
        "data_journal",
        "party_account",
        "party_movement",
        "treasury_movement",
        "stock_movement",
        "workorder_work_order",
        "workorder_line",
      ])
        db.exec(`CREATE TABLE ${table} (id INTEGER)`);
      for (let n = 0; n < rows; n += 1)
        db.exec("INSERT INTO workorder_line VALUES (1)");
      db.exec("PRAGMA user_version = 7");
      db.close();
    };
    create(database, 3);
    const run = (): void => {
      const module = withCheckedBackup(
        defineEngineModule({
          name: "service",
          layer: "engine",
          steps: ["CREATE TABLE moved (id INTEGER)"],
        } as never),
        () => ({ database, backups }),
        "Yedek bütün değil."
      );
      const db = new DatabaseSync(database);
      try {
        (module.steps[0] as (of: unknown) => void)(db);
      } finally {
        db.close();
      }
    };
    const copy = join(backups, "surum-7-8-oncesi-1.db");
    // No copy, one that is no database, one that lacks a record.
    expect(run).toThrow("Yedek bütün değil.");
    writeFileSync(copy, "not a database");
    expect(run).toThrow("Yedek bütün değil.");
    rmSync(copy);
    create(copy, 2);
    expect(run).toThrow("Yedek bütün değil.");
    expect(
      read(
        "service.db",
        "SELECT COUNT(*) AS n FROM sqlite_schema WHERE name = 'moved'"
      )
    ).toEqual({ n: 0 });
    rmSync(copy);
    create(copy, 3);
    run();
    expect(read("service.db", "SELECT COUNT(*) AS n FROM moved")).toEqual({
      n: 0,
    });
  });
});

describe("a file that was set aside beside a clean one", () => {
  it(
    "comes back by itself while nobody has written in the clean one",
    () => {
      start(ASIDE_AT).close();
      writeEarlier("14.5.2", at(ASIDE));
      const jobs = jobsIn(ASIDE);
      const program = start();
      expect(program.opened.ok).toBe(true);
      expect(program.call("core.earlierFile")).toBeNull();
      program.close();
      expect(jobsIn("service.db")).toBe(jobs);
      // The clean file is kept too.
      expect(asides()).toHaveLength(1);
      expect(jobsIn(asides()[0] as string)).toBe(0);
    },
    SLOW
  );

  it(
    "comes back when there is no other file",
    () => {
      writeEarlier("14.5.2", at(ASIDE));
      const jobs = jobsIn(ASIDE);
      start().close();
      expect(jobsIn("service.db")).toBe(jobs);
      expect(asides()).toEqual([]);
    },
    SLOW
  );

  it(
    "comes back over the sample, and not after all records were erased",
    () => {
      const sampled = start(ASIDE_AT);
      sampled.call("sample.load", {});
      sampled.close();
      writeEarlier("14.5.2", at(ASIDE));
      const jobs = jobsIn(ASIDE);
      start().close();
      expect(jobsIn("service.db")).toBe(jobs);

      // A file made long after the other was set aside is one the user began anew.
      rmSync(folder, { recursive: true, force: true });
      mkdirSync(join(folder, "data"), { recursive: true });
      start(ASIDE_AT + 86_400_000).close();
      writeEarlier("14.5.2", at(ASIDE));
      const program = start(ASIDE_AT + 90_000_000);
      program.close();
      expect(jobsIn("service.db")).toBe(0);
    },
    SLOW
  );

  it(
    "is asked about once somebody wrote, with what each has; the choice goes both ways",
    () => {
      addCustomer("Yeni Müşteri");
      writeEarlier("14.5.2", at(ASIDE));
      const jobs = jobsIn(ASIDE);
      const program = start();
      const asked = program.call<{
        file: string;
        earlier: { customers: number; jobs: number; lastAt: string };
        current: { customers: number; jobs: number; lastAt: string };
      }>("core.earlierFile");
      expect(asked).toMatchObject({
        file: ASIDE,
        earlier: { customers: 4 },
        current: { customers: 1, jobs: 0 },
      });
      expect(asked.earlier.jobs).toBeGreaterThan(20);
      expect(asked.earlier.lastAt.slice(0, 10)).toBe("2026-12-17");
      expect(asked.current.lastAt.slice(0, 10)).toBe("2026-12-20");
      // Nothing moved without an answer; a file that is not there is refused.
      expect(jobsIn("service.db")).toBe(0);
      expect(() =>
        program.call("core.earlierFile.open", { file: "başka" })
      ).toThrow();

      program.call("core.earlierFile.open", { file: asked.file });
      expect(jobsIn("service.db")).toBe(jobs);
      const back = program.call<{
        file: string;
        earlier: { customers: number };
      }>("core.earlierFile");
      expect(back.earlier.customers).toBe(1);
      program.call("core.earlierFile.open", { file: back.file });
      expect(jobsIn("service.db")).toBe(0);
      expect(asides()).toHaveLength(1);
      program.close();
    },
    SLOW
  );

  it(
    "that does not open goes back beside the one in use",
    () => {
      addCustomer("Yeni Müşteri");
      writeEarlier("14.5.2", at(ASIDE));
      const db = new DatabaseSync(at(ASIDE));
      db.exec(
        "ALTER TABLE communication_trigger RENAME COLUMN stage TO stage_gone"
      );
      db.close();
      const program = start();
      const { file } = program.call<{ file: string }>("core.earlierFile");
      expect(() => program.call("core.earlierFile.open", { file })).toThrow();
      expect(jobsIn("service.db")).toBe(0);
      expect(
        program.call<{ current: { customers: number } }>("core.earlierFile")
          .current.customers
      ).toBe(1);
      expect(asides()).toHaveLength(1);
      program.close();
    },
    SLOW
  );

  it(
    "whose change of places was cut short is put in place at the next start",
    () => {
      addCustomer("Yeni Müşteri");
      writeEarlier("14.5.2", at(ASIDE));
      const jobs = jobsIn(ASIDE);
      writeFileSync(at("service.db.secilen-dosya"), ASIDE);
      start().close();
      expect(jobsIn("service.db")).toBe(jobs);
      expect(existsSync(at("service.db.secilen-dosya"))).toBe(false);
      expect(asides()).toHaveLength(1);
    },
    SLOW
  );
});
