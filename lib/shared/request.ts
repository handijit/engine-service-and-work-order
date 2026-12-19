/**
 * The request module's pure part (engine document sections 4.2 Talep, 5.2 request): a call's
 * statuses and priority grades as the screens show them (ux/service-and-work-order.md section 3,
 * "Çağrı"), the triage a program asks in its call dialog and the priority rules it installs over
 * it (section 8 `priorityRules`; domain-sla scores them).
 */

/** Where a call stands (section 3.1 `service_request.status`). */
type RequestStatus =
  "new" | "awaiting_appointment" | "callback" | "converted" | "lost";

/** The grade of a call's priority (domain-sla's grades). */
type RequestGrade = "urgent" | "high" | "normal" | "low";

/** The tone a status or a grade is shown in (TASARIM section 7). */
type RequestTone = "info" | "warning" | "success" | "danger" | "neutral";

/** A call's statuses, their names and their tones (ux section 3, "Çağrı"). */
const REQUEST_STATUSES: Readonly<
  Record<RequestStatus, { readonly label: string; readonly tone: RequestTone }>
> = Object.freeze({
  new: { label: "Yeni", tone: "info" },
  awaiting_appointment: { label: "Randevu bekliyor", tone: "warning" },
  callback: { label: "Geri aranacak", tone: "warning" },
  converted: { label: "Servis fişine döndü", tone: "success" },
  lost: { label: "Kaybedildi", tone: "neutral" },
});

/** The statuses of a call still to be handled: the queue's. */
const OPEN_REQUEST_STATUSES: readonly RequestStatus[] = Object.freeze([
  "new",
  "awaiting_appointment",
  "callback",
]);

/** A priority grade's name and tone: urgent is the only problem (red). */
const REQUEST_GRADES: Readonly<
  Record<RequestGrade, { readonly label: string; readonly tone: RequestTone }>
> = Object.freeze({
  urgent: { label: "Acil", tone: "danger" },
  high: { label: "Yüksek", tone: "warning" },
  normal: { label: "Normal", tone: "info" },
  low: { label: "Düşük", tone: "neutral" },
});

/** The grades in the queue's order, the most urgent first. */
const REQUEST_GRADE_ORDER: readonly RequestGrade[] = Object.freeze([
  "urgent",
  "high",
  "normal",
  "low",
]);

/** When the caller can be visited (section 3.1 `requested_window`); "" is any time. */
const REQUEST_WINDOWS: readonly {
  readonly value: string;
  readonly label: string;
}[] = Object.freeze([
  { value: "", label: "Fark etmez" },
  { value: "morning", label: "Sabah" },
  { value: "noon", label: "Öğle" },
  { value: "evening", label: "Akşam" },
]);

/**
 * A question of the call dialog (section 8 `priorityRules`, "triage alan şeması"): a choice of a
 * few values (chips) or a yes-or-no flag. Its answer is the fact `triage.<key>` the priority rules
 * match. A `warning` is said in the dialog while the answer is `when` (a flag's `when` is "true").
 */
type TriageField = {
  readonly key: string;
  readonly label: string;
  readonly kind: "choice" | "flag";
  readonly options?: readonly {
    readonly value: string;
    readonly label: string;
  }[];
  readonly warning?: { readonly when: string; readonly text: string };
};

/** A priority rule a program installs (domain-sla's rule: when a fact has a value, add points). */
type PriorityRuleSpec = {
  readonly field: string;
  readonly value: string;
  readonly points: number;
  readonly description: string;
};

/**
 * The engine's triage when a program gives none (setting `request.triage`): how urgent the
 * caller says it is.
 */
const DEFAULT_TRIAGE: readonly TriageField[] = Object.freeze([
  {
    key: "urgency",
    label: "Aciliyet",
    kind: "choice",
    options: [
      { value: "normal", label: "Normal" },
      { value: "today", label: "Bugün" },
      { value: "urgent", label: "Acil" },
    ],
  },
]);

/**
 * The engine's priority rules over its triage (setting `request.priorityRules`): an urgent call is
 * urgent (80), a call for today high (50); waiting adds a point an hour, at most 48 (domain-sla).
 */
const DEFAULT_PRIORITY_RULES: readonly PriorityRuleSpec[] = Object.freeze([
  {
    field: "triage.urgency",
    value: "urgent",
    points: 80,
    description: "Acil",
  },
  {
    field: "triage.urgency",
    value: "today",
    points: 50,
    description: "Bugün",
  },
]);

/** The fact name of a triage answer. */
const triageFact = (key: string): string => `triage.${key}`;

/** A triage's answers as the facts domain-sla matches: `triage.<key>` each, flags as yes or no. */
const triageFacts = (
  triage: Readonly<Record<string, string | boolean>>
): Record<string, string | boolean> =>
  Object.fromEntries(
    Object.entries(triage).map(([key, value]) => [triageFact(key), value])
  );

/** The warnings a triage's answers raise, in the fields' order. */
const triageWarnings = (
  fields: readonly TriageField[],
  triage: Readonly<Record<string, string | boolean>>
): string[] =>
  fields.flatMap((field) => {
    if (field.warning === undefined) return [];
    const answer = triage[field.key];
    return answer !== undefined && String(answer) === field.warning.when
      ? [field.warning.text]
      : [];
  });

export type {
  PriorityRuleSpec,
  RequestGrade,
  RequestStatus,
  RequestTone,
  TriageField,
};
export {
  DEFAULT_PRIORITY_RULES,
  DEFAULT_TRIAGE,
  OPEN_REQUEST_STATUSES,
  REQUEST_GRADE_ORDER,
  REQUEST_GRADES,
  REQUEST_STATUSES,
  REQUEST_WINDOWS,
  triageFact,
  triageFacts,
  triageWarnings,
};
