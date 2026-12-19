import { defineRecord } from "@handijitcom/engine-kit";

import { modulePermissions } from "../permissions";

/** Form türü (section 4.2: kabul, saha, bakım, ölçüm, kontrol formu). */
const FORM_KIND_OPTIONS = Object.freeze([
  { value: "intake", label: "Kabul" },
  { value: "field", label: "Saha" },
  { value: "maintenance", label: "Bakım" },
  { value: "measurement", label: "Ölçüm" },
  { value: "gas_refill", label: "Gaz dolumu" },
  { value: "checklist", label: "Kontrol listesi" },
] as const);

/**
 * Form şablonu (`forms.template`): domain-dynamic-form's template. Its fields (sections, kinds,
 * units, limits, options) are edited by the field editor, and a publish makes a revision
 * (`forms.template.publish`); the record shows the latest revision and its first day.
 */
const FORM_TEMPLATE = defineRecord({
  id: "form_template",
  module: "forms",
  class: "main",
  channel: "forms.template",
  terms: { one: "formTemplate", many: "formTemplate.plural" },
  fields: {
    code: { kind: "code", label: "Kod", required: true, search: true },
    name: { kind: "text", label: "Ad", required: true, search: true },
    kind: {
      kind: "choice",
      label: "Tür",
      required: true,
      default: "intake",
      options: FORM_KIND_OPTIONS,
    },
    object_type: { kind: "text", label: { term: "objectType" } },
    work_order_type: { kind: "text", label: "İş emri türü" },
    revision_no: { kind: "integer", label: "Sürüm", readOnly: true },
    effective_from: { kind: "date", label: "Yürürlük", readOnly: true },
  },
  title: "name",
  list: {
    columns: [
      { field: "code" },
      { field: "name" },
      { field: "revision_no", sortable: false },
      { field: "effective_from", sortable: false },
    ],
    defaultSort: { field: "name", direction: "asc" },
    filters: [{ id: "kind", label: "Tür", field: "kind", kind: "choice" }],
  },
  import: false,
  export: false,
  print: false,
  permissions: modulePermissions("forms"),
});

export { FORM_KIND_OPTIONS, FORM_TEMPLATE };
