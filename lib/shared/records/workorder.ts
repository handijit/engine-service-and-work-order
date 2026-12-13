import {
  COVERAGE_TYPES,
  WORK_ORDER_STATES,
} from "@handijitcom/domain-work-order";
import { defineRecord } from "@handijitcom/engine-kit";

import { modulePermissions } from "../permissions";

/** Akış (section 4.2, İş emri türü): the workshop flow, or the field flow with `en_route`. */
const WORK_ORDER_FLOW_OPTIONS = Object.freeze([
  { value: "workshop", label: "Atölye" },
  { value: "field", label: "Saha" },
] as const);

/** The work order's states (domain-work-order's flows), as a list shows them. */
const WORK_ORDER_STATUS_LABELS: Readonly<
  Record<(typeof WORK_ORDER_STATES)[number], string>
> = Object.freeze({
  open: "Açık",
  planned: "Planlandı",
  en_route: "Yolda",
  in_progress: "İşlemde",
  awaiting_approval: "Onay bekliyor",
  awaiting_parts: "Parça bekliyor",
  at_external_service: "Dış serviste",
  completed: "Tamamlandı",
  delivered: "Teslim edildi",
  closed: "Kapandı",
  cancelled: "İptal",
});

const WORK_ORDER_STATUS_OPTIONS = Object.freeze(
  WORK_ORDER_STATES.map((value) => ({
    value,
    label: WORK_ORDER_STATUS_LABELS[value],
  }))
);

/** Kapsam tipi (section 5.2, `workorder.coverage.save`): who pays (K-1). */
const COVERAGE_TYPE_LABELS: Readonly<
  Record<(typeof COVERAGE_TYPES)[number], string>
> = Object.freeze({
  paid: "Ücretli",
  insurance: "Sigorta",
  fleet: "Filo",
  warranty: "Güvence",
  contract: "Sözleşme",
  free_revisit: "Ücretsiz tekrar",
});

const COVERAGE_TYPE_OPTIONS = Object.freeze(
  COVERAGE_TYPES.map((value) => ({
    value,
    label: COVERAGE_TYPE_LABELS[value],
  }))
);

/** İş emri türü (`workorder.type`): domain-work-order's type, set up by the sector. */
const WORK_ORDER_TYPE_RECORD = defineRecord({
  id: "work_order_type",
  module: "workorder",
  class: "main",
  channel: "workorder.type",
  terms: { one: "workOrderType", many: "workOrderType.plural" },
  fields: {
    code: { kind: "code", label: "Kod", required: true, search: true },
    name: { kind: "text", label: "Ad", required: true, search: true },
    flow: {
      kind: "choice",
      label: "Akış",
      required: true,
      default: "workshop",
      options: WORK_ORDER_FLOW_OPTIONS,
    },
    // Required by the engine (domain-work-order's engine duty: the package takes it empty).
    stage_set: { kind: "text", label: "Aşama seti", required: true },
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
      label: "Kapsam tipi zorunlu",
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
    work_done: { kind: "text", label: "Yapılan işlem", multiline: true },
    planned_start: { kind: "wall-time", label: "Plan başlangıcı" },
    planned_end: { kind: "wall-time", label: "Plan bitişi" },
    coverage_type: {
      kind: "choice",
      label: "Kapsam tipi",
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
      { field: "code" },
      { field: "opened_on" },
      { field: "account" },
      { field: "object" },
      { field: "type" },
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
  export: false,
  print: false,
  permissions: modulePermissions("workorder"),
});

export {
  COVERAGE_TYPE_OPTIONS,
  WORK_ORDER,
  WORK_ORDER_FLOW_OPTIONS,
  WORK_ORDER_STATUS_OPTIONS,
  WORK_ORDER_TYPE_RECORD,
};
