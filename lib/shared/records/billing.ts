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
 * No field of an invoice is a bond (engine-kit's `bond`): domain-commercial-document keeps what
 * follows a final document (links, references) in its ledgers, and the e-document issued for it
 * (its number and ETTN, `e_document_number`, `e_document_uuid`) is recorded through
 * `billing.invoice.eDocument`.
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
    // Whose debt it is of: who it is made out to, unless somebody else was chosen for it.
    payer: {
      kind: "ref",
      label: "Ödeyen",
      record: "account",
      display: "name",
      table: "party_account",
      readOnly: true,
    },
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
      label: "KDV hariç",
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
    e_document_number: { kind: "text", label: "e-Belge no", readOnly: true },
    e_document_uuid: { kind: "text", label: "ETTN", readOnly: true },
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
      { id: "date", label: "Tarih", field: "date", kind: "date-range" },
      {
        id: "account",
        label: { term: "account" },
        field: "account",
        kind: "ref",
      },
      // A work order's invoices (its payers' drafts, the work order screen's billing).
      {
        id: "work-order",
        label: { term: "workOrder" },
        field: "work_order",
        kind: "ref",
      },
    ],
  },
  import: false,
  export: false,
  print: false,
  permissions: modulePermissions("billing"),
});

/** The document types a series numbers in this engine (domain-commercial-document's types). */
const SERIES_TYPE_OPTIONS = Object.freeze([
  { value: "sales_invoice", label: "Satış faturası" },
  { value: "purchase_order", label: "Tedarikçi siparişi" },
  { value: "purchase_dispatch", label: "Mal kabul" },
] as const);

/**
 * Belge serisi (`billing.series`, Settings): a number series of domain-commercial-document (a
 * prefix of three capital letters or digits, GİB's), one default a document type. The sales
 * invoice's `SFT` is a preset the module installs (engine document section 1.1).
 */
const DOCUMENT_SERIES = defineRecord({
  id: "document_series",
  module: "billing",
  class: "main",
  channel: "billing.series",
  terms: { one: "documentSeries", many: "documentSeries.plural" },
  fields: {
    prefix: { kind: "text", label: "Önek", required: true, search: true },
    name: { kind: "text", label: "Ad", required: true, search: true },
    document_type: {
      kind: "choice",
      label: "Belge türü",
      required: true,
      default: "sales_invoice",
      options: SERIES_TYPE_OPTIONS,
    },
    is_default: { kind: "boolean", label: "Varsayılan" },
    is_active: { kind: "boolean", label: "Kullanımda", default: true },
  },
  title: "name",
  list: {
    columns: [
      { field: "prefix" },
      { field: "name" },
      { field: "document_type" },
      { field: "is_default" },
      { field: "is_active" },
    ],
    defaultSort: { field: "prefix", direction: "asc" },
  },
  import: false,
  export: false,
  print: false,
  permissions: {
    read: "service.billing.read",
    write: "service.core.settings.write",
  },
});

/**
 * Kasa (`billing.till`, Settings): a cash register of domain-treasury where collections and
 * deposits go and a cash session is counted. "Kasa" is a preset the module installs
 * (engine document section 1.1); a passive till keeps its history and takes no new money.
 */
const TILL = defineRecord({
  id: "till",
  module: "billing",
  class: "main",
  channel: "billing.till",
  terms: { one: "till", many: "till.plural" },
  fields: {
    name: { kind: "text", label: "Ad", required: true, search: true },
    code: { kind: "code", label: "Kod" },
    is_active: { kind: "boolean", label: "Kullanımda", default: true },
    balance: {
      kind: "number",
      label: "Bakiye",
      scale: "kurus",
      readOnly: true,
    },
  },
  title: "name",
  list: {
    columns: [
      { field: "name" },
      { field: "code" },
      { field: "is_active" },
      { field: "balance", sortable: false },
    ],
    defaultSort: { field: "name", direction: "asc" },
  },
  import: false,
  export: false,
  print: false,
  permissions: {
    read: "service.billing.read",
    write: "service.core.settings.write",
  },
});

export {
  DOCUMENT_SERIES,
  INVOICE,
  INVOICE_STATUS_OPTIONS,
  SERIES_TYPE_OPTIONS,
  TILL,
};
