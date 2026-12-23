// The one stylesheet (`lib/styles.css`) against the UI closure it must cover. The closure is
// derived, never listed: from the engine's React entry and the frame a program mounts it in, every
// `@handijitcom/*` import is followed through the dependency's published build (its `exports`),
// and an entry whose files import React renders. A rendering entry needs the stylesheet its
// package exports under the entry's own name (`calendar` → `calendar.css`), else the package's
// `styles.css`; a rendering package also needs its stylesheets that belong to no entry (ui's
// tokens, fonts and page baseline). A dependency that adds a stylesheet fails here until
// `lib/styles.css` imports it.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "..");
const SELF = "@handijitcom/engine-service-and-work-order";

/**
 * Where the walk starts: the engine's React entry, and the frame every program mounts the shell
 * in (the updater's gate and banner), so the program's one stylesheet covers it.
 */
const ROOTS = [`${SELF}/react`, "@handijitcom/electron/update-ui"];

/** Stylesheets that are parts of another one a program already gets (ui's README, "A subset"). */
const PARTS: Readonly<Record<string, readonly string[]>> = {
  "@handijitcom/ui": ["./base.css", "./components/*/style.css"],
};

const SPECIFIER =
  /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\(\s*)["']([^"']+)["']/g;

const json = (file: string) =>
  JSON.parse(readFileSync(file, "utf8")) as {
    exports?: Record<string, unknown>;
  };

/** A package's folder and its subpath: `@handijitcom/ui/calendar` → ui, `./calendar`. */
const split = (specifier: string) => {
  const [scope, name, ...rest] = specifier.split("/");
  return {
    name: `${scope}/${name}`,
    subpath: rest.length === 0 ? "." : `./${rest.join("/")}`,
  };
};

/** The ES module an export condition points at. */
const target = (value: unknown): string | undefined => {
  if (typeof value === "string") return value;
  if (value === null || typeof value !== "object") return undefined;
  const conditions = value as Record<string, unknown>;
  return target(conditions.import ?? conditions.default);
};

/** The file an entry starts at: the engine's own source, a dependency's published build. */
const entryFile = (specifier: string): string => {
  const { name, subpath } = split(specifier);
  if (name === SELF)
    return join(
      ROOT,
      "lib",
      subpath === "." ? "index.ts" : `${subpath.slice(2)}.ts`
    );
  const folder = join(ROOT, "node_modules", name);
  const file = target(json(join(folder, "package.json")).exports?.[subpath]);
  if (file === undefined) throw new Error(`${specifier} is not exported`);
  return join(folder, file);
};

const SOURCE_EXTENSIONS = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"];

/** A relative import's file (the engine's sources omit the extension). */
const relative = (from: string, specifier: string): string => {
  const base = resolve(dirname(from), specifier);
  const found = SOURCE_EXTENSIONS.map((extension) => base + extension).find(
    (file) => existsSync(file) && statSync(file).isFile()
  );
  if (found === undefined) throw new Error(`${specifier} from ${from}`);
  return found;
};

/** An entry's own files (relative imports) and the package imports they make. */
const entryGraph = (specifier: string) => {
  const files = new Set<string>();
  const imports = new Set<string>();
  const queue = [entryFile(specifier)];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (files.has(file)) continue;
    files.add(file);
    for (const [, found] of readFileSync(file, "utf8").matchAll(SPECIFIER)) {
      const imported = found as string;
      if (imported.startsWith(".")) queue.push(relative(file, imported));
      else imports.add(imported);
    }
  }
  return imports;
};

/** Every reached `@handijitcom/*` entry and whether its files import React. */
const reachedEntries = (): Map<string, boolean> => {
  const rendering = new Map<string, boolean>();
  const queue = [...ROOTS];
  for (let entry = queue.pop(); entry !== undefined; entry = queue.pop()) {
    if (rendering.has(entry)) continue;
    const imports = entryGraph(entry);
    rendering.set(
      entry,
      [...imports].some((name) => name === "react" || name.startsWith("react/"))
    );
    for (const name of imports)
      if (name.startsWith("@handijitcom/")) queue.push(name);
  }
  return rendering;
};

/** A package's exported subpaths. */
const exportsOf = (name: string): string[] =>
  Object.keys(
    json(join(ROOT, "node_modules", name, "package.json")).exports ?? {}
  );

/** Whether a stylesheet belongs to an entry of its package (`calendar.css` ↔ `./calendar`). */
const isEntrySheet = (name: string, sheet: string): boolean =>
  exportsOf(name).includes(sheet.replace(/\.css$/, ""));

/** The stylesheets the closure needs, as `@import` specifiers. */
const expectedStylesheets = (): Set<string> => {
  const needed = new Set<string>();
  for (const [entry, renders] of reachedEntries()) {
    const { name, subpath } = split(entry);
    if (!renders || name === SELF) continue;
    const sheets = exportsOf(name).filter(
      (key) => key.endsWith(".css") && !(PARTS[name] ?? []).includes(key)
    );
    // A package that renders without a stylesheet (program-identity's logo) needs none.
    const own = [`${subpath}.css`, "./styles.css"].find((sheet) =>
      sheets.includes(sheet)
    );
    if (own !== undefined) needed.add(`${name}/${own.slice(2)}`);
    // The package's stylesheets of no entry (tokens, fonts, the page baseline).
    for (const sheet of sheets)
      if (sheet !== "./styles.css" && !isEntrySheet(name, sheet))
        needed.add(`${name}/${sheet.slice(2)}`);
  }
  return needed;
};

const imported = [
  ...readFileSync(join(ROOT, "lib/styles.css"), "utf8").matchAll(
    /@import\s+"([^"]+)";/g
  ),
].map(([, specifier]) => specifier as string);

describe("the engine's one stylesheet", () => {
  it("imports exactly the stylesheets of its UI closure", () => {
    expect([...imported].sort()).toEqual([...expectedStylesheets()].sort());
    expect(new Set(imported).size).toBe(imported.length);
  });

  it("keeps the cascade order: ui's tokens, fonts, baseline and components first", () => {
    expect(imported.slice(0, 4)).toEqual([
      "@handijitcom/ui/tokens.css",
      "@handijitcom/ui/fonts.css",
      "@handijitcom/ui/document.css",
      "@handijitcom/ui/styles.css",
    ]);
    // A sub-entry's stylesheet comes after its package's `styles.css` (ui's README).
    for (const [index, sheet] of imported.entries()) {
      const { name, subpath } = split(sheet);
      if (isEntrySheet(name, subpath))
        expect(imported.indexOf(`${name}/styles.css`)).toBeLessThan(index);
    }
  });

  it("starts each field of a fields row at the row's top", () => {
    const sheet = readFileSync(join(ROOT, "lib/styles.css"), "utf8");
    const rule = /\.hd-service-fields\s*\{([^}]*)\}/.exec(sheet)?.[1] ?? "";
    // A field with a hint or an error grows downwards; its neighbours stay in line.
    expect(rule).toMatch(/align-items:\s*start;/);
  });

  it("keeps a record's states out of the row actions, which lean right", () => {
    const pages = join(ROOT, "lib/react/pages");
    const wrong = readdirSync(pages).filter((file) =>
      /hd-service-actions[^>]*>\s*(?:\{[^}]*\}\s*)?<StatusBadge/.test(
        readFileSync(join(pages, file), "utf8")
      )
    );
    expect(wrong).toEqual([]);
  });
});
