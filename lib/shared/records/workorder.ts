import type { WORK_ORDER_STATES } from "@handijitcom/domain-work-order";
import {
  COVERAGE_TYPES,
  workOrderDefinition,
} from "@handijitcom/domain-work-order";
import { defineRecord } from "@handijitcom/engine-kit";
import type { TextRef } from "@handijitcom/engine-kit";

import { modulePermissions } from "../permissions";

/** Akış (section 4.2, İş emri türü): in the workshop, or at the customer's. */
const WORK_ORDER_FLOW_OPTIONS = Object.freeze([
  { value: "workshop", label: "Atölye" },
  { value: "field", label: "Saha" },
] as const);

/** The states a job is seen in; the others of domain-work-order's flows are never stayed in. */
const WORK_ORDER_STATUS_OPTIONS: readonly {
  readonly value: (typeof WORK_ORDER_STATES)[number];
  readonly label: TextRef;
}[] = Object.freeze([
  { value: "open", label: "Açık" },
  { value: "in_progress", label: { term: "workOrder.inProgress" } },
  { value: "awaiting_parts", label: { term: "part.waiting" } },
  { value: "at_external_service", label: "Dış serviste" },
  { value: "delivered", label: "Teslim edildi" },
  { value: "closed", label: "Teslim edildi" },
  { value: "cancelled", label: "İptal" },
]);

/**
 * The word of a state only an earlier version's job stands in: its work was ended before it was
 * handed over. Teslim et hands it over, nothing brings a job there any more.
 */
const READY_LABEL = "Hazır";

/**
 * The words of a field job's states (`flow` "field"): it is open until "İşi bitir" ends it, there
 * is no handing over.
 */
const FIELD_STATUS_LABELS: Readonly<Record<string, string>> = Object.freeze({
  in_progress: "Açık",
  delivered: "Bitti",
  closed: "Bitti",
});

/** Kapsam tipi (section 5.2): who pays. */
const COVERAGE_TYPE_LABELS: Readonly<
  Record<(typeof COVERAGE_TYPES)[number], string>
> = Object.freeze({
  paid: "Ücretli",
  insurance: "Sigortalı",
  fleet: "Filo",
  warranty: "Garantili",
  contract: "Sözleşmeli",
  free_revisit: "Ücretsiz tekrar",
});

const COVERAGE_TYPE_OPTIONS = Object.freeze(
  COVERAGE_TYPES.map((value) => ({
    value,
    label: COVERAGE_TYPE_LABELS[value],
  }))
);

/** A work order line's kind (domain-work-order's `LINE_KINDS`) in the user's words. */
const LINE_KIND_OPTIONS = Object.freeze([
  { value: "labour", label: "İşçilik" },
  // A work picked from a card, or an earlier version's own row: labour to its reader.
  { value: "service", label: "İşçilik" },
  { value: "part", label: { term: "part" } },
] as const);

/** A transition of a work order's flow as its editor offers it. */
type WorkOrderTransitionButton = {
  readonly key: string;
  /** The button's text, domain-work-order's ("Tamamla"). */
  readonly label: string;
  /** The states it leaves. */
  readonly from: readonly string[];
  /** Whether it asks why (a reopening, a cancellation). */
  readonly needsReason: boolean;
};

/**
 * The transitions of a work order type's flow (`workshop`, or `field` with `set_out`), in
 * button order: what the work order editor offers in each state; the engine still decides.
 */
const workOrderTransitions = (
  flow: string
): readonly WorkOrderTransitionButton[] =>
  workOrderDefinition(flow !== "field").transitions.map((transition) => ({
    key: transition.key,
    label: transition.label,
    // domain-work-order's flows name their states (none is written `"any"`).
    from: transition.from as readonly string[],
    needsReason: transition.reason === "required",
  }));

/** İş emri türü (`workorder.type`): domain-work-order's type, set up by the sector. */
const WORK_ORDER_TYPE_RECORD = defineRecord({
  id: "work_order_type",
  module: "workorder",
  class: "main",
  channel: "workorder.type",
  terms: { one: "workOrderType", many: "workOrderType.plural" },
  fields: {
    // Made of the name when none is given; the sector's settings name a type by it.
    code: { kind: "code", label: "Kod", search: true },
    name: { kind: "text", label: "Ad", required: true, search: true },
    flow: {
      kind: "choice",
      label: "Akış",
      required: true,
      default: "workshop",
      options: WORK_ORDER_FLOW_OPTIONS,
    },
    form_template: {
      kind: "ref",
      label: "Kabul / saha formu",
      record: "form_template",
      display: "name",
      table: "dynamicform_template",
    },
    default_duration_min: {
      kind: "integer",
      label: "Varsayılan süre (dk)",
      min: 0,
    },
    coverage_required: {
      kind: "boolean",
      label: "Ödeme şekli zorunlu",
      default: false,
    },
  },
  title: "name",
  list: {
    columns: [{ field: "code" }, { field: "name" }, { field: "flow" }],
    defaultSort: { field: "code", direction: "asc" },
    filters: [{ id: "flow", label: "Akış", field: "flow", kind: "choice" }],
  },
  import: false,
  export: false,
  print: false,
  permissions: modulePermissions("workorder"),
});

