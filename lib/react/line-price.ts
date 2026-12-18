import { parsePct, parsePrice } from "@handijitcom/app-kit";

/**
 * A line's price with its VAT, in kuruş, from what is typed (owner, 18 Dec 2026): a line's price
 * is without VAT, a Hizmet's with it; the hint under the price says the amount with VAT, so a
 * service of "2.400,00 TL (KDV dahil)" reads the same as its line of "2.000,00" + %20. Null while
 * the price or the rate is not a number yet.
 */
const grossKurusOf = (price: string, vat: string): number | null => {
  if (price.trim() === "") return null;
  const net = parsePrice(price);
  const rate = vat.trim() === "" ? 0 : parsePct(vat);
  if (net === null || rate === null) return null;
  return Math.round((net * (10_000 + rate)) / 10_000 / 100);
};

/** The labels of a line's money (TASARIM §9: every amount says whether VAT is in it). */
const LINE_PRICE_LABELS = {
  labour: "İşçilik ücreti (KDV hariç, TL)",
  unit: "Birim fiyat (KDV hariç, TL)",
  amount: "Tutar (KDV hariç)",
} as const;

export { grossKurusOf, LINE_PRICE_LABELS };
