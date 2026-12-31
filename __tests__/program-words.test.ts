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

/**
 * What is carried is a parça in one program and an ürün in another (`terms.part`). Beside the
 * terms and the sample's own names: the older header a file is read by and a safety line of the
 * trade's own paper.
 */
const PART_NAMED_ON_PURPOSE = [
  "lib/shared/terms.ts",
  "lib/sqlite/modules/sample-script.ts",
  "lib/sqlite/modules/sample-contracts.ts",
];
const PART_WORD = /(?<!\p{L})parça/iu;
const PART_TEXTS_ON_PURPOSE = [
  "Taşıma emniyet parçaları söküldü",
  "Montajı fiyatına dahil parçaları",
  "modele ve parça kalitesine",
];

const texts = (file: string): string[] => {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    // What a search finds, and the headers of an older file.
    if (
      ts.isPropertyAssignment(node) &&
      ["keywords", "headers"].includes(node.name.getText())
    )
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

/** The texts of `lib` a word is written down in, a file a line; `except` names it on purpose. */
const written = (word: RegExp, except: readonly string[]): string[] =>
  readdirSync("lib", { recursive: true, encoding: "utf8" })
    .map((name) => join("lib", name))
    .filter((file) => /\.tsx?$/.test(file) && !except.includes(file))
    .flatMap((file) =>
      texts(file)
        .filter((text) => word.test(text))
        .map((text) => `${file}: ${text.trim()}`)
    );

it(
  "takes the word for the person who does the work from the program's terms",
  () => {
    expect(written(WORD, NAMED_ON_PURPOSE)).toEqual([]);
  },
  SLOW
);

it(
  "takes the word for the part from the program's terms",
  () => {
    expect(
      written(PART_WORD, PART_NAMED_ON_PURPOSE).filter(
        (line) => !PART_TEXTS_ON_PURPOSE.some((text) => line.includes(text))
      )
    ).toEqual([]);
  },
  SLOW
);

/**
 * What the shop does is işçilik to its reader, never a "hizmet" beside it. The word stays in a law's
 * name, in the e-invoice's own heading, in a machine's state and in what an earlier version's file
 * reads by; the papers keep it for the slips an earlier version gave (`works` in `outputs.ts`).
 */
const SERVICE_NAMED_ON_PURPOSE = [
  "Satış Sonrası Hizmetler Yönetmeliği",
  "Mal ve hizmet bilgileri",
  "asset.ts: Hizmette",
  "Seçilen hizmetler (tutarları işçiliğin içinde)",
];

it(
  "calls no work a hizmet",
  () => {
    expect(
      written(/h[iİ]zmet/iu, ["lib/shared/outputs.ts"]).filter(
        (line) => !SERVICE_NAMED_ON_PURPOSE.some((text) => line.includes(text))
      )
    ).toEqual([]);
  },
  SLOW
);

/** A case is one of the term's own forms ("part.gen"), never a letter put after the word. */
const GLUED =
  /(?:(?:term|lower|head)\("[\w.]+"\)(?:\.toLocaleLowerCase\([^)]*\))?|\{(?:term|lower|head):[\w.]+)\}\p{L}/u;

it("never puts a suffix after a word of the program's terms", () => {
  const glued = readdirSync("lib", { recursive: true, encoding: "utf8" })
    .map((name) => join("lib", name))
    .filter((file) => /\.tsx?$/.test(file))
    .flatMap((file) =>
      readFileSync(file, "utf8")
        .split("\n")
        .filter((line) => GLUED.test(line))
        .map((line) => `${file}: ${line.trim()}`)
    );
  expect(glued).toEqual([]);
});
