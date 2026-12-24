import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  earlierFiles,
  setEarlierFileAside,
} from "../../lib/sqlite/earlier-file";

const NAME = "data.sqlite";
const NOW = Date.parse("2026-12-24T09:05:07.000Z");
const ASIDE = `${NAME}.eski-surum-20261224-090507`;

let folder = "";
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "earlier-file-"));
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

const at = (name: string): string => join(folder, name);
const move = (): void => {
  setEarlierFileAside(folder, NAME, NOW);
};
/** An earlier version's file with one row that says whose it is. */
const earlierFile = (word: string): void => {
  const db = new DatabaseSync(at(NAME));
  db.exec("CREATE TABLE service_setting (word TEXT)");
  db.prepare("INSERT INTO service_setting VALUES (?)").run(word);
  db.close();
};
const wordOf = (name: string): unknown => {
  const db = new DatabaseSync(at(name));
  const row = db.prepare("SELECT word FROM service_setting").get();
  db.close();
  return row?.word;
};

describe("the move of an earlier version's file", () => {
  it("deletes nothing and writes over nothing: a name taken gets a number", () => {
    earlierFile("first");
    move();
    expect(readdirSync(folder)).toEqual([ASIDE]);
    earlierFile("second");
    move();
    earlierFile("third");
    move();
    expect(earlierFiles(folder, NAME)).toEqual([
      at(`${ASIDE}-3`),
      at(`${ASIDE}-2`),
      at(ASIDE),
    ]);
    expect(
      [ASIDE, `${ASIDE}-2`, `${ASIDE}-3`].map((name) => wordOf(name))
    ).toEqual(["first", "second", "third"]);
  });

  it("takes what stands beside the file with it", () => {
    earlierFile("first");
    // Another connection holds the file, so its companions stay beside it.
    const setup = new DatabaseSync(at(NAME));
    setup.exec("PRAGMA journal_mode = WAL");
    setup.exec("UPDATE service_setting SET word = 'late'");
    expect(existsSync(at(`${NAME}-wal`))).toBe(true);
    move();
    expect(readdirSync(folder).sort()).toEqual([
      ASIDE,
      `${ASIDE}-shm`,
      `${ASIDE}-wal`,
    ]);
    setup.close();
    expect(wordOf(ASIDE)).toBe("late");
  });

  it("cut short, is completed at the next start", () => {
    earlierFile("first");
    renameSync(at(NAME), at(ASIDE));
    writeFileSync(at(`${NAME}-wal`), "last writes");
    writeFileSync(at(`${NAME}-shm`), "index");
    move();
    expect(readdirSync(folder).sort()).toEqual([
      ASIDE,
      `${ASIDE}-shm`,
      `${ASIDE}-wal`,
    ]);
    expect(readFileSync(at(`${ASIDE}-wal`), "utf8")).toBe("last writes");
    // Started again, nothing is left to move.
    move();
    expect(readdirSync(folder)).toHaveLength(3);
  });

  it("leaves a clean folder, a missing one and another program's file as they are", () => {
    move();
    setEarlierFileAside(at("none"), NAME, NOW);
    writeFileSync(at(`${NAME}-wal`), "no file of ours");
    move();
    expect(readdirSync(folder)).toEqual([`${NAME}-wal`]);
    rmSync(at(`${NAME}-wal`));
    writeFileSync(at(NAME), "not a database");
    move();
    expect(readdirSync(folder)).toEqual([NAME]);
    expect(readFileSync(at(NAME), "utf8")).toBe("not a database");
  });
});
