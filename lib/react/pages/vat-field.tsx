import { useVatRateHint } from "@handijitcom/app-kit/program-react";
import type { ProductVat } from "@handijitcom/domain-product";
import { Disclosure } from "@handijitcom/ui";
import type { ReactElement } from "react";

import { DecimalField } from "../kit";

/** The VAT a card takes: its own rate, else its group's or the company's. */
type CardVat = Pick<ProductVat, "rate" | "source">;

/** A card's own rate (`Pct2`) as its field shows it; empty takes the company's. */
const rateText = (rate: number | null | undefined): string =>
  rate === null || rate === undefined
    ? ""
    : String(rate / 100).replace(".", ",");

/** The rate as it is typed: null when left empty, undefined when it is not one. */
const rateOf = (text: string): number | null | undefined => {
  if (text.trim() === "") return null;
  const rate = Number(text.replace(",", "."));
  return Number.isFinite(rate) && rate >= 0 && rate <= 100
    ? Math.round(rate * 100)
    : undefined;
};

const VAT_PROBLEM = "KDV oranını 0 ile 100 arasında yazın.";

/** "Diğer bilgiler" of a priced card's dialog, closed: the VAT rate, seldom its own (TASARIM §6). */
const VatField = ({
  value,
  onChange,
  taken,
  error,
}: {
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** What the open card takes now. */
  readonly taken?: CardVat | undefined;
  readonly error?: string | undefined;
}): ReactElement => (
  <Disclosure
    variant="plain"
    summary="Diğer bilgiler"
    // A problem in it opens it.
    {...(error === undefined ? {} : { isOpen: true })}
  >
    <DecimalField
      label="KDV oranı (%)"
      hint={useVatRateHint(taken)}
      error={error}
      value={value}
      onChange={onChange}
    />
  </Disclosure>
);

export type { CardVat };
export { rateOf, rateText, VAT_PROBLEM, VatField };
