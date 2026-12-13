import { defineRecord } from "@handijitcom/engine-kit";

import { modulePermissions } from "../permissions";

/**
 * A rule's method (section 4.2 Prim kuralı): domain-commission's `percent` (the labour after
 * discount, VAT left out, times the rate), `per_job` (an amount a job, split by the staff's labour)
 * and `hourly` (an amount an hour of labour; a labour line's quantity is its hours).
 *
 * TODO(owner): the document's fourth method, "aşama payı" (`stage_share`), needs each stage's
 * share of a job; no sector names them yet, so the choice is not offered.
 */
const COMMISSION_METHOD_OPTIONS = Object.freeze([
  { value: "percent", label: "Yüzde" },
  { value: "per_job", label: "İş başı" },
  { value: "hourly", label: "Saatlik" },
] as const);

/** A period's status (domain-commission's `PERIOD_STATUSES`) in the user's words. */
const COMMISSION_PERIOD_STATUS_OPTIONS = Object.freeze([
  { value: "open", label: "Açık" },
  { value: "computed", label: "Hesaplandı" },
  { value: "in_approval", label: "Onayda" },
  { value: "approved", label: "Onaylandı" },
  { value: "paid", label: "Ödendi" },
] as const);

/**
 * Prim kuralı (`commission.rule`, section 4.2): domain-commission's rule. The rate is a
 * percentage (`pct2`, 1000 is 10 %), the amount kuruş; the return window is the days from the
 * earlier job's delivery a return job takes its prim back within (empty: no deduction); the scope
 * is the repair types (work order types) and the services (catalog cards) it pays, and the staff
 * member it is for (empty: everyone).
 */
const COMMISSION_RULE = defineRecord({
  id: "commission_rule",
  module: "commission",
  class: "main",
  channel: "commission.rule",
  terms: { one: "commissionRule", many: "commissionRule.plural" },
  fields: {
    name: { kind: "text", label: "Ad", required: true, search: true },
    method: {
      kind: "choice",
      label: "Tür",
      required: true,
      default: "percent",
      options: COMMISSION_METHOD_OPTIONS,
    },
    rate: { kind: "number", label: "Oran", scale: "pct2", min: 0 },
    amount: { kind: "number", label: "Tutar", scale: "kurus", min: 0 },
    return_window_days: {
      kind: "integer",
      label: "Geri dönüş penceresi (gün)",
      min: 0,
      max: 3650,
    },
    repair_types: {
      kind: "ref-list",
      label: "Onarım türleri",
      record: "work_order_type",
      display: "name",
      table: "workorder_type",
    },
    services: {
      kind: "ref-list",
      label: "Hizmetler",
      record: "product",
      display: "name",
      table: "product_product",
    },
    employee: {
      kind: "ref",
      label: { term: "employee" },
      record: "employee",
      display: "name",
      table: "employee_staff",
    },
    active: { kind: "boolean", label: "Etkin", default: true },
  },
  title: "name",
  list: {
    columns: [
      { field: "name" },
      { field: "method" },
      { field: "rate" },
      { field: "amount" },
      { field: "employee" },
      { field: "active" },
    ],
    defaultSort: { field: "name", direction: "asc" },
    filters: [{ id: "method", label: "Tür", field: "method", kind: "choice" }],
  },
  import: false,
  export: false,
  print: false,
  permissions: modulePermissions("commission"),
});

export {
  COMMISSION_METHOD_OPTIONS,
  COMMISSION_PERIOD_STATUS_OPTIONS,
  COMMISSION_RULE,
};
