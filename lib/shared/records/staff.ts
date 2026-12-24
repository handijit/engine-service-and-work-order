import { defineRecord } from "@handijitcom/engine-kit";

import { modulePermissions } from "../permissions";

/**
 * Uzmanlık (`staff.skill`, a Settings list): domain-employee's skill or qualification, which a
 * staff card and a resource name and the planning's suggestion matches by its code.
 */
const SKILL = defineRecord({
  id: "skill",
  module: "staff",
  class: "main",
  channel: "staff.skill",
  terms: { one: "skill", many: "skill.plural" },
  fields: {
    code: { kind: "code", label: "Kod", required: true, search: true },
    name: { kind: "text", label: "Ad", required: true, search: true },
  },
  title: "name",
  list: {
    columns: [{ field: "code" }, { field: "name" }],
    defaultSort: { field: "name", direction: "asc" },
    filters: [],
  },
  import: false,
  export: false,
  print: false,
  permissions: modulePermissions("staff"),
});

/**
 * Personel (`staff.employee`, the Personel page's Bilgiler and Düzenle, section 4.2):
 * domain-employee's staff card over a domain-party contact of its own: the name, the title
 * (görev), the day of joining (the salary is owed from its month), the skills, the user it signs
 * in as and whether it works here still (a card that leaves stays in the history, under
 * Ayrılanlar, and leaves the suggestions).
 */
const EMPLOYEE = defineRecord({
  id: "employee",
  module: "staff",
  class: "main",
  channel: "staff.employee",
  terms: { one: "employee", many: "employee.plural" },
  fields: {
    name: { kind: "text", label: "Ad soyad", required: true, search: true },
    title: { kind: "text", label: "Görev", search: true },
    phone: { kind: "phone", label: "Telefon" },
    hired_on: { kind: "date", label: "İşe giriş" },
    skills: {
      kind: "ref-list",
      label: "Uzmanlıklar",
      record: "skill",
      display: "name",
      table: "employee_skill",
    },
    user: { kind: "text", label: "Kullanıcı" },
    active: { kind: "boolean", label: "Çalışıyor", default: true },
  },
  title: "name",
  list: {
    columns: [
      { field: "name" },
      { field: "title" },
      { field: "skills", sortable: false },
      { field: "active" },
    ],
    defaultSort: { field: "name", direction: "asc" },
    filters: [
      { id: "skills", label: "Uzmanlık", field: "skills", kind: "ref" },
      { id: "active", label: "Çalışıyor", field: "active", kind: "boolean" },
    ],
  },
  import: false,
  export: false,
  print: false,
  permissions: modulePermissions("staff"),
});

export { EMPLOYEE, SKILL };
