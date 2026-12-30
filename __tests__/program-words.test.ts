import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

import { SLOW } from "./support/world";

/**
 * The person who does the work is an usta in one program and a teknisyen in another: a sentence
 * takes the word from the program's terms, never writes it down. The default terms, the sample's
 * own names and the reports' search words are the places that name it on purpose.
 */
const NAMED_ON_PURPOSE = [
  "lib/shared/terms.ts",
  "lib/sqlite/modules/sample-script.ts",
];
const WORD =
  /(?<!\p{L})usta(?:s[ıi]\p{L}*|n[ıi]n|y[ıa]|dan|ya|lar\p{L}*)?(?!\p{L})/iu;

const texts = (file: string): string[] => {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && node.name.getText() === "keywords")
      return;
    if (
      ts.isStringLiteralLike(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddleOrTemplateTail(node) ||
      ts.isJsxText(node)
    )
      found.push(node.text);
    ts.forEachChild(node, visit);
  };
  visit(
    ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
      file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
    )
  );
  return found;
};

it(
  "takes the word for the person who does the work from the program's terms",
  () => {
    const fixed = readdirSync("lib", { recursive: true, encoding: "utf8" })
      .map((name) => join("lib", name))
      .filter(
        (file) => /\.tsx?$/.test(file) && !NAMED_ON_PURPOSE.includes(file)
      )
      .flatMap((file) =>
        texts(file)
          .filter((text) => WORD.test(text))
          .map((text) => `${file}: ${text.trim()}`)
      );
    expect(fixed).toEqual([]);
  },
  SLOW
);
