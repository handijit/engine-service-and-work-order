import { useVatRateHint } from "@handijitcom/app-kit/program-react";
import type { ProductVat } from "@handijitcom/domain-product";
import {
  EXEMPTION_FIELD,
  EXEMPTION_OPTIONS,
} from "@handijitcom/domain-commercial-document";
import {
  Combobox,
  Disclosure,
  Field,
  FormGrid,
  FormGridItem,
} from "@handijitcom/ui";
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

/**
 * "Diğer bilgiler" of a priced card's dialog, closed: the VAT rate, seldom its own (TASARIM §6),
 * and why it is 0 % when it is.
 */
const VatField = ({
  value,
  onChange,
  exemption,
  onExemption,
  taken,
  error,
}: {
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** GİB's exemption code of a card at 0 %. */
  readonly exemption: string | null;
  readonly onExemption: (code: string | null) => void;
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
    <FormGrid>
      <FormGridItem span={12}>
        <DecimalField
          label="KDV oranı (%)"
          hint={useVatRateHint(taken)}
          error={error}
          value={value}
          onChange={onChange}
        />
      </FormGridItem>
      {rateOf(value) === 0 ? (
        <FormGridItem span={12}>
          <Field label={EXEMPTION_FIELD.label} hint={EXEMPTION_FIELD.help}>
            {(props) => (
              <Combobox<string>
                {...props}
                label={EXEMPTION_FIELD.label}
                options={[...EXEMPTION_OPTIONS]}
                value={exemption}
                onChange={onExemption}
                labels={{
                  placeholder: "Seçin",
                  searchPlaceholder: "Kod ya da ad",
                  emptyMessage: "Bu aramayla kod yok.",
                }}
              />
            )}
          </Field>
        </FormGridItem>
      ) : null}
    </FormGrid>
  </Disclosure>
);

export type { CardVat };
export { rateOf, rateText, VAT_PROBLEM, VatField };
