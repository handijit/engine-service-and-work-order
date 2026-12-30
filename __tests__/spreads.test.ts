// A prop handed on by a spread that the component does not take: the compiler lets it through, and
// what was meant to be drawn never is.
import { join } from "node:path";

import ts from "typescript";
import { expect, test } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const LIB = `${ROOT}/lib/`;

const partsOf = (type: ts.Type): readonly ts.Type[] =>
  type.isUnion() ? type.types : [type];

test("a component takes everything a spread hands on to it", () => {
  const { config } = ts.readConfigFile(join(ROOT, "tsconfig.json"), (path) =>
    ts.sys.readFile(path)
  ) as { config: unknown };
  const { fileNames, options } = ts.parseJsonConfigFileContent(
    config,
    ts.sys,
    ROOT
  );
  const program = ts.createProgram(fileNames, options);
  const checker = program.getTypeChecker();
  const lost: string[] = [];
  let spreads = 0;
  const look = (file: ts.SourceFile, node: ts.Node): void => {
    if (ts.isJsxSpreadAttribute(node)) {
      const element = node.parent.parent;
      const [props] =
        checker.getResolvedSignature(element)?.getParameters() ?? [];
      if (props !== undefined) {
        spreads += 1;
        const taken = new Set(
          partsOf(checker.getTypeOfSymbolAtLocation(props, element)).flatMap(
            (type) => checker.getPropertiesOfType(type).map(({ name }) => name)
          )
        );
        const { line } = file.getLineAndCharacterOfPosition(node.getStart());
        for (const type of partsOf(checker.getTypeAtLocation(node.expression)))
          for (const { name } of checker.getPropertiesOfType(type))
            if (!taken.has(name) && name !== "key" && !name.startsWith("data-"))
              lost.push(
                `${file.fileName.slice(LIB.length)}:${String(line + 1)} ${element.tagName.getText()} ${name}`
              );
      }
    }
    ts.forEachChild(node, (child) => look(file, child));
  };
  for (const file of program.getSourceFiles())
    if (file.fileName.startsWith(LIB)) look(file, file);
  expect(spreads).toBeGreaterThan(300);
  expect(lost).toEqual([]);
}, 120_000);
