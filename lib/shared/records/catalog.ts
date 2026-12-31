import { EXEMPTION_FIELD } from "@handijitcom/domain-commercial-document";
import { defineRecord } from "@handijitcom/engine-kit";
import { SYSTEM_UNITS } from "@handijitcom/domain-product";

import { modulePermissions } from "../permissions";

/**
 * Ürün türü (section 4.2: parça, sarf, hizmet, işçilik) as domain-product's kinds `stock`,
 * `consumable`, `service` and `labor` (domain-product 2.2; a service and labour keep no stock).
 */
const PRODUCT_KIND_OPTIONS = Object.freeze([
  { value: "stock", label: { term: "part" } },
  { value: "consumable", label: "Sarf" },
  { value: "service", label: "Hizmet" },
  { value: "labor", label: "İşçilik" },
] as const);

/**
 * Parça kalite sınıfı (section 4.2): domain-product's `PART_QUALITY_CLASSES` and the phone
 * repair's service pack (engine document section 1.1, the telefon tamiri row), which its sector
 * adds to the file's classes (`catalog.qualityClasses`); a program without them never shows the
 * field.
 */
const QUALITY_CLASS_OPTIONS = Object.freeze([
  { value: "original", label: "Orijinal" },
  { value: "service_pack", label: "Servis paketi" },
  { value: "equivalent", label: "Muadil" },
] as const);

/** Seri/lot takibi (section 4.2): domain-product's tracking of a part. */
const TRACKING_OPTIONS = Object.freeze([
  { value: "none", label: "Yok" },
  { value: "lot", label: "Lot (parti)" },
  { value: "serial", label: "Seri no" },
] as const);

/** The shipped units of domain-product, by symbol. */
const UNIT_OPTIONS = Object.freeze(
  SYSTEM_UNITS.map((unit) => ({ value: unit.symbol, label: unit.name }))
);

/**
 * Ürün ve hizmet (`catalog.product`): a domain-product card with one variant (`default`), its
 * sale and purchase prices, its VAT rate and its serial or lot tracking (a serial-tracked part's
 * work order line holds one unit and its stock serial, `parts.serial.assign`; a lot-tracked
 * part short of its lots stops the completion, `BLOCKED`). Its first barcode, OEM no and
 * equivalent no (8.1, the part page), and of its main warehouse the least stock to keep, the shelf
 * and the supplier.
 */
const PRODUCT = defineRecord({
  id: "product",
  module: "catalog",
  class: "main",
  channel: "catalog.product",
  terms: { one: "product", many: "product.plural" },
  fields: {
    // The stock code is the program's (P-000124, ux/oto-servis.md 1.3): made on the first save,
    // never changed; an import may bring its own.
    code: { kind: "code", label: "Stok kodu", search: true },
    name: { kind: "text", label: "Ad", required: true, search: true },
    kind: {
      kind: "choice",
      label: "Tür",
      required: true,
      default: "stock",
      options: PRODUCT_KIND_OPTIONS,
    },
    unit: {
      kind: "choice",
      label: "Birim",
      required: true,
      default: "adet",
      options: UNIT_OPTIONS,
    },
    sale_price: {
      kind: "number",
      label: "Satış fiyatı (KDV dahil)",
      scale: "price4",
      min: 0,
    },
    purchase_price: {
      kind: "number",
      label: "Alış fiyatı (KDV hariç)",
      scale: "price4",
      min: 0,
    },
    vat_rate: {
      kind: "number",
      label: "KDV oranı",
      // Empty takes the group's, else Ayarlar › Firma's; 0 is a rate.
      scale: "pct2",
      min: 0,
      max: 10_000,
    },
    // Why its own rate is 0 %, as an invoice has to say it.
    exemption: EXEMPTION_FIELD,
    brand: { kind: "text", label: "Marka", search: true },
    tracking: {
      kind: "choice",
      label: "Seri/lot takibi",
      required: true,
      default: "none",
      options: TRACKING_OPTIONS,
    },
    quality_class: {
      kind: "choice",
      label: { term: "part.quality" },
      options: QUALITY_CLASS_OPTIONS,
    },
    support_days: {
      kind: "integer",
      label: "Destek süresi (gün)",
      min: 0,
      max: 36_500,
    },
    // The part page's codes (ux/oto-servis.md 1.3, engine 8.1).
    barcode: { kind: "code", label: "Barkod" },
    oem_code: { kind: "code", label: { term: "part.maker" } },
    equivalent_code: { kind: "code", label: "Muadil no" },
    // Written with a new card only: what is on the shelf already. Read, it is the stock on hand.
    opening_stock: {
      kind: "number",
      label: "Elinizde kaç adet var",
      scale: "qty4",
      min: 0,
    },
    // Under it the part is on "Azalan parça"; the stock settings of its main warehouse keep it.
    min_stock: { kind: "number", label: "En az stok", scale: "qty4", min: 0 },
    // Where it stands; a new one is made.
    shelf: { kind: "text", label: "Raf yeri", maxLength: 40 },
    // Whom "Sipariş ver" suggests.
    supplier: {
      kind: "ref",
      label: "Tedarikçi",
      record: "account",
      display: "name",
      table: "party_account",
    },
    // The program's own: a stocked part without a purchase price, or whose stock on hand was
    // entered without one (its average cost is 0).
    cost_missing: {
      kind: "boolean",
      label: "Alış fiyatı eksik",
      readOnly: true,
    },
    // The program's own: less on hand than the least the shop wants of it.
    low_stock: {
      kind: "boolean",
      label: { term: "part.low" },
      readOnly: true,
    },
  },
  title: "name",
  list: {
    columns: [
      { field: "code" },
      { field: "name" },
      { field: "sale_price", sortable: false },
    ],
    defaultSort: { field: "name", direction: "asc" },
    // The screens list parts only (ux/oto-servis.md 1.3); the filter stays for a list that asks.
    filters: [
      { id: "kind", label: "Tür", field: "kind", kind: "choice" },
      {
        id: "cost-missing",
        label: "Alış fiyatı eksik",
        field: "cost_missing",
        kind: "boolean",
      },
      {
        id: "low-stock",
        label: { term: "part.low" },
        field: "low_stock",
        kind: "boolean",
      },
    ],
  },
  // A file exported before the label said "KDV hariç" still finds its column.
  import: {
    key: "code",
    headers: {
      purchase_price: ["Alış fiyatı"],
      // As a file exported before the program's word for the part names them.
      quality_class: ["Parça kalite sınıfı"],
      oem_code: ["OEM / üretici parça no"],
    },
  },
  // The Excel export carries every field the import takes, under the import's headers, so the
  // file a user exports reads back in the import (section 9 S12).
  export: {
    columns: [
      "code",
      "name",
      "kind",
      "unit",
      "sale_price",
      "purchase_price",
      "vat_rate",
      "exemption",
      "brand",
      "tracking",
      "quality_class",
      "support_days",
      "barcode",
      "oem_code",
      "equivalent_code",
      "opening_stock",
      "min_stock",
      "shelf",
      "supplier",
    ],
  },
  print: false,
  permissions: modulePermissions("catalog"),
});

