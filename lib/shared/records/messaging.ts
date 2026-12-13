import { defineRecord } from "@handijitcom/engine-kit";

import { modulePermissions } from "../permissions";

/**
 * A template's channel (domain-communication's `sms` and `email`).
 *
 * TODO(owner): a WhatsApp template needs the provider's template name and language
 * (domain-communication's `whatsapp` spec), which come with the message add-on; the documents
 * do not say where a user writes them.
 */
const MESSAGE_CHANNEL_OPTIONS = Object.freeze([
  { value: "sms", label: "SMS" },
  { value: "email", label: "E-posta" },
] as const);

/**
 * Mesaj şablonu (`messaging.template`): domain-communication's template. Without the message
 * add-on it is a ready text the user copies or prints (`messaging.compose`). The trigger a
 * template answers comes with the triggers (FAZ4 M4).
 */
const MESSAGE_TEMPLATE = defineRecord({
  id: "message_template",
  module: "messaging",
  class: "main",
  channel: "messaging.template",
  terms: { one: "messageTemplate", many: "messageTemplate.plural" },
  fields: {
    code: { kind: "code", label: "Kod", required: true, search: true },
    name: { kind: "text", label: "Ad", required: true, search: true },
    channel: {
      kind: "choice",
      label: "Kanal",
      required: true,
      default: "sms",
      options: MESSAGE_CHANNEL_OPTIONS,
    },
    subject: { kind: "text", label: "Konu (e-posta)" },
    body: { kind: "text", label: "Metin", required: true, multiline: true },
    commercial: {
      kind: "boolean",
      label: "Ticari ileti",
      required: true,
      default: false,
      help: "Ticari ileti yalnız izni olan alıcıya gider.",
    },
  },
  title: "name",
  list: {
    columns: [
      { field: "code" },
      { field: "name" },
      { field: "channel" },
      { field: "commercial" },
    ],
    defaultSort: { field: "code", direction: "asc" },
    filters: [
      { id: "channel", label: "Kanal", field: "channel", kind: "choice" },
    ],
  },
  import: false,
  export: false,
  print: false,
  permissions: modulePermissions("messaging"),
});

/**
 * A task's kind (section 4.2, Görev): a complaint's and a satisfaction call's task closes only
 * with a result note (domain-reminder's `resultNoteRequired`, E17).
 */
const TASK_KIND_OPTIONS = Object.freeze([
  { value: "feedback.call", label: "Memnuniyet araması" },
  { value: "feedback.complaint", label: "Şikâyet" },
  { value: "follow_up", label: "Takip" },
  { value: "contract.renewal", label: "Yenileme" },
  { value: "approval.unanswered", label: "Onay yanıtsız" },
  { value: "messaging.inform", label: "Müşteriye bilgi ver" },
] as const);

/** The kinds whose task closes only with a result note. */
const NOTE_REQUIRED_TASK_KINDS: readonly string[] = Object.freeze([
  "feedback.call",
  "feedback.complaint",
]);

const TASK_STATUS_OPTIONS = Object.freeze([
  { value: "open", label: "Açık" },
  { value: "done", label: "Tamamlandı" },
  { value: "cancelled", label: "İptal" },
] as const);

/**
 * Görev (`messaging.task`): a domain-reminder task about a record (`subject_type`,
 * `subject_id`: `workorder.work_order`, `party.account` …). It closes through
 * `messaging.task.complete`.
 */
const TASK = defineRecord({
  id: "task",
  module: "messaging",
  class: "main",
  channel: "messaging.task",
  terms: { one: "task", many: "task.plural" },
  fields: {
    title: { kind: "text", label: "Başlık", required: true, search: true },
    kind: {
      kind: "choice",
      label: "Tür",
      required: true,
      default: "follow_up",
      options: TASK_KIND_OPTIONS,
    },
    subject_type: { kind: "text", label: "Bağlı kayıt türü", required: true },
    subject_id: { kind: "text", label: "Bağlı kayıt", required: true },
    assignee: { kind: "text", label: "Sorumlu", required: true },
    due_on: { kind: "date", label: "Son tarih", required: true },
    status: {
      kind: "choice",
      label: "Durum",
      readOnly: true,
      options: TASK_STATUS_OPTIONS,
    },
    result_note: { kind: "text", label: "Sonuç notu", readOnly: true },
  },
  title: "title",
  list: {
    columns: [
      { field: "kind" },
      { field: "title" },
      { field: "assignee" },
      { field: "due_on" },
      { field: "status" },
    ],
    defaultSort: { field: "due_on", direction: "asc" },
    filters: [
      { id: "kind", label: "Tür", field: "kind", kind: "choice" },
      { id: "status", label: "Durum", field: "status", kind: "choice" },
    ],
  },
  import: false,
  export: false,
  print: false,
  permissions: modulePermissions("messaging"),
});

export {
  MESSAGE_CHANNEL_OPTIONS,
  MESSAGE_TEMPLATE,
  NOTE_REQUIRED_TASK_KINDS,
  TASK,
  TASK_KIND_OPTIONS,
};
