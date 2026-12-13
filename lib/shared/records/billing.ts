import { defineRecord } from "@handijitcom/engine-kit";

import { modulePermissions } from "../permissions";

/** A document's state (domain-commercial-document), as the invoice list shows it. */
const INVOICE_STATUS_OPTIONS = Object.freeze([
  { value: "draft", label: "Taslak" },
  { value: "needs_fix", label: "Düzeltilecek" },
  { value: "pending_approval", label: "Onay bekliyor" },
  { value: "approved", label: "Onaylandı" },
  { value: "final", label: "Kesinleşti" },
  { value: "closed", label: "Kapandı" },
  { value: "cancelled", label: "İptal" },
  { value: "rejected", label: "Reddedildi" },
] as const);

/**
 * Fatura (`billing.invoice`, screen `invoices`): a sales invoice of domain-commercial-document,
 * a document (ORTAK section 2, class B) made final by `billing.invoice.issue`. A draft's day,
 * due day and note change through the record; its lines come from the work order
 * (`billing.invoice.fromWorkOrder`); the amounts are the package's.
 *
 * TODO(owner): no field of an invoice is a bond (engine-kit's `bond`): domain-commercial-document
 * keeps what follows a final document (links, references, the integrator's number) in its
 * ledgers, and the documents name no field a user changes on a final invoice.
 */
const INVOICE = defineRecord({
  id: "invoice",
  module: "billing",
  class: "document",
  final: "finalized_at",
  channel: "billing.invoice",
  terms: { one: "invoice", many: "invoice.plural" },
  fields: {
    number: { kind: "text", label: "No", readOnly: true },
    date: { kind: "date", label: "Tarih", required: true },
    due_date: { kind: "date", label: "Vade" },
    account: {
      kind: "ref",
      label: { term: "account" },
      record: "account",
      display: "name",
      table: "party_account",
      readOnly: true,
    },
    party_name: { kind: "text", label: "Ünvan", readOnly: true, search: true },
    work_order: {
      kind: "ref",
      label: { term: "workOrder" },
      record: "work_order",
      display: "code",
      table: "workorder_work_order",
      readOnly: true,
    },
    status: {
      kind: "choice",
      label: "Durum",
      readOnly: true,
      options: INVOICE_STATUS_OPTIONS,
    },
    subtotal: {
      kind: "number",
      label: "Matrah",
      scale: "kurus",
      readOnly: true,
    },
    vat_total: { kind: "number", label: "KDV", scale: "kurus", readOnly: true },
    payable: {
      kind: "number",
      label: "Ödenecek",
      scale: "kurus",
      readOnly: true,
    },
    open_amount: {
      kind: "number",
      label: "Kalan",
      scale: "kurus",
      readOnly: true,
    },
    note: { kind: "text", label: "Not", multiline: true },
    finalized_at: { kind: "instant", label: "Kesinleşme", readOnly: true },
  },
  title: "number",
  list: {
    columns: [
      { field: "number" },
      { field: "date" },
      { field: "party_name" },
      { field: "status" },
      { field: "payable", sortable: false },
      { field: "open_amount", sortable: false },
    ],
    defaultSort: { field: "date", direction: "desc" },
    filters: [
      { id: "status", label: "Durum", field: "status", kind: "choice" },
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
  permissions: modulePermissions("billing"),
});

export { INVOICE, INVOICE_STATUS_OPTIONS };
