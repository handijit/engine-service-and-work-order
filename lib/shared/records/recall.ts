import { defineRecord } from "@handijitcom/engine-kit";

import { modulePermissions } from "../permissions";

/** Why a recall row was made (section 3.1 `service_recall.reason_code`). */
const RECALL_REASON_OPTIONS = Object.freeze([
  { value: "maintenance", label: "Periyodik bakım" },
  { value: "deferred", label: "Ertelenen iş" },
  { value: "renewal", label: "Sözleşme yenileme" },
  { value: "season", label: "Sezon" },
] as const);

/** Where a recall row stands (section 3.1 `service_recall.status`). */
const RECALL_STATUS_OPTIONS = Object.freeze([
  { value: "listed", label: "Listede" },
  { value: "excluded_no_consent", label: "İleti izni yok" },
  { value: "invited", label: "Davet edildi" },
  { value: "booked", label: "Randevu verildi" },
  { value: "converted", label: "İş emri açıldı" },
  { value: "dismissed", label: "Vazgeçildi" },
] as const);

/**
 * Hatırlatma satırı (`recall.recall`, screen `recalls`, section 4.2): a row the scan made from a
 * maintenance plan coming due (domain-asset's forecast, V02/V07) or a deferred line whose day is
 * near (`recall.scan`, section 3.1 `service_recall`). The scan alone opens a row; the screen
 * dismisses one, the invitation and the booking move it (`recall.markInvited`, `.markBooked`), a
 * work order of the object opened after the booking converts it. `consent` is the message add-on's
 * consent register as the scan read it: a row without consent never gets an invitation.
 */
const RECALL = defineRecord({
  id: "recall",
  module: "recall",
  class: "main",
  channel: "recall.recall",
  terms: { one: "recall", many: "recall.plural" },
  fields: {
    account: {
      kind: "ref",
      label: { term: "account" },
      record: "account",
      display: "name",
      table: "party_account",
      readOnly: true,
    },
    object: {
      kind: "ref",
      label: { term: "object" },
      record: "asset_object",
      display: "code",
      table: "asset_object",
      readOnly: true,
    },
    reason: {
      kind: "choice",
      label: "Neden",
      readOnly: true,
      options: RECALL_REASON_OPTIONS,
    },
    title: { kind: "text", label: "Konu", readOnly: true, search: true },
    due_on: { kind: "date", label: "Vade", readOnly: true },
    status: {
      kind: "choice",
      label: "Durum",
      required: true,
      default: "listed",
      options: RECALL_STATUS_OPTIONS,
    },
    consent: { kind: "boolean", label: "İleti izni", readOnly: true },
    phone: { kind: "phone", label: "Telefon", readOnly: true },
    invited_at: { kind: "instant", label: "Davet", readOnly: true },
    appointment: { kind: "text", label: "Randevu", readOnly: true },
    work_order: {
      kind: "ref",
      label: { term: "workOrder" },
      record: "work_order",
      display: "code",
      table: "workorder_work_order",
      readOnly: true,
    },
  },
  title: "title",
  list: {
    columns: [
      { field: "account" },
      { field: "object" },
      { field: "reason" },
      { field: "due_on" },
      { field: "status" },
      { field: "consent" },
    ],
    defaultSort: { field: "due_on", direction: "asc" },
    filters: [
      { id: "reason", label: "Neden", field: "reason", kind: "choice" },
      { id: "status", label: "Durum", field: "status", kind: "choice" },
      { id: "consent", label: "İleti izni", field: "consent", kind: "boolean" },
    ],
  },
  import: false,
  export: false,
  print: false,
  permissions: modulePermissions("recall"),
});

export { RECALL, RECALL_REASON_OPTIONS, RECALL_STATUS_OPTIONS };
