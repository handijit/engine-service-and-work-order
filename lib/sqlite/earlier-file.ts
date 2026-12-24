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

/** What stands beside a database file: its last writes and their index. */
const COMPANIONS = ["-wal", "-shm"];

/** The earlier files set aside in the data folder, the last one first: their full paths. */
const earlierFiles = (directory: string, name: string): string[] =>
  readdirSync(directory)
    .filter(
      (file) =>
        file.startsWith(`${name}${MARK}`) &&
        !COMPANIONS.some((part) => file.endsWith(part))
    )
    .sort()
    .reverse()
    .map((file) => join(directory, file));

const moveCompanions = (path: string, aside: string): void => {
  for (const part of COMPANIONS)
    if (existsSync(`${path}${part}`) && !existsSync(`${aside}${part}`))
      renameSync(`${path}${part}`, `${aside}${part}`);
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

/**
 * Moves a database of an earlier layout aside before the file is opened (nothing of it is read or
 * deleted): the program starts with a clean file and says where the earlier one is. The file goes
 * first, what stands beside it after: a move cut short is completed at the next start.
 */
const setEarlierFileAside = (
  directory: string,
  name: string,
  now: number
): void => {
  const path = join(directory, name);
  if (!existsSync(path)) {
    const last = existsSync(directory)
      ? earlierFiles(directory, name)[0]
      : undefined;
    if (last !== undefined) moveCompanions(path, last);
    return;
  }
  if (!isEarlier(path)) return;
  const aside = freeName(path, now);
  renameSync(path, aside);
  moveCompanions(path, aside);
};

export { earlierFiles, setEarlierFileAside };
