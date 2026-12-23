import { foldTurkish } from "@handijitcom/tr";

/** A text's words as data's `searchText` keeps them; this entry loads no data package. */
const wordsOf = (text: string | null | undefined): string =>
  foldTurkish(text ?? "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** A number typed with its country code ("+90 532…", "0090532…"), as the parts keep it: without. */
const withoutCountry = (typed: string, digits: string): string =>
  /^\s*\+\s*90/.test(typed) || digits.length > 11
    ? digits.replace(/^(?:00)?90/, "")
    : digits;

/**
 * Whether a row held in memory has what was typed: every word somewhere in its texts, or all of it
 * in one of them however the two are spaced ("34ABC123", "0532 555 12 34", "+90 532 555 12 34").
 * Letters are folded as the lists' `search` columns fold them. Nothing typed finds every row.
 */
const findsText = (
  parts: readonly (string | null | undefined)[],
  search: string
): boolean => {
  const typed = wordsOf(search);
  if (typed === "") return true;
  const texts = parts.map((part) => wordsOf(part));
  if (
    typed.split(" ").every((word) => texts.some((text) => text.includes(word)))
  )
    return true;
  const joined = typed.replaceAll(" ", "");
  const compact = /^\d+$/.test(joined)
    ? withoutCountry(search, joined)
    : joined;
  return (
    compact !== "" &&
    texts.some((text) => text.replaceAll(" ", "").includes(compact))
  );
};

export { findsText };
