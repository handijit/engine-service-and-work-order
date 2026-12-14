import { defineRecord } from "@handijitcom/engine-kit";

import { modulePermissions } from "../permissions";

/** Where a complaint came from (section 3.1 `service_complaint.source`). */
const COMPLAINT_SOURCE_OPTIONS = Object.freeze([
  { value: "call", label: "Arama" },
  { value: "low_score", label: "Düşük puan" },
  { value: "walk_in", label: "Gelen müşteri" },
  { value: "message", label: "Mesaj" },
] as const);

/**
 * Şikâyet (`feedback.complaint`, screen `feedback`, section 4.2): a customer's complaint about a
 * work order or the service (section 3.1 `service_complaint`). A new one opens its task to the one
 * responsible (`feedback.complaint.open`'s work); it closes only with its resolution
 * (`feedback.complaint.close`), which also closes the task with that note.
 */
const COMPLAINT = defineRecord({
  id: "complaint",
  module: "feedback",
  class: "main",
  channel: "feedback.complaint",
  terms: { one: "complaint", many: "complaint.plural" },
  fields: {
    account: {
      kind: "ref",
      label: { term: "account" },
      record: "account",
      display: "name",
      table: "party_account",
      required: true,
    },
    work_order: {
      kind: "ref",
      label: { term: "workOrder" },
      record: "work_order",
      display: "code",
      table: "workorder_work_order",
    },
    source: {
      kind: "choice",
      label: "Kaynak",
      required: true,
      default: "call",
      options: COMPLAINT_SOURCE_OPTIONS,
    },
    description: {
      kind: "text",
      label: "Açıklama",
      required: true,
      multiline: true,
      search: true,
    },
    assignee: { kind: "text", label: "Sorumlu" },
    opened_at: { kind: "instant", label: "Açılış", readOnly: true },
    closed_at: { kind: "instant", label: "Kapanış", readOnly: true },
    resolution: {
      kind: "text",
      label: "Çözüm",
      multiline: true,
      readOnly: true,
    },
    open: { kind: "boolean", label: "Açık", readOnly: true },
  },
  title: "description",
  list: {
    columns: [
      { field: "description" },
      { field: "account" },
      { field: "work_order" },
      { field: "source" },
      { field: "opened_at" },
      { field: "assignee" },
      { field: "closed_at" },
    ],
    defaultSort: { field: "opened_at", direction: "desc" },
    filters: [
      { id: "open", label: "Açık", field: "open", kind: "boolean" },
      { id: "source", label: "Kaynak", field: "source", kind: "choice" },
    ],
  },
  import: false,
  export: false,
  print: false,
  permissions: modulePermissions("feedback"),
});

export { COMPLAINT, COMPLAINT_SOURCE_OPTIONS };
