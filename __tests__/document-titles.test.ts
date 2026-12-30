import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const MODULES = join(import.meta.dirname, "../lib/sqlite/modules");

/** The packages' own print data, which carries the document's name. */
const NAMED_BY_PACKAGE =
  /(?:receipt|commercialDocument|session|report|pickList|intake|release)PrintData\(|statementDocumentData\(/;
/** Data made elsewhere in this package: where its name is. */
const ELSEWHERE: Readonly<Record<string, string>> = {
  "account-statement": "debt.ts",
  "supplier-statement": "debt.ts",
  "work-order": "modules/workorder.ts",
};
/** A label has no letterhead. */
const BARE = ["label"];

// Every paper says what it is at the letterhead's right (`document.title`); without it the place
// stays empty and nothing else fails.
describe("the documents' names", () => {
  const providers = readdirSync(MODULES)
    .filter((file) => file.endsWith(".ts"))
    .flatMap((file) =>
      readFileSync(join(MODULES, file), "utf8")
        .split("world.registry.outputs.set(")
        .slice(1)
        .map((source) => ({
          code: (/"([^"]+)"/.exec(source) as RegExpExecArray)[1] as string,
          source,
        }))
    )
    .filter(({ code }) => !BARE.includes(code));

  it("finds the providers", () => {
    expect(providers.length).toBeGreaterThan(20);
  });

  it.each(providers)("$code has a title", ({ code, source }) => {
    const elsewhere = ELSEWHERE[code];
    const text =
      elsewhere === undefined
        ? source
        : readFileSync(join(MODULES, "..", elsewhere), "utf8");
    expect(
      NAMED_BY_PACKAGE.test(text) || /document: \{\s*title:/.test(text)
    ).toBe(true);
  });
});
