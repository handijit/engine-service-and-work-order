import { defineRecord } from "@handijitcom/engine-kit";

import { modulePermissions } from "../permissions";
import { INVOICE_STATUS_OPTIONS } from "./billing";

/** A part wait's state (section 3.1 `service_part_wait.status`). */
const PART_WAIT_STATUS_OPTIONS = Object.freeze([
  { value: "to_order", label: "Sipariş edilecek" },
  { value: "ordered", label: "Sipariş verildi" },
  { value: "in_transit", label: "Yolda" },
  { value: "arrived", label: "Geldi" },
  { value: "cancelled", label: "İptal" },
] as const);

/**
 * Parça bekleme (`parts.wait`, screen `parts-waiting`): a work order line waiting for its part
 * (section 3.1 `service_part_wait`, one a line among live rows). A purchase order's draft opens
 * it as ordered, `parts.wait.update` opens it for a line by hand; a goods receipt marks it
 * arrived. The state, its reason, the expected day and the supplier change through the record
 * as through `parts.wait.update` (event `parts.wait.changed`); a wait is opened by its line itself
 * (a part without its stock), so the screen starts none. Its line's id rides on the row (`line`)
 * for the save, never shown.
 */
const PART_WAIT = defineRecord({
  id: "part_wait",
  module: "parts",
  class: "main",
  channel: "parts.wait",
  terms: { one: "partWait", many: "partWait.plural" },
  fields: {
    work_order: {
      kind: "ref",
      label: { term: "workOrder" },
      record: "work_order",
      display: "code",
      table: "workorder_work_order",
      readOnly: true,
    },
    description: {
      kind: "text",
      label: "Parça",
      readOnly: true,
      search: true,
    },
    supplier: {
      kind: "ref",
      label: "Tedarikçi",
      record: "account",
      display: "name",
      table: "party_account",
    },
    status: {
      kind: "choice",
      label: "Durum",
      required: true,
      default: "to_order",
      options: PART_WAIT_STATUS_OPTIONS,
    },
    wait_reason: { kind: "text", label: "Bekleme nedeni" },
    expected_on: { kind: "date", label: "Beklenen gün" },
    purchase_order: {
      kind: "ref",
      label: { term: "purchaseOrder" },
      record: "purchase_order",
      display: "number",
      table: "commercialdocument_document",
      readOnly: true,
    },
    arrived_at: { kind: "instant", label: "Geliş", readOnly: true },
  },
  title: "description",
  list: {
    columns: [
      { field: "work_order" },
      { field: "description" },
      { field: "supplier" },
      { field: "status" },
      { field: "expected_on" },
    ],
    defaultSort: { field: "expected_on", direction: "asc" },
    filters: [
      { id: "status", label: "Durum", field: "status", kind: "choice" },
      { id: "supplier", label: "Tedarikçi", field: "supplier", kind: "ref" },
    ],
  },
  import: false,
  export: false,
  print: false,
  permissions: modulePermissions("parts"),
});

/**
 * Tedarikçi siparişi (`parts.purchase-order`, screen `purchase-orders`): domain-commercial-
 * document's purchase order, drafted per supplier by `parts.purchaseOrder.draft`, made final by
 * `parts.purchaseOrder.issue` and received by `parts.receive`. A draft's day, delivery day and
 * note change through the record; its lines come from the work order lines and the cards.
 */
const PURCHASE_ORDER = defineRecord({
  id: "purchase_order",
  module: "parts",
  class: "document",
  final: "finalized_at",
  channel: "parts.purchase-order",
  terms: { one: "purchaseOrder", many: "purchaseOrder.plural" },
  fields: {
    number: { kind: "text", label: "No", readOnly: true },
    date: { kind: "date", label: "Tarih", required: true },
    delivery_date: { kind: "date", label: "Teslim günü" },
    account: {
      kind: "ref",
      label: "Tedarikçi",
      record: "account",
      display: "name",
      table: "party_account",
      readOnly: true,
    },
    party_name: { kind: "text", label: "Ünvan", readOnly: true, search: true },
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
      label: "Toplam",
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
    ],
    defaultSort: { field: "date", direction: "desc" },
    filters: [
      { id: "status", label: "Durum", field: "status", kind: "choice" },
      { id: "account", label: "Tedarikçi", field: "account", kind: "ref" },
    ],
  },
  import: false,
  export: false,
  print: false,
  permissions: modulePermissions("parts"),
});

export { PART_WAIT, PART_WAIT_STATUS_OPTIONS, PURCHASE_ORDER };
