import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../lib/react");
/** A dialog's word that its record is written: the user may have left the page meanwhile. */
const FINISHED = /\bon(Saved|Done|Made|Created|Converted)=\{/;

/** The lines that open a page after a wait with `navigation`, which pulls back a user who has left. */
const pullsBack = (source: string): string[] => {
  const lines = source.split("\n");
  return lines.flatMap((line, index) => {
    if (!/\bnavigation\.(navigate|replace)\(/.test(line)) return [];
    const depth = /^\s*/.exec(line)?.[0].length ?? 0;
    // The function around the line: the nearest less indented line that opens one.
    let start = index;
    while (start >= 0) {
      const each = lines[start] ?? "";
      const indent = /^\s*/.exec(each)?.[0].length ?? 0;
      if ((start === index || indent < depth) && /=>/.test(each)) {
        const body = lines.slice(start, index).join("\n");
        if (FINISHED.test(each) || /\bawait\b/.test(body))
          return [`${String(index + 1)}: ${line.trim()}`];
        if (/^\s*(const|on[A-Z])/.test(each)) return [];
      }
      start -= 1;
    }
    return [];
  });
};

it("a finished save opens its page only for a user still there (`useLanding`)", () => {
  const found = readdirSync(ROOT, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".tsx"))
    .flatMap((file) =>
      pullsBack(readFileSync(join(ROOT, file), "utf8")).map(
        (line) => `${file}:${line}`
      )
    );
  expect(found).toEqual([]);
});

it("the search above finds one", () => {
  expect(
    pullsBack(`  const remove = async () => {
    await call("remove");
    navigation.navigate(list);
  };`)
  ).toHaveLength(1);
  expect(
    pullsBack(`    onSaved={(id) => {
      navigation.navigate({ id });
    }}`)
  ).toHaveLength(1);
  expect(
    pullsBack(`  const open = () => {
    navigation.navigate(list);
  };`)
  ).toEqual([]);
});

/** What a press runs: a button's, a menu's, a row's, a link's or a statement's own handler. */
const PRESSED =
  /\bon(?:Click|Select|RowActivate|Open|Print|Export)(?:=\{|:\s)/g;
/** A handler declared on its own, for a button further down. */
const DECLARED = /const \w+ = \([^)]*\): void =>\s(?=\s*(?:\{\s*)?void )/g;

/** The code from `start` to where its value ends. */
const valueAt = (source: string, start: number): string => {
  let depth = 0;
  for (let at = start; at < source.length; at += 1) {
    const sign = source[at] as string;
    if ("([{".includes(sign)) depth += 1;
    else if (")]}".includes(sign)) depth -= 1;
    if (depth < 0 || (depth === 0 && ",;".includes(sign)))
      return source.slice(start, at);
  }
  return source.slice(start);
};

/**
 * The presses that drop the promise of their work: what was pressed says it is at work, and takes
 * no second press, only of a promise it is given. A notice's action goes with the notice, and an
 * icon button has no such state.
 */
const dropped = (source: string): string[] =>
  [...source.matchAll(PRESSED), ...source.matchAll(DECLARED)].flatMap(
    ({ 0: name, index }) => {
      const value = valueAt(source, index + name.length);
      const before = source.slice(0, index);
      if (
        !/\bvoid \w/.test(value) ||
        /toast\.\w+\([^;]*$/.test(before) ||
        /<IconButton\b(?:(?!<\/|Button\b)[^])*$/.test(before)
      )
        return [];
      return [`${name}${value}`.replace(/\s+/g, " ")];
    }
  );

it("what works by the press alone is given its promise", () => {
  const found = readdirSync(ROOT, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".tsx"))
    .flatMap((file) =>
      dropped(readFileSync(join(ROOT, file), "utf8")).map(
        (line) => `${file}: ${line}`
      )
    );
  expect(found).toEqual([]);
});

it.each([
  "<Button onClick={() => void save()}>",
  "{ label: 'Ver', onClick: () => void give() }",
  "<DataTable onRowActivate={(row) => { onClose(); void print(row); }} />",
  "{ onOpen: isPaid ? () => void print(id) : undefined }",
  "<StatementTable onExport={(chosen) =>\n void excel(chosen)} />",
  "const give = (): void =>\n  void save();",
])("finds the promise dropped in %s", (source) => {
  expect(dropped(source)).toHaveLength(1);
});
