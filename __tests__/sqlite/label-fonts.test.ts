import { describe, expect, it } from "vitest";

import { labelFonts, shelfWords } from "../../lib/sqlite/label-fonts";

describe("a label's fonts and a shelf in words", () => {
  it("takes only the @font-face rules of the documents' stylesheet", () => {
    expect(
      labelFonts(
        ':root{--x:1}@font-face{font-family:"Inter";src:url(data:x)}.hd-card{color:red}@font-face {font-family:Archivo}'
      )
    ).toBe(
      '@font-face{font-family:"Inter";src:url(data:x)}@font-face {font-family:Archivo}'
    );
    expect(labelFonts("")).toBe("");
  });

  it("says a block, shelf and bin code in words, else nothing", () => {
    expect(shelfWords("A-03-2")).toBe("A bloğu · 3. raf · 2. göz");
    expect(shelfWords("Ç03-12")).toBe("Ç bloğu · 3. raf · 12. göz");
    expect(shelfWords("C-03")).toBeNull();
  });
});
