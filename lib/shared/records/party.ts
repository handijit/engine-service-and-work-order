import { defineRecord } from "@handijitcom/engine-kit";

import { modulePermissions } from "../permissions";

/**
 * Hesap (`party.account`, engine document section 4.2): the customer's card in
 * `@handijitcom/domain-party` (its contact and the contact's TRY account). The record's id is the
 * account's (`party_account.id`), which every `account_id` of the engine refers to.
 *
 * The kind (tür) is kept as the contact's role (a host code of domain-party), and where
 * domain-party has the same notion also as the account's kind and the contact's kind:
 * `supplier` makes a supplier contact; `individual`, `corporate`, `fleet` and `insurance` set
 * the account kind `person`, `corporate`, `fleet` and `insurance`.
 */
const ACCOUNT_KINDS = Object.freeze([
  { value: "individual", label: "Bireysel" },
  { value: "corporate", label: "Kurumsal" },
  { value: "parent", label: "Üst hesap" },
  { value: "fleet", label: "Filo" },
  { value: "supplier", label: "Tedarikçi" },
  { value: "insurance", label: "Sigorta" },
] as const);

/** domain-party's preferred channels, as a contact person's choice. */
const PREFERRED_CHANNELS = Object.freeze([
  { value: "phone", label: "Telefon" },
  { value: "email", label: "E-posta" },
  { value: "sms", label: "SMS" },
  { value: "whatsapp", label: "WhatsApp" },
] as const);

const ACCOUNT = defineRecord({
  id: "account",
  module: "party",
  class: "main",
  channel: "party.account",
  terms: { one: "account", many: "account.plural" },
  fields: {
    name: { kind: "text", label: "Ad", required: true, search: true },
    kind: {
      kind: "choice",
      label: "Tür",
      required: true,
      default: "individual",
      options: ACCOUNT_KINDS,
    },
    // A code (compared by its folded key): a VKN or a TCKN, whose check the service makes, and
    // the duplicate hint of the import.
    tax_number: {
      kind: "code",
      label: "Vergi no / TC kimlik no",
      maxLength: 11,
      search: true,
      help: "VKN 10, TCKN 11 hanedir.",
    },
    // The invoice's party (ORTAK §13): the tax office, the billing address with the district
    // and province an e-invoice requires, and whether the customer is a registered e-Fatura
    // user (an e-Fatura then, otherwise an e-Arşiv invoice).
    tax_office: { kind: "text", label: "Vergi dairesi", maxLength: 100 },
    address: { kind: "text", label: "Adres", maxLength: 300 },
    district: { kind: "text", label: "İlçe", maxLength: 100 },
    city: { kind: "text", label: "İl", maxLength: 100 },
    e_invoice: {
      kind: "boolean",
      label: "e-Fatura mükellefi",
      help: "GİB'in e-Fatura kayıtlı kullanıcısıysa işaretleyin: faturası e-Fatura, değilse e-Arşiv olur.",
    },
    phone: { kind: "phone", label: "Telefon", search: true },
    email: { kind: "email", label: "E-posta", search: true },
    parent_account: {
      kind: "ref",
      label: "Üst hesap",
      record: "account",
      display: "name",
      table: "party_account",
    },
    // TASARIM §9: never "Bakiye"; a screen writes it borçlu or alacaklı.
    balance: {
      kind: "number",
      label: "Borç",
      scale: "kurus",
      readOnly: true,
    },
    // ORTAK §17: what the customer owed before the program, one amount, the account's devir.
    opening_balance: {
      kind: "number",
      label: "Önceki borcu",
      scale: "kurus",
      min: 0,
      help: "Programdan önceki borcu, tek tutar; Devir satırı olarak görünür.",
    },
    preferred_channel: {
      kind: "choice",
      label: "Tercih kanalı",
      options: PREFERRED_CHANNELS,
    },
    source: { kind: "text", label: "Nereden geldi", maxLength: 100 },
    // The card's tags (domain-party `tagIds`), section 4.2's "etiket" filter over them.
    tags: {
      kind: "ref-list",
      label: "Etiketler",
      record: "tag",
      display: "name",
      table: "party_tag",
    },
  },
  title: "name",
  children: [
    { record: "location", via: "account", label: { term: "location.plural" } },
    {
      record: "contact_person",
      via: "account",
      label: { term: "contactPerson.plural" },
    },
  ],
  list: {
    columns: [
      { field: "name" },
      { field: "kind" },
      { field: "phone" },
      { field: "balance", sortable: false },
    ],
    defaultSort: { field: "name", direction: "asc" },
    filters: [
      { id: "kind", label: "Tür", field: "kind", kind: "choice" },
      {
        id: "parent",
        label: "Üst hesap",
        field: "parent_account",
        kind: "ref",
      },
      { id: "tag", label: "Etiket", field: "tags", kind: "ref" },
    ],
  },
  // Section 4.2 Hesap: a row that would add an account names the live accounts with its phone
  // or its tax number (engine-kit's duplicate hint); its choice adds, updates or skips it.
  import: { duplicates: ["phone", "tax_number"] },
  // The Excel export carries every field the import takes, under the import's headers, so the
  // file a user exports reads back in the import (section 9 S12).
  export: {
    columns: [
      "name",
      "kind",
      "tax_number",
      "tax_office",
      "address",
      "district",
      "city",
      "e_invoice",
      "phone",
      "email",
      "parent_account",
      "opening_balance",
      "preferred_channel",
      "source",
      "tags",
    ],
  },
  print: false,
  permissions: modulePermissions("party"),
});

