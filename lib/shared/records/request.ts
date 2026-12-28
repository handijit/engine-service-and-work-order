import { defineRecord } from "@handijitcom/engine-kit";

import { modulePermissions } from "../permissions";
import { REQUEST_STATUSES, REQUEST_WINDOWS } from "../request";

/** How a call came (section 3.1 `service_request.channel`). */
const REQUEST_CHANNEL_OPTIONS = Object.freeze([
  { value: "phone", label: "Telefon" },
  { value: "walk_in", label: "Dükkâna geldi" },
  { value: "message", label: "Mesaj" },
  { value: "email", label: "E-posta" },
  { value: "field", label: "Sahada" },
  { value: "other", label: "Diğer" },
] as const);

/** A call's statuses as a record's choice (`REQUEST_STATUSES`). */
const REQUEST_STATUS_OPTIONS = Object.freeze(
  Object.entries(REQUEST_STATUSES).map(([value, { label }]) => ({
    value,
    label,
  }))
);

/**
 * Çağrı (`request.request`, screen `calls`, section 4.2 Talep): what a caller asked, by phone or at
 * the counter: who, where, which device, what is wrong, how urgent and when a visit suits; the
 * queue orders the open ones by their priority (domain-sla's score, section 5.2 request). A call
 * is made by `request.create` (its number, its triage, its score) and handled by the request
 * module's operations (Geri aranacak, Randevu bekliyor, Kaybedildi, Servis fişine çevir); the
 * record edits what the caller said.
 */
const REQUEST = defineRecord({
  id: "request",
  module: "request",
  class: "main",
  channel: "request.request",
  terms: { one: "request", many: "request.plural" },
  fields: {
    code: { kind: "text", label: "No", readOnly: true, search: true },
    received_at: { kind: "instant", label: "Alındı", readOnly: true },
    account: {
      kind: "ref",
      label: { term: "account" },
      record: "account",
      display: "name",
      table: "party_account",
    },
    caller_name: {
      kind: "text",
      label: "Ad",
      required: true,
      search: true,
      maxLength: 200,
    },
    phone: { kind: "phone", label: "Telefon", search: true },
    address: { kind: "text", label: "Adres", multiline: true, maxLength: 500 },
    device: { kind: "text", label: { term: "object" }, maxLength: 200 },
    object: {
      kind: "ref",
      label: { term: "object" },
      record: "asset_object",
      display: "code",
      table: "asset_object",
    },
    description: {
      kind: "text",
      label: "Şikâyet",
      required: true,
      multiline: true,
      search: true,
      maxLength: 2000,
    },
    channel: {
      kind: "choice",
      label: "Nasıl geldi",
      required: true,
      default: "phone",
      options: REQUEST_CHANNEL_OPTIONS,
    },
    requested_window: {
      kind: "choice",
      label: "Uygun zaman",
      options: REQUEST_WINDOWS.filter((window) => window.value !== ""),
    },
    status: {
      kind: "choice",
      label: "Durum",
      readOnly: true,
      options: REQUEST_STATUS_OPTIONS,
    },
    callback_due_at: { kind: "instant", label: "Geri arama", readOnly: true },
    lost_reason: { kind: "text", label: "Vazgeçme nedeni", readOnly: true },
  },
  title: "code",
  list: {
    columns: [
      { field: "code" },
      { field: "received_at", priority: 2 },
      { field: "caller_name" },
      { field: "phone", priority: 1 },
      { field: "status" },
    ],
    defaultSort: { field: "received_at", direction: "desc" },
    filters: [
      { id: "status", label: "Durum", field: "status", kind: "choice" },
    ],
  },
  import: false,
  export: false,
  print: false,
  permissions: modulePermissions("request"),
});

export { REQUEST, REQUEST_CHANNEL_OPTIONS };
