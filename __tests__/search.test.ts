import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { searchText } from "@handijitcom/data";
import { findsText } from "@handijitcom/engine-service-and-work-order";
import { describe, expect, it } from "vitest";

const LIB = join(import.meta.dirname, "../lib");

describe("findsText", () => {
  const row = ["34 ABC 123", "Işıl Şahin", "0532 555 12 34", null, undefined];

  it.each([
    ["nothing typed", " "],
    ["a word in the middle", "abc"],
    ["words of different texts", "ışıl 123"],
    ["Turkish letters typed without their marks", "ISIL sahin"],
    ["a plate without its spaces", "34abc123"],
    ["a phone with its spaces", "0532 555 12 34"],
    ["a phone without them", "05325551234"],
    ["a phone without the 0", "532 555 12 34"],
    ["a phone with its country code", "+90 532 555 12 34"],
    ["the beginning of one", "+90 532"],
    ["a phone from abroad", "00905325551234"],
    ["a phone's last digits", "1234"],
  ])("finds %s", (_, typed) => {
    expect(findsText(row, typed)).toBe(true);
  });

  it.each(["5551235", "+90", "mehmet", "ışıl mehmet"])(
    "does not find %s",
    (typed) => {
      expect(findsText(row, typed)).toBe(false);
    }
  );

  it("folds as the lists' `search` columns do", () => {
    for (const text of ["IĞDIR, Şişli/ÇÖĞÜŞ", "i̇stanbul-Âli", "A-1.3 №7"])
      for (const word of searchText(text).split(" "))
        expect(findsText([text], word)).toBe(true);
  });

  it("finds a phone kept in E.164", () => {
    for (const typed of ["0532 555", "+90 532 555 12 34", "5551234"])
      expect(findsText(["+905325551234"], typed)).toBe(true);
  });
});

it("no list folds letters or reads a phone by itself", () => {
  const own = readdirSync(LIB, { recursive: true, encoding: "utf8" })
    .filter(
      (file) => /\.tsx?$/.test(file) && !file.endsWith("shared/search.ts")
    )
    .filter((file) =>
      /toLocale(?:Lower|Upper)Case\([^)]*\)\s*(?:\?\? ""\)\s*)?\.includes\(/.test(
        readFileSync(join(LIB, file), "utf8")
      )
    );
  expect(own).toEqual([]);
});
