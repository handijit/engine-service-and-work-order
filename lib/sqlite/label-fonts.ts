/**
 * The `@font-face` rules of the documents' stylesheet (`@handijitcom/print/node`'s
 * `readDocumentCss()`, fonts inlined as `data:` URLs): what a label of `@handijitcom/barcode`
 * embeds (`fontCss`), so it prints in Archivo, Inter and IBM Plex Mono without taking the
 * document theme's classes along.
 */
const labelFonts = (stylesheet: string): string =>
  (stylesheet.match(/@font-face\s*\{[^}]*\}/g) ?? []).join("");

/** A shelf code "A-03-2" in words: "A bloğu · 3. raf · 2. göz"; else none. */
const shelfWords = (code: string): string | null => {
  const parts = /^([A-ZÇĞİÖŞÜ])-?(\d+)-(\d+)$/u.exec(code.trim());
  return parts === null
    ? null
    : `${parts[1] as string} bloğu · ${String(Number(parts[2]))}. raf · ${String(Number(parts[3]))}. göz`;
};

export { labelFonts, shelfWords };
