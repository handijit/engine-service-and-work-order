import { defineRecord } from "@handijitcom/engine-kit";

import { modulePermissions } from "../permissions";

/** A device taken in without its number (domain-asset reads the words back as none). */
const NO_OBJECT_CODE = "Seri no yok";

/** domain-asset's meter units, as the type's choice. */
const METER_UNIT_OPTIONS = Object.freeze([
  { value: "km", label: "Kilometre" },
  { value: "hour", label: "Çalışma saati" },
  { value: "reading", label: "Sayaç okuması" },
] as const);

/**
 * Nesne türü (`asset.type`, engine document section 4.2): domain-asset's object type. A sector
 * package installs its types (section 8, `assetTypes`); the field schema (sürümlü alan şeması)
 * is the type's custom fields, edited on the settings screen.
 */
const ASSET_TYPE = defineRecord({
  id: "asset_type",
  module: "asset",
  class: "main",
  channel: "asset.type",
  terms: { one: "objectType", many: "objectType.plural" },
  fields: {
    code: { kind: "code", label: "Kod", required: true, search: true },
    name: { kind: "text", label: "Ad", required: true, search: true },
    identity_label: {
      kind: "text",
      label: "Kimlik alanının adı",
      required: true,
      default: "Kimlik no",
    },
    second_label: { kind: "text", label: "İkinci kimliğin adı" },
    meter_unit: {
      kind: "choice",
      label: "Sayaç birimi",
      options: METER_UNIT_OPTIONS,
    },
  },
  title: "name",
  list: {
    columns: [{ field: "code" }, { field: "name" }, { field: "meter_unit" }],
    defaultSort: { field: "name", direction: "asc" },
  },
  import: false,
  export: false,
  print: false,
  permissions: modulePermissions("asset"),
});

/** Nesne durumu (hizmette, arızalı, hurda): domain-asset's `active`, `faulty`, `retired`. */
const OBJECT_STATUS_OPTIONS = Object.freeze([
  { value: "active", label: "Hizmette" },
  { value: "faulty", label: "Arızalı" },
  { value: "retired", label: "Hurda" },
] as const);

/**
 * Nesne (`asset.object`): domain-asset's object with its owner (`asset_ownership`, role owner,
 * the party an account). The identity rule of the type (a plate, a chassis number) is the type's;
 * a vehicle's own fields are the `vehicle` module's record. The sector's
 * fields of a device (marka, model, seri no) are its type's own (`asset.device.save`).
 */
const ASSET_OBJECT = defineRecord({
  id: "asset_object",
  module: "asset",
  class: "main",
  channel: "asset.object",
  terms: { one: "object", many: "object.plural" },
  fields: {
    type: {
      kind: "ref",
      label: { term: "objectType" },
      record: "asset_type",
      display: "name",
      table: "asset_type",
      required: true,
    },
    code: { kind: "text", label: "Kimlik no", search: true },
    second_code: { kind: "text", label: "İkinci kimlik", search: true },
    name: { kind: "text", label: "Ad", search: true },
    status: {
      kind: "choice",
      label: "Durum",
      required: true,
      default: "active",
      options: OBJECT_STATUS_OPTIONS,
    },
    owner: {
      kind: "ref",
      label: { term: "account" },
      record: "account",
      display: "name",
      table: "party_account",
    },
    in_service_on: { kind: "date", label: "Kurulum tarihi" },
    warranty_ends_on: { kind: "date", label: "Garanti bitişi" },
    label_code: { kind: "text", label: "Etiket kodu", readOnly: true },
    note: { kind: "text", label: "Konum notu", multiline: true },
    parent: {
      kind: "ref",
      label: "Üst nesne",
      record: "asset_object",
      display: "code",
      table: "asset_object",
    },
  },
  title: "code",
  children: [
    { record: "asset_plan", via: "object", label: { term: "plan.plural" } },
  ],
  list: {
    columns: [
      { field: "code" },
      { field: "type" },
      { field: "owner" },
      { field: "status" },
    ],
    defaultSort: { field: "code", direction: "asc" },
    filters: [
      { id: "type", label: { term: "objectType" }, field: "type", kind: "ref" },
      { id: "status", label: "Durum", field: "status", kind: "choice" },
    ],
  },
  import: { key: "code" },
  // Every field the import takes, under the import's headers: the file reads back in the import.
  export: {
    columns: [
      "type",
      "code",
      "second_code",
      "name",
      "status",
      "owner",
      "in_service_on",
      "warranty_ends_on",
      "note",
      "parent",
    ],
  },
  print: false,
  permissions: modulePermissions("asset"),
});

/** The calendar interval's unit of a plan rule. */
const INTERVAL_UNIT_OPTIONS = Object.freeze([
  { value: "month", label: "Ay" },
  { value: "day", label: "Gün" },
] as const);

/**
 * Plan kuralı (`asset.plan`): domain-asset's plan rule on an object, due by the calendar or the
 * meter, whichever comes first (section 5.2 asset). The next day is derived (`plans.get`).
 */
const ASSET_PLAN = defineRecord({
  id: "asset_plan",
  module: "asset",
  class: "main",
  channel: "asset.plan",
  terms: { one: "plan", many: "plan.plural" },
  fields: {
    object: {
      kind: "ref",
      label: { term: "object" },
      record: "asset_object",
      display: "code",
      table: "asset_object",
      required: true,
    },
    name: { kind: "text", label: "İş türü", required: true, search: true },
    interval_unit: {
      kind: "choice",
      label: "Aralık birimi",
      options: INTERVAL_UNIT_OPTIONS,
    },
    interval_every: { kind: "integer", label: "Aralık", min: 1 },
    meter_every: { kind: "integer", label: "Sayaç aralığı", min: 1 },
    start_on: { kind: "date", label: "Son tarih" },
    start_meter: { kind: "integer", label: "Son sayaç", min: 0 },
    reminder_days: {
      kind: "integer",
      label: "Hatırlatma (gün önce)",
      required: true,
      default: 15,
      min: 0,
    },
    active: { kind: "boolean", label: "Etkin", default: true },
    due_on: { kind: "date", label: "Sonraki tarih", readOnly: true },
    days_left: { kind: "integer", label: "Kalan gün", readOnly: true },
  },
  title: "name",
  list: {
    columns: [
      { field: "object" },
      { field: "name" },
      { field: "due_on", sortable: false },
      { field: "days_left", sortable: false },
    ],
    defaultSort: { field: "name", direction: "asc" },
    filters: [
      { id: "object", label: { term: "object" }, field: "object", kind: "ref" },
    ],
  },
  import: false,
  export: false,
  print: false,
  permissions: modulePermissions("asset"),
});

export {
  NO_OBJECT_CODE,
  ASSET_OBJECT,
  ASSET_PLAN,
  ASSET_TYPE,
  INTERVAL_UNIT_OPTIONS,
  METER_UNIT_OPTIONS,
  OBJECT_STATUS_OPTIONS,
};
