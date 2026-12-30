import {
  Field,
  FormGridItem,
  formatMoney,
  MoneyInput,
  Select,
  TotalsList,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { MoneyChoice } from "./job-money-dialogs";

const METHODS = [
  { value: "cash", label: "Nakit" },
  { value: "card", label: "Kart" },
  { value: "wire_transfer", label: "Havale" },
];
type Paid = "all" | "part" | "none";

/** What a window that hands a set over takes: its fee and what is paid of it all now. */
type MoneyNow = {
  readonly fee: number;
  readonly payment: { readonly amount: number; readonly method: string } | null;
  readonly isTouched: boolean;
  /** Whether nothing is missing; what is missing is said on its field. */
  readonly check: () => boolean;
  /** Fields of a FormGrid. */
  readonly fields: ReactElement;
};

/**
 * The money of a set's hand-over and of a season change: the fee, what its owner owes already, and
 * whether it is paid. Nobody's payment is guessed: while something is owed the answer is chosen.
 */
const useMoneyNow = ({
  label,
  owed,
  written = 0,
  isWritten = false,
}: {
  /** "Saklama ücreti", "Sezon değişimi ücreti". */
  readonly label: string;
  /** What the owner owes today, the fee written before among it. */
  readonly owed: number;
  /** How much of it is the fee written before. */
  readonly written?: number;
  /** The fee was written before: it is not asked again. */
  readonly isWritten?: boolean;
}): MoneyNow => {
  const [fee, setFee] = useState<number | null>(null);
  const [paid, setPaid] = useState<Paid | null>(null);
  const [part, setPart] = useState<number | null>(null);
  const [method, setMethod] = useState("cash");
  const [isChecked, setChecked] = useState(false);
  const typed = fee ?? 0;
  const total = owed + typed;
  const amount = paid === "all" ? total : paid === "part" ? (part ?? 0) : 0;
  const partProblem =
    paid !== "part"
      ? null
      : amount === 0
        ? "Alınan tutarı yazın."
        : amount > total
          ? `En çok ${formatMoney(total)} alınabilir.`
          : null;
  const isReady = total === 0 || (paid !== null && partProblem === null);
  const row = (term: string, kurus: number) => ({
    term,
    description: formatMoney(kurus),
  });
  return {
    fee: typed,
    payment: total === 0 || amount === 0 ? null : { amount, method },
    isTouched: fee !== null || paid !== null,
    check: () => {
      setChecked(true);
      return isReady;
    },
    fields: (
      <>
        {isWritten ? null : (
          <FormGridItem span={12}>
            <Field label={label} hint="Ücret almıyorsanız boş bırakın.">
              {(props) => (
                <MoneyInput
                  {...props}
                  minorDigits={2}
                  currency="TL"
                  value={fee}
                  onChange={setFee}
                />
              )}
            </Field>
          </FormGridItem>
        )}
        {total === 0 ? null : (
          <>
            <FormGridItem span={12}>
              <TotalsList
                items={[
                  ...(written > 0 ? [row(label, written)] : []),
                  ...(owed - written > 0
                    ? [row("Önceki borcu", owed - written)]
                    : []),
                  ...(typed > 0 ? [row(label, typed)] : []),
                  { ...row("Alınacak", total), isTotal: true },
                ]}
              />
            </FormGridItem>
            <FormGridItem span={12}>
              <MoneyChoice<Paid>
                label="Ödeme"
                options={[
                  { value: "all", label: "Hepsini aldım" },
                  { value: "part", label: "Bir kısmını aldım" },
                  { value: "none", label: "Almadım" },
                ]}
                value={paid}
                onChange={setPaid}
                isMissing={isChecked}
              />
            </FormGridItem>
            {paid === "part" ? (
              <FormGridItem span={6}>
                <Field
                  label="Alınan"
                  isRequired
                  {...(isChecked && partProblem !== null
                    ? { error: partProblem }
                    : {})}
                >
                  {(props) => (
                    <MoneyInput
                      {...props}
                      minorDigits={2}
                      currency="TL"
                      value={part}
                      onChange={setPart}
                    />
                  )}
                </Field>
              </FormGridItem>
            ) : null}
            {paid === "all" || paid === "part" ? (
              <FormGridItem span={paid === "part" ? 6 : 12}>
                <Field label="Ödeme şekli">
                  {(props) => (
                    <Select<string>
                      id={props.id}
                      label="Ödeme şekli"
                      options={METHODS}
                      value={method}
                      onChange={(value) => setMethod(value ?? "cash")}
                    />
                  )}
                </Field>
              </FormGridItem>
            ) : null}
            {paid !== null && partProblem === null && amount < total ? (
              <FormGridItem span={12}>
                <p className="hd-service-line__note">
                  {`Kalan ${formatMoney(total - amount)} borç olarak kalır.`}
                </p>
              </FormGridItem>
            ) : null}
          </>
        )}
      </>
    ),
  };
};

export type { MoneyNow };
export { useMoneyNow };
