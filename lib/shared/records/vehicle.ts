import { defineRecord } from "@handijitcom/engine-kit";

import { modulePermissions } from "../permissions";

/**
 * Araç (`vehicle.profile`): domain-vehicle's card on its asset object (plate, chassis number,
 * the inspection and insurance end days of section 2), with its owner. The plate and the chassis
 * number are checked by `vehicle.validate`'s rules (`@handijitcom/tr`, domain-vehicle).
 *
 * TODO(owner): the engine document has no record of its own for the vehicle (section 4.2 lists
 * `asset.object`, section 6.2 maps oto servis's "Araç kartı" to `objects`); this record is the
 * vehicle fields' form until that is decided.
 */
const VEHICLE = defineRecord({
  id: "vehicle",
  module: "vehicle",
  class: "main",
  channel: "vehicle.profile",
  terms: { one: "vehicle", many: "vehicle.plural" },
  fields: {
    plate: { kind: "text", label: "Plaka", required: true, search: true },
    vin: { kind: "text", label: "Şasi no", maxLength: 17, search: true },
    make: { kind: "text", label: "Marka", search: true },
    model: { kind: "text", label: "Model", search: true },
    model_year: {
      kind: "integer",
      label: "Model yılı",
      min: 1900,
      grouping: false,
    },
    color: { kind: "text", label: "Renk" },
    owner: {
      kind: "ref",
      label: { term: "account" },
      record: "account",
      display: "name",
      table: "party_account",
    },
    inspection_due_on: { kind: "date", label: "Muayene bitişi" },
    traffic_insurance_ends_on: {
      kind: "date",
      label: "Trafik sigortası bitişi",
    },
    casco_ends_on: { kind: "date", label: "Kasko bitişi" },
  },
  title: "plate",
  list: {
    columns: [
      { field: "plate" },
      { field: "make" },
      { field: "model" },
      { field: "owner" },
      { field: "inspection_due_on" },
    ],
    defaultSort: { field: "plate", direction: "asc" },
  },
  import: { key: "plate" },
  // The Excel export carries every field the import takes, under the import's headers, so the
  // file a user exports reads back in the import (section 9 S12).
  export: {
    columns: [
      "plate",
      "vin",
      "make",
      "model",
      "model_year",
      "color",
      "owner",
      "inspection_due_on",
      "traffic_insurance_ends_on",
      "casco_ends_on",
    ],
  },
  print: false,
  permissions: modulePermissions("vehicle"),
});

export { VEHICLE };
