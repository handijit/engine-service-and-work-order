import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { SqlConnection } from "@handijitcom/data/sqlite";
import { defineEngineModule } from "@handijitcom/engine-kit/sqlite";
import type { EngineModule } from "@handijitcom/engine-kit/sqlite";
import { serviceError } from "@handijitcom/engine-service-and-work-order";

/** The open file and the folder of its copies, once the host is told. */
type Folders = { readonly database: string; readonly backups: string };

/** What a copy must have as many of as the file: the records everything else hangs on. */
const COUNTED = [
  "data_journal",
  "party_account",
  "party_movement",
  "treasury_movement",
  "stock_movement",
  "workorder_work_order",
  "workorder_line",
];

const numberOf = (db: SqlConnection, sql: string): number =>
  Object.values(db.prepare(sql).get() as Record<string, number>)[0] as number;

const isSame = (one: string, other: string): boolean =>
  existsSync(one) &&
  existsSync(other) &&
  realpathSync(one) === realpathSync(other);

/** The copy the host took of the file at `version` before its tables change: the last one. */
const copyBefore = (backups: string, version: number): string | undefined =>
  existsSync(backups)
    ? readdirSync(backups)
        .filter(
          (name) =>
            name.startsWith(`surum-${String(version)}-`) && name.endsWith(".db")
        )
        .map((name) => join(backups, name))
        .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0]
    : undefined;

/** Whether a copy opens, is sound on every page and has every record the file has. */
const isWhole = (path: string, db: SqlConnection, version: number): boolean => {
  let copy: DatabaseSync | null = null;
  try {
    copy = new DatabaseSync(path, { readOnly: true });
    const opened = copy;
    return (
      Object.values(
        opened.prepare("PRAGMA integrity_check").get() as object
      )[0] === "ok" &&
      numberOf(opened, "PRAGMA user_version") === version &&
      COUNTED.every((table) => {
        const count = `SELECT COUNT(*) AS n FROM ${table}`;
        return numberOf(opened, count) === numberOf(db, count);
      })
    );
  } catch {
    return false;
  } finally {
    copy?.close();
  }
};

/**
 * The chain's modules, whose steps change a file in use only after the copy the host took before
 * them is read back whole: before the first step of any of them, since a package's own step writes
 * records too. The steps run in one transaction, so a copy that is not whole leaves the file as it
 * was. A new file and a backup's own copy are not the file in use.
 */
const withCheckedBackup = (
  chain: readonly EngineModule[],
  folders: () => Folders,
  refusal: string
): EngineModule[] => {
  const check = (db: SqlConnection): void => {
    const version = numberOf(db, "PRAGMA user_version");
    const { database, backups } = folders();
    const { file } = db
      .prepare("SELECT file FROM pragma_database_list WHERE name = 'main'")
      .get() as { file: string };
    if (version === 0 || !isSame(file, database)) return;
    const copy = copyBefore(backups, version);
    if (copy === undefined || !isWhole(copy, db, version))
      throw serviceError("BLOCKED", refusal, {
        details: { reason: "backupNotWhole" },
      });
  };
  let checked: SqlConnection | null = null;
  return chain.map((module) =>
    defineEngineModule({
      ...module,
      steps: module.steps.map((step) => (db: SqlConnection): void => {
        // Once for all the steps of one opening.
        if (checked !== db) check(db);
        checked = db;
        if (typeof step === "string") db.exec(step);
        else step(db);
      }),
    })
  );
};

export { withCheckedBackup };
