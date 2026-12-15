/**
 * Personel's words (7.0, program-docs `ux/oto-servis.md` section 1.1): the staff ledger's
 * movements, what an expense was for and how the business paid, as the screens, the statement and
 * the reports write them. The ledger itself is domain-employee's (`ledger.*`).
 */

/** A movement of a person's account (tek hesap), the accrued salary among them. */
type StaffEntryKind =
  | "salary"
  | "commission"
  | "own_expense"
  | "business_expense"
  | "advance"
  | "salary_payment"
  | "adjustment";

/** Each movement's name. The salary is accrued month by month, never entered. */
const STAFF_ENTRY_LABELS: Readonly<Record<StaffEntryKind, string>> =
  Object.freeze({
    salary: "Maaş",
    commission: "Usta primi",
    own_expense: "Kendi cebinden masraf",
    business_expense: "İşletme masrafı",
    advance: "Avans / ara ödeme",
    salary_payment: "Maaş ödemesi",
    adjustment: "Düzeltme",
  });

/** What a payment is (Ödeme yap's chips). */
const STAFF_PAYMENT_KIND_OPTIONS = Object.freeze([
  { value: "advance", label: "Avans / ara ödeme" },
  { value: "salary_payment", label: "Maaş ödemesi" },
] as const);

/** How the business pays: Nakit out of the till (Kasa), Havale out of the bank (Banka). */
const STAFF_PAYMENT_METHOD_OPTIONS = Object.freeze([
  { value: "cash", label: "Nakit" },
  { value: "transfer", label: "Havale" },
] as const);

/** Who paid an expense (Masraf ekle's chips). */
const STAFF_EXPENSE_PAYER_OPTIONS = Object.freeze([
  { value: "business", label: "İşletme" },
  { value: "staff", label: "Personel kendi cebinden" },
] as const);

/** What an expense was for (domain-employee's `EXPENSE_TYPES`). */
const STAFF_EXPENSE_TYPE_OPTIONS = Object.freeze([
  { value: "meal", label: "Yemek" },
  { value: "travel", label: "Yol" },
  { value: "social_security", label: "SGK primi" },
  { value: "job", label: "İş masrafı" },
  { value: "other", label: "Diğer" },
] as const);

/** The label of an option list's value, else the value itself. */
const optionLabel = (
  options: readonly { readonly value: string; readonly label: string }[],
  value: string
): string => options.find((option) => option.value === value)?.label ?? value;

export type { StaffEntryKind };
export {
  optionLabel,
  STAFF_ENTRY_LABELS,
  STAFF_EXPENSE_PAYER_OPTIONS,
  STAFF_EXPENSE_TYPE_OPTIONS,
  STAFF_PAYMENT_KIND_OPTIONS,
  STAFF_PAYMENT_METHOD_OPTIONS,
};
