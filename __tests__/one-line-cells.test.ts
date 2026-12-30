import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../lib/react");
/** A value written with spaces, read as one: a phone, a day with its hour or its state, an amount. */
const WHOLE =
  /\bwallText\(|\bformat(?:Phone|DateTime|Money)\(|\$\{formatDate\(/;
/** What keeps a column on one line: ui's own number columns, or the engine's class. */
const ONE_LINE = /\bis(?:Money|Numeric): true|hd-service-(?:nowrap|vehicle)/;

/** A column of plates, whatever draws it. */
const PLATES =
  /label: (?:identity\.codeLabel|"Plaka"|"Araç")|\b(?:objectCode|plate)\b/;

/** Columns of running text that name amounts among their words. */
const TEXTS: readonly string[] = [
  "pages/money-columns.tsx description",
  "pages/personnel.tsx orders",
];

/** The columns of tables that draw such a value and may cut it in two in a narrow window. */
const cut = (file: string, source: string): string[] => {
  const found: string[] = [];
  const tree = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );
  const visit = (node: ts.Node): void => {
    if (ts.isObjectLiteralExpression(node)) {
      const names = node.properties.map((each) => each.name?.getText());
      const draws = node.properties.find(
        (each) => each.name?.getText() === "render"
      );
      if (
        names.includes("key") &&
        draws !== undefined &&
        (WHOLE.test(draws.getText()) ||
          (names.includes("label") && PLATES.test(node.getText()))) &&
        !ONE_LINE.test(node.getText())
      )
        found.push(`${file} ${/key: "(\w+)"/.exec(node.getText())?.[1] ?? ""}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return found;
};

describe("a phone, a day and an amount in a table's cell", () => {
  it("stay on one line in every table", () => {
    expect(
      readdirSync(ROOT, { recursive: true, encoding: "utf8" })
        .filter((file) => file.endsWith(".tsx"))
        .flatMap((file) => cut(file, readFileSync(join(ROOT, file), "utf8")))
    ).toEqual(TEXTS);
  });

  it("are found when nothing keeps them so", () => {
    const column = (rest: string): string =>
      `const c = { key: "phone", label: "Telefon", ${rest} render: (row) => formatPhone(row.phone) };`;
    expect(cut("a.tsx", column(""))).toEqual(["a.tsx phone"]);
    expect(cut("a.tsx", column('className: "hd-service-nowrap",'))).toEqual([]);
    expect(cut("a.tsx", column("isMoney: true,"))).toEqual([]);
  });
});
