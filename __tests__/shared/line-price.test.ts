import { describe, expect, it } from "vitest";

import { grossKurusOf, LINE_PRICE_LABELS } from "../../lib/react/line-price";

describe("a line's price says its VAT (owner, 18 Dec 2026)", () => {
  it("a service of 2.400,00 TL with VAT is a line of 2.000,00 + %20, shown as 2.400,00 with VAT", () => {
    expect(grossKurusOf("2.000,00", "20")).toBe(240_000);
    expect(grossKurusOf("2000", "")).toBe(200_000);
    expect(grossKurusOf("1.250,50", "10")).toBe(137_555);
  });

  it("says nothing while the price or the rate is not a number", () => {
    expect(grossKurusOf("", "20")).toBeNull();
    expect(grossKurusOf("abc", "20")).toBeNull();
    expect(grossKurusOf("100", "x")).toBeNull();
  });

  it("every money label of a line says it is without VAT", () => {
    for (const label of Object.values(LINE_PRICE_LABELS))
      expect(label).toMatch(/KDV hariç/u);
  });
});
