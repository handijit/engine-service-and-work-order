import { readdirSync, readFileSync } from "node:fs";

import ts from "typescript";
import { expect, test } from "vitest";

const PAGES = new URL("../lib/react/", import.meta.url);

/** The attributes of a tag, a spread one by its text. */
const attributesOf = (
  tag: ts.JsxOpeningLikeElement,
  source: ts.SourceFile
): string[] =>
  tag.attributes.properties.map((each) =>
    ts.isJsxSpreadAttribute(each)
      ? each.expression.getText(source)
      : each.name.getText(source)
  );

// A save that is refused moves to the first field marked wrong. One whose control does not carry
// the mark may stand below what is seen: "Teslim et" is pressed and nothing seems to happen.
test("every control under a field that can be wrong carries the field's mark", () => {
  const files = readdirSync(PAGES, { recursive: true })
    .map(String)
    .filter((name) => name.endsWith(".tsx"));
  let checked = 0;
  const unmarked = files.flatMap((name) => {
    const source = ts.createSourceFile(
      name,
      readFileSync(new URL(name, PAGES), "utf8"),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX
    );
    const found: string[] = [];
    const visit = (node: ts.Node): void => {
      if (
        ts.isJsxElement(node) &&
        node.openingElement.tagName.getText(source) === "Field" &&
        attributesOf(node.openingElement, source).some((each) =>
          /\berror\b/u.test(each)
        )
      ) {
        checked += 1;
        const body = node.children
          .map((child) => child.getText(source))
          .join("");
        if (!/\{\.\.\.\w+\}|aria-invalid/u.test(body)) {
          const { line } = source.getLineAndCharacterOfPosition(
            node.getStart(source)
          );
          found.push(`${name}:${String(line + 1)}`);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    return found;
  });
  expect(checked).toBeGreaterThan(40);
  expect(unmarked).toEqual([]);
});
