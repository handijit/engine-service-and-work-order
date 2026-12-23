/**
 * domain-vehicle's upper case and key, for the field alone: the screens load no vehicle package. What
 * is kept is still made by it; `plate.test.ts` holds the two to the same letters.
 */
const upperChar = (char: string): string => {
  if ("iıİ".includes(char)) return "I";
  const upper = char.toUpperCase();
  return upper.length === char.length ? upper : char;
};
const plateKey = (text: string): string =>
  Array.from(text.replace(/[\s-]+/g, ""), upperChar).join("");

/** A civil plate while it is typed: its province, then its letters, then its digits. */
const CIVIL_START = /^(0[1-9]|[1-7]\d|8[01])([A-Z]{0,3})(\d{0,5})$/;

/**
 * A plate as it is typed (ux/oto-servis.md 1.5): "34abı123", "34 ABI 123" and "34-abi-123" all
 * read "34 ABI 123" while the user types; every form of the letter i is the Latin I. What cannot
 * be a civil plate (a foreign one) keeps its own spaces and hyphens, in upper case. The caret stays
 * after the character it was after.
 */
const typedPlate = (
  text: string,
  caret: number
): { readonly text: string; readonly caret: number } => {
  const parts = CIVIL_START.exec(plateKey(text));
  if (parts === null) {
    // One character for one, so the caret's place holds; the end spaces are the user's.
    const upper = Array.from(text, (char) =>
      /\s/.test(char) ? " " : upperChar(char)
    ).join("");
    return { text: upper, caret };
  }
  const written = parts.slice(1).filter(Boolean).join(" ");
  const before = plateKey(text.slice(0, caret)).length;
  let place = 0;
  for (let count = 0; count < before; place += 1)
    if (written[place] !== " ") count += 1;
  return { text: written, caret: place };
};

export { plateKey, typedPlate };
