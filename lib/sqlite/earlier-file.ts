import { existsSync, readdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

/** What a file set aside is named with, after its own name and before its moment. */
const MARK = ".eski-surum-";

/** A table every file of the engine has, and one only this layout's has. */
const ANY_LAYOUT = "service_setting";
const THIS_LAYOUT = "service_work_order_vat";

/** Whether the file is an earlier layout's; one that does not read is left to the host. */
const isEarlier = (path: string): boolean => {
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(path);
    const found = db
      .prepare(
        "SELECT name FROM sqlite_schema WHERE type = 'table' AND name IN (?, ?)"
      )
      .all(ANY_LAYOUT, THIS_LAYOUT);
    const earlier = found.length === 1 && found[0]?.name === ANY_LAYOUT;
    // Its last writes go into the file itself: the one file is whole on its own.
    if (earlier) db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    return earlier;
  } catch {
    return false;
  } finally {
    db?.close();
  }
};

/**
 * Moves a database of an earlier layout aside before the file is opened (nothing of it is read or
 * deleted): the program starts with a clean file and says where the earlier one is.
 */
const setEarlierFileAside = (
  directory: string,
  name: string,
  now: number
): void => {
  const path = join(directory, name);
  if (!existsSync(path) || !isEarlier(path)) return;
  const stamp = new Date(now).toISOString().slice(0, 19).replace(/[-:]/g, "");
  const aside = `${path}${MARK}${stamp.replace("T", "-")}`;
  for (const part of ["", "-wal", "-shm"])
    if (existsSync(`${path}${part}`))
      renameSync(`${path}${part}`, `${aside}${part}`);
};

/** The earlier files set aside in the data folder, the last one first: their full paths. */
const earlierFiles = (directory: string, name: string): string[] =>
  readdirSync(directory)
    .filter(
      (file) => file.startsWith(`${name}${MARK}`) && !/-(wal|shm)$/.test(file)
    )
    .sort()
    .reverse()
    .map((file) => join(directory, file));

export { earlierFiles, setEarlierFileAside };
