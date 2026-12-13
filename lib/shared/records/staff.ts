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
 * Personel (`staff.employee`, screen `employees`, section 4.2): domain-employee's staff card over
 * a domain-party contact of its own: the name, the role, the skills, the user it signs in as and
 * whether it works here still (a passive card stays in the history and leaves the suggestions).
 */
const EMPLOYEE = defineRecord({
  id: "employee",
  module: "staff",
  class: "main",
  channel: "staff.employee",
  terms: { one: "employee", many: "employee.plural" },
  fields: {
    name: { kind: "text", label: "Ad soyad", required: true, search: true },
    title: { kind: "text", label: "Rol", search: true },
    phone: { kind: "phone", label: "Telefon" },
    skills: {
      kind: "ref-list",
      label: "Uzmanlıklar",
      record: "skill",
      display: "name",
      table: "employee_skill",
    },
    user: { kind: "text", label: "Kullanıcı" },
    active: { kind: "boolean", label: "Aktif", default: true },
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
    ],
  },
  import: false,
  export: false,
  print: false,
  permissions: modulePermissions("staff"),
});

export { EMPLOYEE, SKILL };
