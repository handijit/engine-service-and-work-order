import { defineRecord } from "@handijitcom/engine-kit";
import { SYSTEM_UNITS } from "@handijitcom/domain-product";

import { modulePermissions } from "../permissions";

/**
 * Ürün türü (section 4.2: parça, sarf, hizmet, işçilik) as domain-product's kinds `stock`,
 * `consumable` and `service`; a labour card is a service card (FAZ4 section 8).
 */
const PRODUCT_KIND_OPTIONS = Object.freeze([
  { value: "stock", label: "Parça" },
  { value: "consumable", label: "Sarf" },
  { value: "service", label: "Hizmet ve işçilik" },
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
 * part short of its lots stops the completion, `BLOCKED`). Barcodes, supplier codes and the
 * critical level come with the screens that use them.
 */
const PRODUCT = defineRecord({
  id: "product",
  module: "catalog",
  class: "main",
  channel: "catalog.product",
  terms: { one: "product", many: "product.plural" },
  fields: {
    code: { kind: "code", label: "Kod", required: true, search: true },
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
      label: "Satış fiyatı",
      scale: "price4",
      min: 0,
    },
    purchase_price: {
      kind: "number",
      label: "Alış fiyatı",
      scale: "price4",
      min: 0,
    },
    vat_rate: {
      kind: "number",
      label: "KDV oranı",
      scale: "pct2",
      required: true,
      default: 2000,
      min: 0,
      max: 10_000,
    },
    brand: { kind: "text", label: "Marka", search: true },
    tracking: {
      kind: "choice",
      label: "Seri/lot takibi",
      required: true,
      default: "none",
      options: TRACKING_OPTIONS,
    },
  },
  title: "name",
  list: {
    columns: [
      { field: "code" },
      { field: "name" },
      { field: "kind" },
      { field: "sale_price", sortable: false },
    ],
    defaultSort: { field: "name", direction: "asc" },
    filters: [{ id: "kind", label: "Tür", field: "kind", kind: "choice" }],
  },
  import: false,
  export: false,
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
      label: "Güvence süresi (ay)",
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
      label: "Hakediş carisi",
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
  TRACKING_OPTIONS,
  UNIT_OPTIONS,
};
