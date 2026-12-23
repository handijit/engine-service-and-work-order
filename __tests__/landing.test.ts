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