/** domain-party's tag tones. */
const TAG_TONES = Object.freeze([
  { value: "neutral", label: "Gri" },
  { value: "ink", label: "Koyu" },
  { value: "danger", label: "Kırmızı" },
  { value: "info", label: "Mavi" },
] as const);

/** Etiket (`party.tag`): domain-party's tag of a card (`party_tag`), a list of Settings. */
const TAG = defineRecord({
  id: "tag",
  module: "party",
  class: "main",
  channel: "party.tag",
  terms: { one: "tag", many: "tag.plural" },
  fields: {
    name: {
      kind: "text",
      label: "Ad",
      required: true,
      search: true,
      maxLength: 60,
    },
    tone: {
      kind: "choice",
      label: "Renk",
      default: "neutral",
      options: TAG_TONES,
    },
  },
  title: "name",
  list: {
    columns: [{ field: "name" }, { field: "tone" }],
    defaultSort: { field: "name", direction: "asc" },
  },
  import: false,
  export: false,
  print: false,
  permissions: modulePermissions("party"),
});

/** Lokasyon türü (section 4.2); `branch` and `warehouse` are domain-party's own kinds. */
const LOCATION_KINDS = Object.freeze([
  { value: "home", label: "Ev" },
  { value: "workplace", label: "İşyeri" },
  { value: "branch", label: "Şube" },
  { value: "warehouse", label: "Depo" },
] as const);

/** Lokasyon (`party.location`): a node of the account's location tree (`party_contact_address`). */
const LOCATION = defineRecord({
  id: "location",
  module: "party",
  class: "main",
  channel: "party.location",
  terms: { one: "location", many: "location.plural" },
  fields: {
    account: {
      kind: "ref",
      label: { term: "account" },
      record: "account",
      display: "name",
      table: "party_account",
      required: true,
    },
    label: { kind: "text", label: "Ad", required: true, search: true },
    kind: {
      kind: "choice",
      label: "Tür",
      required: true,
      default: "workplace",
      options: LOCATION_KINDS,
    },
    address: { kind: "text", label: "Adres", required: true, search: true },
    city: { kind: "text", label: "İl", required: true, search: true },
    district: { kind: "text", label: "İlçe", required: true, search: true },
    neighborhood: { kind: "text", label: "Mahalle" },
    access_note: { kind: "text", label: "Erişim notu", multiline: true },
    parent: {
      kind: "ref",
      label: "Üst lokasyon",
      record: "location",
      display: "label",
      table: "party_contact_address",
    },
  },
  title: "label",
  list: {
    columns: [
      { field: "label" },
      { field: "account" },
      { field: "city" },
      { field: "district" },
    ],
    defaultSort: { field: "label", direction: "asc" },
    filters: [
      {
        id: "account",
        label: { term: "account" },
        field: "account",
        kind: "ref",
      },
      { id: "kind", label: "Tür", field: "kind", kind: "choice" },
    ],
  },
  import: false,
  export: false,
  print: false,
  permissions: modulePermissions("party"),
});

/** İlgili kişi (`party.contactPerson`): `party_contact_person`; a person with an end day stays. */
const CONTACT_PERSON = defineRecord({
  id: "contact_person",
  module: "party",
  class: "main",
  channel: "party.contact-person",
  terms: { one: "contactPerson", many: "contactPerson.plural" },
  fields: {
    account: {
      kind: "ref",
      label: { term: "account" },
      record: "account",
      display: "name",
      table: "party_account",
      required: true,
    },
    name: { kind: "text", label: "Ad", required: true, search: true },
    title: { kind: "text", label: "Görev", search: true },
    phone: { kind: "phone", label: "Telefon", search: true },
    email: { kind: "email", label: "E-posta" },
    preferred_channel: {
      kind: "choice",
      label: "Tercih kanalı",
      options: PREFERRED_CHANNELS,
    },
    starts_on: { kind: "date", label: "Başlangıç" },
    ends_on: { kind: "date", label: "Bitiş" },
    location: {
      kind: "ref",
      label: { term: "location" },
      record: "location",
      display: "label",
      table: "party_contact_address",
    },
  },
  title: "name",
  list: {
    columns: [
      { field: "name" },
      { field: "title" },
      { field: "phone" },
      { field: "location" },
      { field: "ends_on" },
    ],
    defaultSort: { field: "name", direction: "asc" },
    filters: [
      {
        id: "account",
        label: { term: "account" },
        field: "account",
        kind: "ref",
      },
    ],
  },
  import: false,
  export: false,
  print: false,
  permissions: modulePermissions("party"),
});

export {
  ACCOUNT,
  ACCOUNT_KINDS,
  CONTACT_PERSON,
  LOCATION,
  LOCATION_KINDS,
  TAG,
  TAG_TONES,
};
