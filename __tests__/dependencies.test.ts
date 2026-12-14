// The engine's `@handijitcom/*` dependency ranges against what it was verified with. A range's
// floor is the version the engine's own tests ran on (the lock), so a program that installs the
// engine gets at least the packages whose fixes the engine counts on: a fix the engine needs is
// taken by raising the floor and the lock together, never by the lock alone (audit N32: the
// changelog required report ^1.1.1, the range said ^1.1.0 and a program kept 1.1.0). Every
// "Requires …" / "Needs …" sentence of the changelog is a floor the range must still meet.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "..");
const SCOPE = "@handijitcom/";

type Manifest = {
  readonly peerDependencies?: Readonly<Record<string, string>>;
  readonly devDependencies?: Readonly<Record<string, string>>;
};
type Lock = {
  readonly packages: Readonly<Record<string, { readonly version?: string }>>;
};

const manifest = JSON.parse(
  readFileSync(resolve(ROOT, "package.json"), "utf8")
) as Manifest;
const lock = JSON.parse(
  readFileSync(resolve(ROOT, "package-lock.json"), "utf8")
) as Lock;
const changelog = readFileSync(resolve(ROOT, "CHANGELOG.md"), "utf8");

const peers = Object.entries(manifest.peerDependencies ?? {}).filter(([name]) =>
  name.startsWith(SCOPE)
);
const devs = Object.entries(manifest.devDependencies ?? {}).filter(([name]) =>
  name.startsWith(SCOPE)
);

/** `[major, minor, patch]` of `1.2.3`. */
const parts = (version: string): readonly number[] =>
  version.split(".").map(Number);

/** Whether `a` is at least `b`. */
const atLeast = (a: string, b: string): boolean => {
  const [x, y] = [parts(a), parts(b)];
  for (let index = 0; index < 3; index += 1) {
    const difference = (x[index] ?? 0) - (y[index] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  return true;
};

/** The floor of a caret range (`^1.2.3` → `1.2.3`); null for any other form. */
const floorOf = (range: string): string | null =>
  /^\^(\d+\.\d+\.\d+)$/.exec(range)?.[1] ?? null;

/**
 * The floors the changelog states: every `name ^x.y.z` (with or without the scope) in a sentence
 * that starts with "Requires" or "Needs" (up to a full stop that ends it, not one inside a
 * version), by package, the highest kept.
 */
const statedFloors = (text: string): ReadonlyMap<string, string> => {
  const floors = new Map<string, string>();
  for (const sentence of text.match(
    /\b(?:Requires|Needs)\b(?:[^.]|\.(?=\S))*\./g
  ) ?? []) {
    for (const [, name, version] of sentence.matchAll(
      /`?(?:@handijitcom\/)?([a-z][a-z-]*)`?\s+\^(\d+\.\d+\.\d+)/g
    )) {
      const key = `${SCOPE}${name as string}`;
      const known = floors.get(key);
      if (known === undefined || atLeast(version as string, known))
        floors.set(key, version as string);
    }
  }
  return floors;
};

describe("the @handijitcom dependency ranges", () => {
  it("are caret ranges, the same for the peer and the development install", () => {
    for (const [name, range] of peers) {
      expect({
        name,
        range: floorOf(range) === null ? range : "^x.y.z",
      }).toEqual({ name, range: "^x.y.z" });
      expect({ name, dev: manifest.devDependencies?.[name] }).toEqual({
        name,
        dev: range,
      });
    }
  });

  it("start at the version the engine's tests ran on (the lock)", () => {
    for (const [name, range] of devs) {
      const locked = lock.packages[`node_modules/${name}`]?.version;
      expect({ name, floor: floorOf(range) }).toEqual({ name, floor: locked });
    }
  });

  it("meet every floor the changelog requires", () => {
    const floors = statedFloors(changelog);
    expect(floors.size).toBeGreaterThan(0);
    for (const [name, stated] of floors) {
      const range = manifest.peerDependencies?.[name];
      // A package the engine no longer depends on states nothing any more.
      if (range === undefined) continue;
      const floor = floorOf(range) as string;
      expect({ name, floor, meets: atLeast(floor, stated) }).toEqual({
        name,
        floor,
        meets: true,
      });
    }
  });

  it("read the changelog's sentences and compare versions as numbers", () => {
    expect(
      Object.fromEntries(
        statedFloors(
          "Requires data ^2.3.0, `@handijitcom/report` ^1.1.1. Needs report ^1.1.10 and ui ^3.9.0."
        )
      )
    ).toEqual({
      "@handijitcom/data": "2.3.0",
      "@handijitcom/report": "1.1.10",
      "@handijitcom/ui": "3.9.0",
    });
    expect(atLeast("1.10.0", "1.9.9")).toBe(true);
    expect(atLeast("1.1.0", "1.1.1")).toBe(false);
    expect(floorOf(">=1.0.0")).toBeNull();
  });
});