/** Marka (`catalog.brand`): `service_brand` (section 3.1). */
const BRAND = defineRecord({
  id: "brand",
  module: "catalog",
  class: "main",
  channel: "catalog.brand",
  terms: { one: "brand", many: "brand.plural" },
  fields: {
    name: { kind: "text", label: "Ad", required: true, search: true },
    warranty_months: {
      kind: "integer",
      label: "Garanti süresi (ay)",
      help: "Kanuni süre en az 24 ay (6502 m.56).",
      required: true,
      default: 24,
      min: 0,
      max: 240,
    },

    visit_fee_text: {
      kind: "text",
      label: "Ziyaret ücreti metni",
      multiline: true,
    },
    account: {
      kind: "ref",
      label: "Güvence işlerini ödeyen firma",
      record: "account",
      display: "name",
      table: "party_account",
    },
    active: { kind: "boolean", label: "Etkin", default: true },
  },
  title: "name",
  list: {
    columns: [
      { field: "name" },
      { field: "warranty_months" },
      { field: "active" },
    ],
    defaultSort: { field: "name", direction: "asc" },
    filters: [
      { id: "active", label: "Etkin", field: "active", kind: "boolean" },
    ],
  },
  import: false,
  export: false,
  print: false,
  permissions: modulePermissions("catalog"),
});

/** Arıza kodu (`catalog.faultCode`): `service_fault_code`; one cause a line. */
const FAULT_CODE = defineRecord({
  id: "fault_code",
  module: "catalog",
  class: "main",
  channel: "catalog.fault-code",
  terms: { one: "faultCode", many: "faultCode.plural" },
  fields: {
    brand: {
      kind: "ref",
      label: { term: "brand" },
      record: "brand",
      display: "name",
      table: "service_brand",
    },
    object_type_code: { kind: "text", label: { term: "objectType" } },
    code: { kind: "text", label: "Kod", required: true, search: true },
    description: {
      kind: "text",
      label: "Açıklama",
      required: true,
      search: true,
    },
    causes: {
      kind: "text",
      label: "Olası nedenler",
      multiline: true,
      help: "Her satıra bir neden yazın.",
    },
  },
  title: "code",
  list: {
    columns: [{ field: "brand" }, { field: "code" }, { field: "description" }],
    defaultSort: { field: "code", direction: "asc" },
    filters: [
      { id: "brand", label: { term: "brand" }, field: "brand", kind: "ref" },
    ],
  },
  import: false,
  export: false,
  print: false,
  permissions: modulePermissions("catalog"),
});

export {
  BRAND,
  FAULT_CODE,
  PRODUCT,
  PRODUCT_KIND_OPTIONS,
  QUALITY_CLASS_OPTIONS,
  TRACKING_OPTIONS,
  UNIT_OPTIONS,
};
