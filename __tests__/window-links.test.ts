// A link in a window closes the window before it goes to another screen: a tab keeps its screen, and
// a window left open would cover it when the user comes back.
import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

import ts from "typescript";
import { expect, test } from "vitest";

const REACT = join(import.meta.dirname, "../lib/react");
const WINDOWS = new Set([
  "BottomSheet",
  "ConfirmDialog",
  "Drawer",
  "FormDialog",
  "Modal",
  "WriteFormDialog",
]);

type Component = {
  readonly file: ts.SourceFile;
  readonly body: ts.Node;
};

const walk = (node: ts.Node, see: (node: ts.Node) => void): void => {
  see(node);
  ts.forEachChild(node, (child) => {
    walk(child, see);
  });
};
const windowOf = (node: ts.Node): boolean =>
  (ts.isJsxElement(node) &&
    WINDOWS.has(node.openingElement.tagName.getText())) ||
  (ts.isJsxSelfClosingElement(node) && WINDOWS.has(node.tagName.getText()));
/** `navigation.navigate(…)`, or `open("part", …)` of `useOpen`. */
const isExit = (node: ts.Node): node is ts.CallExpression =>
  ts.isCallExpression(node) &&
  (/^navigat\w*(?:\.\w+)?$/u.test(node.expression.getText()) ||
    (/^open\w*$/u.test(node.expression.getText()) &&
      node.arguments[0] !== undefined &&
      ts.isStringLiteral(node.arguments[0])));

const components = new Map<string, Component>();
for (const entry of readdirSync(REACT, { recursive: true, encoding: "utf8" })) {
  if (!entry.endsWith(".tsx")) continue;
  const path = join(REACT, entry);
  const file = ts.createSourceFile(
    path,
    readFileSync(path, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );
  for (const statement of file.statements)
    if (ts.isVariableStatement(statement))
      for (const { name, initializer } of statement.declarationList
        .declarations)
        if (initializer !== undefined)
          components.set(name.getText(), { file, body: initializer });
}

/** Whether the exit closes what it is in: its own function does, or the `useOpen` it came of. */
const closesFirst = (exit: ts.CallExpression, body: ts.Node): boolean => {
  if (ts.isIdentifier(exit.expression) && exit.expression.text !== "navigate")
    return new RegExp(
      String.raw`\b${exit.expression.text} = useOpen\(on\w+\)`,
      "u"
    ).test(body.getText());
  let around: ts.Node = exit;
  while (!ts.isArrowFunction(around)) around = around.parent;
  const before = around.getText().split(exit.getText())[0] ?? "";
  return /\bon(?:Close|Leave)\(\)/u.test(before);
};

/** The exits under a node, those of the engine's own components and columns in it too. */
const exitsOf = (
  node: ts.Node,
  { file, body }: Component,
  seen: Set<string>
): string[] => {
  const found: string[] = [];
  walk(node, (each) => {
    if (isExit(each) && !closesFirst(each, body)) {
      const { line } = file.getLineAndCharacterOfPosition(each.getStart());
      found.push(`${basename(file.fileName)}:${String(line + 1)}`);
    }
    if (!ts.isIdentifier(each) || seen.has(each.text)) return;
    const used = components.get(each.text);
    if (used === undefined || !/^(?:[A-Z][a-z]|use[A-Z])/u.test(each.text))
      return;
    seen.add(each.text);
    found.push(...exitsOf(used.body, used, seen));
  });
  return found;
};

test("a window is closed before a link in it opens another screen", () => {
  const left: string[] = [];
  let windows = 0;
  for (const [name, component] of components)
    walk(component.body, (node) => {
      if (!windowOf(node)) return;
      windows += 1;
      for (const exit of exitsOf(node, component, new Set([name])))
        left.push(`${name}: ${exit}`);
    });
  expect(windows).toBeGreaterThan(60);
  expect([...new Set(left)]).toEqual([]);
});
