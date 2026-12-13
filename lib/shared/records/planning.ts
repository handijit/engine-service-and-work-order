import { defineRecord } from "@handijitcom/engine-kit";

import { modulePermissions } from "../permissions";

/** A resource's kind (section 4.2 Kaynak). */
const RESOURCE_KIND_OPTIONS = Object.freeze([
  { value: "technician", label: "Teknisyen" },
  { value: "team", label: "Ekip" },
  { value: "vehicle", label: "Araç" },
  { value: "lift", label: "Lift" },
] as const);

/** A resource's state: a broken one leaves the suggestions (V15). */
const RESOURCE_STATUS_OPTIONS = Object.freeze([
  { value: "in_service", label: "Hizmette" },
  { value: "broken", label: "Arızalı" },
] as const);

/** An appointment's state (domain-scheduling). */
const APPOINTMENT_STATUS_OPTIONS = Object.freeze([
  { value: "booked", label: "Randevulu" },
  { value: "arrived", label: "Geldi" },
  { value: "done", label: "Tamamlandı" },
  { value: "no_show", label: "Gelmedi" },
  { value: "cancelled", label: "İptal" },
] as const);

/**
 * Kaynak (`planning.resource`, section 4.2; the sector names it "Lift / Usta"): domain-
 * scheduling's resource. A technician is a staff member's (`employee`), the planning's
 * suggestion matches its skills; the daily capacity bounds the day plan.
 */
const RESOURCE = defineRecord({
  id: "resource",
  module: "planning",
  class: "main",
  channel: "planning.resource",
  terms: { one: "resource", many: "resource.plural" },
  fields: {
    name: { kind: "text", label: "Ad", required: true, search: true },
    kind: {
      kind: "choice",
      label: "Tür",
      required: true,
      default: "lift",
      options: RESOURCE_KIND_OPTIONS,
    },
    employee: {
      kind: "ref",
      label: { term: "employee" },
      record: "employee",
      display: "name",
      table: "employee_staff",
    },
    skills: {
      kind: "ref-list",
      label: "Uzmanlıklar",
      record: "skill",
      display: "name",
      table: "employee_skill",
    },
    daily_capacity_min: {
      kind: "integer",
      label: "Günlük kapasite (dk)",
      min: 0,
      max: 1440,
    },
    phone: { kind: "phone", label: "Telefon" },
    status: {
      kind: "choice",
      label: "Durum",
      required: true,
      default: "in_service",
      options: RESOURCE_STATUS_OPTIONS,
    },
  },
  title: "name",
  list: {
    columns: [
      { field: "name" },
      { field: "kind" },
      { field: "daily_capacity_min" },
      { field: "status" },
    ],
    defaultSort: { field: "name", direction: "asc" },
    filters: [
      { id: "kind", label: "Tür", field: "kind", kind: "choice" },
      { id: "status", label: "Durum", field: "status", kind: "choice" },
    ],
  },
  import: false,
  export: false,
  print: false,
  permissions: modulePermissions("planning"),
});

/**
 * Randevu (`planning.appointment`, section 4.2): domain-scheduling's appointment in wall-clock
 * time on one or more resources, checked on each (V20: `CONFLICT`); a reason lets it through and
 * is kept. It is cancelled with `planning.appointment.cancel`.
 */
const APPOINTMENT = defineRecord({
  id: "appointment",
  module: "planning",
  class: "main",
  channel: "planning.appointment",
  terms: { one: "appointment", many: "appointment.plural" },
  fields: {
    starts_at: { kind: "wall-time", label: "Başlangıç", required: true },
    ends_at: { kind: "wall-time", label: "Bitiş", required: true },
    resources: {
      kind: "ref-list",
      label: { term: "resource.plural" },
      record: "resource",
      display: "name",
      table: "scheduling_resource",
    },
    account: {
      kind: "ref",
      label: { term: "account" },
      record: "account",
      display: "name",
      table: "party_account",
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
    },
    title: { kind: "text", label: "Başlık", search: true },
    note: { kind: "text", label: "Not", multiline: true },
    override_reason: { kind: "text", label: "Zorlama gerekçesi" },
    status: {
      kind: "choice",
      label: "Durum",
      readOnly: true,
      options: APPOINTMENT_STATUS_OPTIONS,
    },
  },
  title: "title",
  list: {
    columns: [
      { field: "starts_at" },
      { field: "title" },
      { field: "resources", sortable: false },
      { field: "account", sortable: false },
      { field: "status" },
    ],
    defaultSort: { field: "starts_at", direction: "asc" },
    filters: [
      {
        id: "resource",
        label: { term: "resource" },
        field: "resources",
        kind: "ref",
      },
      { id: "status", label: "Durum", field: "status", kind: "choice" },
    ],
  },
  import: false,
  export: false,
  print: false,
  permissions: modulePermissions("planning"),
});

export {
  APPOINTMENT,
  APPOINTMENT_STATUS_OPTIONS,
  RESOURCE,
  RESOURCE_KIND_OPTIONS,
  RESOURCE_STATUS_OPTIONS,
};
