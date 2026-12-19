import { defineRecord } from "@handijitcom/engine-kit";

import { modulePermissions } from "../permissions";

/** What is kept (section 4.2 Emanet: a sector's tyre set, a device; else goods). */
const SAFEKEEPING_TYPE_OPTIONS = Object.freeze([
  { value: "tire_set", label: "Lastik takımı" },
  { value: "device", label: "Cihaz" },
  { value: "general", label: "Diğer" },
] as const);

/** A tyre set's season (domain-safekeeping `TIRE_SEASONS`). */
const TIRE_SEASON_OPTIONS = Object.freeze([
  { value: "summer", label: "Yaz" },
  { value: "winter", label: "Kış" },
  { value: "all_season", label: "Dört mevsim" },
] as const);

/** Where an item stands (domain-safekeeping `ITEM_STATUSES`). */
const SAFEKEEPING_STATUS_OPTIONS = Object.freeze([
  { value: "received", label: "Rafa konmadı" },
  { value: "stored", label: "Rafta" },
  { value: "out", label: "Teslime hazır" },
  { value: "released", label: "Teslim edildi" },
  { value: "cancelled", label: "İptal" },
] as const);

/**
 * Emanet (`safekeeping.item`, screen `safekeeping` and `uncollected`, section 4.2; the sector
 * names it "Lastik oteli"): domain-safekeeping's item, its label (the next of the series unless
 * the program's own is given), its bin, its owner, its object and its work order, a tyre set's
 * columns. A new one is an intake (`receive`); a hand-back is `safekeeping.release`.
 */
const SAFEKEEPING_ITEM = defineRecord({
  id: "safekeeping_item",
  module: "safekeeping",
  class: "main",
  channel: "safekeeping.item",
  terms: { one: "custody", many: "custody.plural" },
  fields: {
    label: { kind: "text", label: "Etiket", search: true },
    type: {
      kind: "choice",
      label: "Tür",
      required: true,
      default: "tire_set",
      options: SAFEKEEPING_TYPE_OPTIONS,
    },
    account: {
      kind: "ref",
      label: { term: "account" },
      record: "account",
      display: "name",
      table: "party_account",
      required: true,
    },
    object: {
      kind: "ref",
      label: { term: "object" },
      record: "asset_object",
      display: "code",
      table: "asset_object",
    },
    work_order: {
      kind: "ref",
      label: { term: "workOrder" },
      record: "work_order",
      display: "code",
      table: "workorder_work_order",
      readOnly: true,
    },
    description: { kind: "text", label: "Açıklama", search: true },
    pieces: { kind: "integer", label: "Adet", min: 1, max: 99, default: 4 },
    size: { kind: "text", label: "Ebat", search: true },
    brand: { kind: "text", label: "Marka" },
    season: { kind: "choice", label: "Sezon", options: TIRE_SEASON_OPTIONS },
    week_code: { kind: "text", label: "Üretim haftası", maxLength: 4 },
    tread_depth: { kind: "number", label: "Diş derinliği (mm)", scale: "qty4" },
    with_rim: { kind: "boolean", label: "Jantlı" },
    load_index: { kind: "text", label: "Yük endeksi" },
    planned_out: { kind: "date", label: "Planlanan çıkış" },
    bin: { kind: "text", label: "Göz", readOnly: true },
    status: {
      kind: "choice",
      label: "Durum",
      readOnly: true,
      options: SAFEKEEPING_STATUS_OPTIONS,
    },
    received_at: { kind: "instant", label: "Giriş", readOnly: true },
    kept_days: { kind: "integer", label: "Saklama günü", readOnly: true },
    waiting_days: {
      kind: "integer",
      label: "Teslim bekleme günü",
      readOnly: true,
    },
  },
  title: "label",
  list: {
    columns: [
      { field: "label" },
      { field: "account", sortable: false },
      { field: "object", sortable: false },
      { field: "bin", sortable: false },
      { field: "received_at" },
      { field: "kept_days", sortable: false },
      { field: "status" },
    ],
    defaultSort: { field: "received_at", direction: "desc" },
    filters: [
      { id: "status", label: "Durum", field: "status", kind: "choice" },
      { id: "object", label: { term: "object" }, field: "object", kind: "ref" },
    ],
  },
  import: false,
  export: false,
  print: false,
  permissions: modulePermissions("safekeeping"),
});

export {
  SAFEKEEPING_ITEM,
  SAFEKEEPING_STATUS_OPTIONS,
  SAFEKEEPING_TYPE_OPTIONS,
  TIRE_SEASON_OPTIONS,
};
