import { formatPlate, plateKey as keptKey } from "@handijitcom/domain-vehicle";
import { describe, expect, it } from "vitest";

import { plateKey, typedPlate } from "../../lib/react/plate";

const at = (marked: string): { text: string; caret: number } => ({
  text: marked.replace("|", ""),
  caret: marked.indexOf("|"),
});
/** What a field shows after the text with its caret (`|`) was typed into it. */
const shown = (marked: string): string => {
  const { text, caret } = at(marked);
  const next = typedPlate(text, caret);
  return `${next.text.slice(0, next.caret)}|${next.text.slice(next.caret)}`;
};

describe("a plate while it is typed", () => {
  it.each([
    ["3|", "3|"],
    ["34|", "34|"],
    ["34a|", "34 A|"],
    ["34 abc1|", "34 ABC 1|"],
    ["34abc123|", "34 ABC 123|"],
    ["34-abc-123|", "34 ABC 123|"],
    ["34ıiİ12|", "34 III 12|"],
    ["06a1234|", "06 A 1234|"],
  ])("%s reads %s", (typed, read) => {
    expect(shown(typed)).toBe(read);
  });

  it.each([
    // A letter put into the middle, a digit taken out, the space itself taken out.
    ["34 Ax|C 123", "34 AX|C 123"],
    ["3| ABC 123", "3| ABC 123"],
    ["34 ABC |23", "34 ABC| 23"],
    ["34|ABC 123", "34| ABC 123"],
    ["|34abc123", "|34 ABC 123"],
  ])("the caret stays where it was: %s", (typed, read) => {
    expect(shown(typed)).toBe(read);
  });

  it.each([
    ["b ab 1234|", "B AB 1234|"],
    ["1-abc-|", "1-ABC-|"],
    ["çş 12 |", "ÇŞ 12 |"],
    ["99 zz 1|", "99 ZZ 1|"],
  ])("a foreign plate keeps its own spaces: %s", (typed, read) => {
    expect(shown(typed)).toBe(read);
  });

  it("reads the letters as domain-vehicle keeps them", () => {
    const every = Array.from({ length: 0x2_00_00 }, (_, code) =>
      code >= 0xd8_00 && code <= 0xdf_ff ? "" : String.fromCodePoint(code)
    );
    expect(every.filter((char) => plateKey(char) !== keptKey(char))).toEqual(
      []
    );
    for (const typed of ["34 abı 12", "34-ABİ-123", "06a1234"])
      expect(typedPlate(typed, typed.length).text).toBe(formatPlate(typed));
  });
});