/**
 * İş emri (`workorder.work-order`): domain-work-order's order with its coverage (who pays). Its
 * number, state, opening day and total are the package's; the state changes only through the
 * flow (`workorder.transition`), the lines through `workorder.line.*`. The plan's start and end
 * are on the company's wall clock (section 4.2, "duvar"; engine-kit's `wall-time`).
 */
const WORK_ORDER = defineRecord({
  id: "work_order",
  module: "workorder",
  class: "main",
  channel: "workorder.work-order",
  terms: { one: "workOrder", many: "workOrder.plural" },
  fields: {
    code: { kind: "text", label: "No", readOnly: true },
    type: {
      kind: "ref",
      label: "Tür",
      record: "work_order_type",
      display: "name",
      table: "workorder_type",
      required: true,
    },
    // Required by the engine (domain-work-order's engine duty).
    account: {
      kind: "ref",
      label: { term: "account" },
      record: "account",
      display: "name",
      table: "party_account",
      required: true,
    },
    location: {
      kind: "ref",
      label: { term: "location" },
      record: "location",
      display: "label",
      table: "party_contact_address",
    },
    object: {
      kind: "ref",
      label: { term: "object" },
      record: "asset_object",
      display: "code",
      table: "asset_object",
    },
    complaint: {
      kind: "text",
      label: "Şikâyet",
      multiline: true,
      search: true,
    },
    complaint_category: { kind: "text", label: "Şikâyet kategorisi" },
    finding: { kind: "text", label: "Tespit", multiline: true },
    // Never on the customer's papers.
    note: { kind: "text", label: "İş notu", multiline: true },
    work_done: { kind: "text", label: "Yapılan işler", multiline: true },
    planned_start: { kind: "wall-time", label: "Plan başlangıcı" },
    planned_end: { kind: "wall-time", label: "Plan bitişi" },
    coverage_type: {
      kind: "choice",
      label: "Ödeme şekli",
      required: true,
      default: "paid",
      options: COVERAGE_TYPE_OPTIONS,
    },
    payer: {
      kind: "ref",
      label: "Ödeyen",
      record: "account",
      display: "name",
      table: "party_account",
    },
    cap_amount: { kind: "number", label: "Tavan", scale: "kurus", min: 0 },
    deductible: {
      kind: "number",
      label: "Muafiyet",
      scale: "kurus",
      min: 0,
    },
    status: {
      kind: "choice",
      label: "Durum",
      readOnly: true,
      options: WORK_ORDER_STATUS_OPTIONS,
    },
    opened_on: { kind: "date", label: "Tarih", readOnly: true },
    total: {
      kind: "number",
      label: "Tutar",
      scale: "kurus",
      readOnly: true,
    },
  },
  title: "code",
  list: {
    columns: [
      // Beside the record's panel the number, the state and the total stay; the type, the
      // account, the day and the vehicle give way in that order (the panel shows them).
      { field: "code" },
      { field: "opened_on", priority: 2 },
      { field: "account", priority: 3 },
      { field: "object", priority: 1 },
      { field: "type", priority: 4 },
      { field: "status" },
      { field: "total", sortable: false },
    ],
    defaultSort: { field: "opened_on", direction: "desc" },
    filters: [
      { id: "status", label: "Durum", field: "status", kind: "choice" },
      { id: "type", label: "Tür", field: "type", kind: "ref" },
      {
        id: "account",
        label: { term: "account" },
        field: "account",
        kind: "ref",
      },
    ],
  },
  import: false,
  print: false,
  permissions: modulePermissions("workorder"),
});

export type { WorkOrderTransitionButton };
export {
  FIELD_STATUS_LABELS,
  READY_LABEL,
  COVERAGE_TYPE_OPTIONS,
  LINE_KIND_OPTIONS,
  WORK_ORDER,
  WORK_ORDER_FLOW_OPTIONS,
  WORK_ORDER_STATUS_OPTIONS,
  WORK_ORDER_TYPE_RECORD,
  workOrderTransitions,
};
