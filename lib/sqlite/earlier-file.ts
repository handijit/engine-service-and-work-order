import {
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

/** What a file that stands beside the open one is named with, after its name and before its moment. */
const MARK = ".eski-surum-";
/** Names the file that is to be opened while the two change places: a change cut short ends there. */
const CHOSEN = ".secilen-dosya";
/** What stands beside a database file: its last writes and their index. */
const COMPANIONS = ["-wal", "-shm"];

/** What a file has, as the user is asked with. */
type FileFacts = {
  readonly customers: number;
  readonly jobs: number;
  /** The moment of the last record a person wrote; null while there is none. */
  readonly lastAt: string | null;
  /** Whether a person wrote anything in it, or it cannot be told that nobody did. */
  readonly isUsed: boolean;
  /** The moment the file was made; null for one without an entry. */
  readonly madeAt: string | null;
};

/** The file beside the open one and what each has. */
type EarlierFile = {
  /** Its name in the data folder, which `core.earlierFile.open` takes. */
  readonly file: string;
  readonly earlier: FileFacts;
  readonly current: FileFacts;
};

/** The tables a new file is given its first rows in, before anyone writes. */
const STARTING_TABLES = [
  "asset_type",
  "asset_type_revision",
  "commercialdocument_series",
  "data_company",
  "doctemplate_revision",
  "doctemplate_template",
  "sla_priority_rule",
  "stock_warehouse",
  "treasury_account",
];

/** The moment the file was made: its first entry, but the sample's, whose past is written back. */
const MADE_SQL = `SELECT MIN(f.at) FROM data_journal f WHERE NOT EXISTS (
  SELECT 1 FROM data_sample m WHERE m.table_name = f.table_name AND m.row_id = f.row_id)`;

/**
 * The entries of the journal a person's work wrote: all but the first rows of a new file, written
 * as it was made, and the sample with what its loading made.
 */
const PERSONS_SQL = `
  FROM data_journal j
  LEFT JOIN data_sample s ON s.table_name = j.table_name AND s.row_id = j.row_id
  WHERE j.at > COALESCE((SELECT MAX(created_at) FROM data_sample), '')
    AND NOT (s.row_id IS NULL AND j.table_name IN (${STARTING_TABLES.map((name) => `'${name}'`).join(", ")})
      AND julianday(j.at) - julianday((${MADE_SQL})) < 1.0 / 1440)
    OR s.row_id IS NULL AND j.table_name NOT IN (${STARTING_TABLES.map((name) => `'${name}'`).join(", ")})
      AND NOT (j.table_name = 'party_contact' AND j.op = 'event')`;

/** Reads a file for a moment; null when it does not read. */
const readFile = <T>(path: string, work: (db: DatabaseSync) => T): T | null => {
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(path);
    return work(db);
  } catch {
    return null;
  } finally {
    db?.close();
  }
};

/** What a file has; null for one that does not read as the engine's. */
const factsOf = (path: string): FileFacts | null =>
  readFile(path, (db) => {
    const number = (sql: string): number =>
      (db.prepare(sql).get() as { n: number }).n;
    const notSample = (table: string): string =>
      `NOT EXISTS (SELECT 1 FROM data_sample s WHERE s.table_name = '${table}' AND s.row_id = t.id)`;
    const { lastAt } = db
      .prepare(`SELECT MAX(j.at) AS lastAt ${PERSONS_SQL}`)
      .get() as { lastAt: string | null };
    const { madeAt } = db.prepare(`SELECT (${MADE_SQL}) AS madeAt`).get() as {
      madeAt: string | null;
    };
    return {
      customers: number(
        `SELECT COUNT(*) AS n FROM party_account t
          WHERE t.deleted_at IS NULL AND t.kind IS NOT NULL AND ${notSample("party_account")}`
      ),
      jobs: number(
        `SELECT COUNT(*) AS n FROM workorder_work_order t
          WHERE t.deleted_at IS NULL AND ${notSample("workorder_work_order")}`
      ),
      lastAt,
      isUsed: lastAt !== null,
      madeAt,
    };
  });

