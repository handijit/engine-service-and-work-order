import type { CalendarRule } from "@handijitcom/recurrence";

/**
 * The contract module's words and rules every process reads (engine document section 5.2
 * `contract`, `ux/service-and-work-order.md` section 3): a contract's kinds, how it is paid, how
 * often its visits come, and the status a list shows, which the data process derives from the
 * contract, its term and its accruals.
 */

/** A contract's kind (domain-contract's `kind`) in the user's words. */
const CONTRACT_KIND_OPTIONS = Object.freeze([
  { value: "maintenance", label: "Bakım sözleşmesi" },
  { value: "corporate", label: "Kurumsal anlaşma" },
  { value: "safekeeping", label: "Saklama sözleşmesi" },
] as const);

type ContractKind = (typeof CONTRACT_KIND_OPTIONS)[number]["value"];

/** How the period fee is charged (ödeme düzeni): one accrual per period of this length. */
const PAYMENT_TERM_OPTIONS = Object.freeze([
  { value: "monthly", label: "Aylık", months: 1 },
  { value: "quarterly", label: "3 aylık", months: 3 },
  { value: "semiannual", label: "6 aylık", months: 6 },
  { value: "yearly", label: "Yıllık", months: 12 },
] as const);

type PaymentTerm = (typeof PAYMENT_TERM_OPTIONS)[number]["value"];

/** What a period's fee comes to in a year ("Yılda toplam 14.400,00 TL"), in kuruş. */
const yearlyFee = (amount: number, terms: string): number =>
  (amount * 12) / (monthsOf(PAYMENT_TERM_OPTIONS, terms) ?? 12);

/** How often a scope line's visit comes (sıklık), counted from the line's first day. */
const VISIT_FREQUENCY_OPTIONS = Object.freeze([
  { value: "yearly", label: "Yılda bir", months: 12 },
  { value: "semiannual", label: "6 ayda bir", months: 6 },
  { value: "quarterly", label: "3 ayda bir", months: 3 },
  { value: "monthly", label: "Ayda bir", months: 1 },
] as const);

type VisitFrequency = (typeof VISIT_FREQUENCY_OPTIONS)[number]["value"];

/** A period's length in months: a payment term's or a visit frequency's. */
const monthsOf = (
  options: readonly { readonly value: string; readonly months: number }[],
  value: string
): number | null =>
  options.find((option) => option.value === value)?.months ?? null;

/**
 * The calendar rule of a period of `months` from `start` (`@handijitcom/recurrence`): yearly on
 * the day, else monthly every `months`. A visit due on a weekend or a public holiday moves to the
 * next working day (`forward`); an accrual's day stays.
 */
const periodRule = (
  months: number,
  start: string,
  moveOffHolidays: boolean
): CalendarRule => ({
  schema: 1,
  ...(months === 12
    ? { frequency: "yearly" as const }
    : { frequency: "monthly" as const, interval: months }),
  start,
  ...(moveOffHolidays
    ? { nonBusinessDay: { action: "forward" as const } }
    : {}),
});

/** The frequency a stored rule is: one of the options' months, or null for another rule. */
const frequencyOfRule = (rule: unknown): VisitFrequency | null => {
  if (typeof rule !== "object" || rule === null) return null;
  const { frequency, interval } = rule as {
    frequency?: string;
    interval?: number;
  };
  const months =
    frequency === "yearly" && (interval ?? 1) === 1
      ? 12
      : frequency === "monthly"
        ? (interval ?? 1)
        : null;
  return (
    VISIT_FREQUENCY_OPTIONS.find((option) => option.months === months)?.value ??
    null
  );
};

/**
 * The status a contract shows (ux section 3): its own status, or for one in force what needs the
 * user's eye first: an accrual past its day unpaid (red), the renewal's day come (amber), the first
 * month of a renewed term (green).
 */
type ContractShownStatus =
  | "draft"
  | "active"
  | "renewal_due"
  | "renewed"
  | "overdue"
  | "ended"
  | "terminated"
  | "not_renewed";

type Tone = "info" | "warning" | "success" | "danger" | "neutral";

const CONTRACT_STATUS_LABELS: Readonly<
  Record<ContractShownStatus, { readonly label: string; readonly tone: Tone }>
> = Object.freeze({
  draft: { label: "Taslak", tone: "neutral" },
  active: { label: "Yürürlükte", tone: "info" },
  renewal_due: { label: "Yenileme yaklaşıyor", tone: "warning" },
  renewed: { label: "Yenilendi", tone: "success" },
  overdue: { label: "Ödemesi gecikti", tone: "danger" },
  ended: { label: "Bitti", tone: "neutral" },
  terminated: { label: "Feshedildi", tone: "neutral" },
  not_renewed: { label: "Yenilenmedi", tone: "neutral" },
});

/** A contract's shown status as a label and its tone (TASARIM section 7). */
const contractStatus = (
  status: string | null | undefined
): { readonly label: string; readonly tone: Tone } =>
  CONTRACT_STATUS_LABELS[status as ContractShownStatus] ?? {
    label: status ?? "–",
    tone: "neutral",
  };

/** The shown statuses the list's filter offers, in the order of the flow. */
const CONTRACT_STATUS_OPTIONS = Object.freeze(
  (Object.keys(CONTRACT_STATUS_LABELS) as ContractShownStatus[]).map(
    (value) => ({ value, label: CONTRACT_STATUS_LABELS[value].label })
  )
);

/** A visit's status (domain-contract's) as a badge shows it. */
const VISIT_STATUS_LABELS: Readonly<
  Record<string, { readonly label: string; readonly tone: Tone }>
> = Object.freeze({
  planned: { label: "Planlandı", tone: "info" },
  done: { label: "Yapıldı", tone: "success" },
  missed: { label: "Yapılmadı", tone: "danger" },
  cancelled: { label: "İptal", tone: "neutral" },
});

const visitStatus = (
  status: string | null | undefined
): { readonly label: string; readonly tone: Tone } =>
  VISIT_STATUS_LABELS[status ?? ""] ?? {
    label: status ?? "–",
    tone: "neutral",
  };

/** An accrual line's state on its page: paid, open, or open past its day. */
const accrualStatus = (line: {
  readonly open: number;
  readonly dueOn: string;
  readonly today: string;
}): { readonly label: string; readonly tone: Tone } => {
  if (line.open === 0) return { label: "Ödendi", tone: "success" };
  return line.dueOn < line.today
    ? { label: "Gecikti", tone: "danger" }
    : { label: "Ödenmedi", tone: "warning" };
};

/** A month (`YYYY-MM`) in words: "Aralık 2026". */
const MONTH_NAMES = Object.freeze([
  "Ocak",
  "Şubat",
  "Mart",
  "Nisan",
  "Mayıs",
  "Haziran",
  "Temmuz",
  "Ağustos",
  "Eylül",
  "Ekim",
  "Kasım",
  "Aralık",
] as const);

const monthLabel = (month: string): string => {
  const name = MONTH_NAMES[Number(month.slice(5, 7)) - 1];
  return name === undefined ? month : `${name} ${month.slice(0, 4)}`;
};

export type { ContractKind, ContractShownStatus, PaymentTerm, VisitFrequency };
export {
  accrualStatus,
  yearlyFee,
  CONTRACT_KIND_OPTIONS,
  CONTRACT_STATUS_OPTIONS,
  contractStatus,
  frequencyOfRule,
  monthLabel,
  monthsOf,
  PAYMENT_TERM_OPTIONS,
  periodRule,
  VISIT_FREQUENCY_OPTIONS,
  visitStatus,
};