/** The files standing beside the open one, the last one first: their names. */
const asideOf = (directory: string, name: string): string[] =>
  existsSync(directory)
    ? readdirSync(directory)
        .filter(
          (file) =>
            file.startsWith(`${name}${MARK}`) &&
            !COMPANIONS.some((part) => file.endsWith(part))
        )
        .sort()
        .reverse()
    : [];

/** The last file beside the open one that a person wrote in; null while there is none. */
const earlierFile = (directory: string, name: string): EarlierFile | null => {
  for (const file of asideOf(directory, name)) {
    const earlier = factsOf(join(directory, file));
    if (earlier?.isUsed !== true) continue;
    const current = factsOf(join(directory, name));
    return current === null ? null : { file, earlier, current };
  }
  return null;
};

/** Moves a file with what stands beside it. */
const move = (from: string, to: string): void => {
  for (const part of COMPANIONS)
    if (existsSync(`${from}${part}`))
      renameSync(`${from}${part}`, `${to}${part}`);
  renameSync(from, to);
};

/** The moment's name beside the file, one nothing has yet: no file is written over. */
const freeName = (path: string, now: number): string => {
  const stamp = new Date(now).toISOString().slice(0, 19).replace(/[-:]/g, "");
  const first = `${path}${MARK}${stamp.replace("T", "-")}`;
  let name = first;
  for (
    let n = 2;
    ["", ...COMPANIONS].some((part) => existsSync(`${name}${part}`));
    n += 1
  )
    name = `${first}-${String(n)}`;
  return name;
};

/** Ends the change of places that was written down; the name the replaced file has now. */
const settleChosen = (
  directory: string,
  name: string,
  now: number
): string | null => {
  const path = join(directory, name);
  const note = `${path}${CHOSEN}`;
  if (!existsSync(note)) return null;
  let replaced: string | null = null;
  const file = readFileSync(note, "utf8");
  if (asideOf(directory, name).includes(file)) {
    if (existsSync(path)) {
      // Its last writes go into the file itself: the one file is whole on its own.
      readFile(path, (db) => {
        db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      });
      replaced = freeName(path, now);
      move(path, replaced);
    }
    move(join(directory, file), path);
  }
  rmSync(note, { force: true });
  return replaced === null ? null : basename(replaced);
};

/**
 * Puts a file beside the open one in its place and the open one beside it; neither is written to
 * nor deleted. The file is closed. The choice is written down first: one cut short is ended by
 * `settleFiles` at the next start. Answers the name the file that was open has now.
 */
const openEarlier = (
  directory: string,
  name: string,
  file: string,
  now: number
): string | null => {
  writeFileSync(join(directory, `${name}${CHOSEN}`), file);
  return settleChosen(directory, name, now);
};

/** How long after a file was set aside the new one was made at the latest. */
const SAME_START_MS = 10 * 60_000;

/** Whether the open file was made as the other was set aside, not after all records were erased. */
const wasMadeWith = (file: string, madeAt: string | null): boolean => {
  const [, day, time] = /\.eski-surum-(\d{8})-(\d{6})/.exec(file) ?? [];
  if (day === undefined || time === undefined || madeAt === null) return false;
  const aside = Date.parse(
    `${day.replace(/(\d{4})(\d\d)(\d\d)/, "$1-$2-$3")}T${time.replace(/(\d\d)(\d\d)(\d\d)/, "$1:$2:$3")}Z`
  );
  return Math.abs(Date.parse(madeAt) - aside) < SAME_START_MS;
};

/**
 * Before the file is opened: a change of places cut short is ended, and a file nobody has written
 * in yet (new, or with the sample alone) gives its place to the one beside it that has records. In
 * doubt nothing moves and the user is asked (`earlierFile`).
 */
const settleFiles = (directory: string, name: string, now: number): void => {
  settleChosen(directory, name, now);
  const path = join(directory, name);
  if (existsSync(path)) {
    const found = earlierFile(directory, name);
    if (
      found !== null &&
      !found.current.isUsed &&
      wasMadeWith(found.file, found.current.madeAt)
    )
      openEarlier(directory, name, found.file, now);
    return;
  }
  const [last] = asideOf(directory, name);
  if (last !== undefined) openEarlier(directory, name, last, now);
};

export type { EarlierFile, FileFacts };
export { earlierFile, openEarlier, readFile, settleFiles };
