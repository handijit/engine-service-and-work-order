/** The names made of the part's word, wherever it stands: `{Part}` at the head, `{part}` inside. */
const PART_NAMES: Readonly<Record<string, string>> = Object.freeze({
  partWait: "{Part} bekleme",
  "partWait.plural": "{Part} bekleyenler",
  "partWait.acc": "{part} beklemesini",
  "partWait.changed": "{Part} beklemesi değişti",
  // The mark of a job that waits, its tile and the parts under their least stock.
  "part.waiting": "{Part} bekliyor",
  "part.waiters": "{Part} bekleyen",
  "part.low": "Azalan {part}",
  // The page and the module; a part card's own fields.
  "part.stock": "{Part} ve stok",
  "part.label": "{Part} etiketi",
  "part.quality": "{Part} kalite sınıfı",
  "part.maker": "OEM / üretici {part} no",
});

/** `PART_NAMES` in a sector's word for the part. */
const partNames = (part: string): Readonly<Record<string, string>> =>
  Object.fromEntries(
    Object.entries(PART_NAMES).map(([key, name]) => [
      key,
      name
        .replace("{Part}", part)
        .replace("{part}", part.toLocaleLowerCase("tr-TR")),
    ])
  );

/**
 * The engine's words a sector renames (engine document section 8, `terms`): the record names the
 * screens and menus use, each with its plural (`<key>.plural`) and its accusative (`<key>.acc`,
 * "İlk iş emrini ekleyin"). A sector package gives its own
 * through `defineSector({ terms })` (oto servis: nesne → Araç, emanet →
 * Lastik oteli).
 */
const WORDS: Readonly<Record<string, string>> = Object.freeze({
  account: "Müşteri",
  "account.plural": "Müşteriler",
  "account.acc": "müşteriyi",
  tag: "Etiket",
  "tag.plural": "Etiketler",
  "tag.acc": "etiketi",
  location: "Adres",
  "location.plural": "Adresler",
  "location.acc": "adresi",
  contactPerson: "İlgili kişi",
  "contactPerson.plural": "İlgili kişiler",
  "contactPerson.acc": "ilgili kişiyi",
  object: "Cihaz",
  "object.plural": "Cihazlar",
  "object.acc": "cihazı",
  objectType: "Cihaz türü",
  "objectType.plural": "Cihaz türleri",
  "objectType.acc": "cihaz türünü",
  plan: "Plan kuralı",
  "plan.plural": "Plan kuralları",
  "plan.acc": "plan kuralını",
  vehicle: "Araç",
  "vehicle.plural": "Araçlar",
  "vehicle.acc": "aracı",
  product: "Ürün ve hizmet",
  "product.plural": "Ürünler ve hizmetler",
  "product.acc": "ürünü ya da hizmeti",
  brand: "Marka",
  "brand.plural": "Markalar",
  "brand.acc": "markayı",
  faultCode: "Arıza kodu",
  "faultCode.plural": "Arıza kodları",
  "faultCode.acc": "arıza kodunu",
  formTemplate: "Form şablonu",
  "formTemplate.plural": "Form şablonları",
  "formTemplate.acc": "form şablonunu",
  resource: "Usta",
  "resource.plural": "Ustalar",
  "resource.acc": "ustayı",
  workOrder: "İş emri",
  "workOrder.plural": "İş emirleri",
  "workOrder.acc": "iş emrini",
  // A sentence's other cases of the work order (a program's "Onarım": onarımın, onarıma, onarımdan).
  "workOrder.gen": "iş emrinin",
  "workOrder.dat": "iş emrine",
  "workOrder.abl": "iş emrinden",
  // Its printout's title ("SERVİS İŞ EMRİ", a phone repair's "ONARIM FİŞİ").
  "workOrder.document": "SERVİS İŞ EMRİ",
  // The work under way as its status says it (a tyre hotel's "Montajda") .
  "workOrder.inProgress": "Onarımda",
  workOrderType: "İş emri türü",
  "workOrderType.plural": "İş emri türleri",
  "workOrderType.acc": "iş emri türünü",
  invoice: "Fatura",
  "invoice.plural": "Faturalar",
  "invoice.acc": "faturayı",
  purchaseOrder: "Tedarikçi siparişi",
  "purchaseOrder.plural": "Tedarikçi siparişleri",
  "purchaseOrder.acc": "tedarikçi siparişini",
  documentSeries: "Belge serisi",
  "documentSeries.plural": "Belge serileri",
  "documentSeries.acc": "belge serisini",
  till: "Kasa",
  "till.plural": "Kasalar",
  "till.acc": "kasayı",
  messageTemplate: "Mesaj şablonu",
  "messageTemplate.plural": "Mesaj şablonları",
  "messageTemplate.acc": "mesaj şablonunu",
  task: "Görev",
  "task.plural": "Görevler",
  "task.acc": "görevi",
  custody: "Rafta bekleyen",
  "custody.plural": "Rafta bekleyenler",
  "custody.acc": "rafta bekleyeni",
  request: "Çağrı",
  "request.plural": "Çağrılar",
  "request.acc": "çağrıyı",
  part: "Parça",
  "part.plural": "Parçalar",
  "part.acc": "parçayı",
  // A sentence's other cases of the part (a tyre hotel's "Ürün": ürünün, ürüne, üründe, üründen).
  "part.gen": "parçanın",
  "part.dat": "parçaya",
  "part.loc": "parçada",
  "part.abl": "parçadan",
  "part.plural.acc": "parçaları",
  skill: "Uzmanlık",
  "skill.plural": "Uzmanlıklar",
  "skill.acc": "uzmanlığı",
  employee: "Personel",
  "employee.plural": "Personel",
  "employee.acc": "personeli",
  appointment: "Randevu",
  "appointment.plural": "Randevular",
  "appointment.acc": "randevuyu",
  messageTrigger: "Tetikleyici",
  "messageTrigger.plural": "Tetikleyiciler",
  "messageTrigger.acc": "tetikleyiciyi",
  recall: "Hatırlatma",
  "recall.plural": "Hatırlatmalar",
  "recall.acc": "hatırlatmayı",
  commissionRule: "Prim kuralı",
  "commissionRule.plural": "Prim kuralları",
  "commissionRule.acc": "prim kuralını",
});

/** The engine's words, the names made of the part's among them. */
const SERVICE_TERMS: Readonly<Record<string, string>> = Object.freeze({
  ...WORDS,
  ...partNames(WORDS.part as string),
});

/** The forms every word has beside itself: its plural and its accusative. */
const TERM_FORMS = Object.freeze(["plural", "acc"] as const);

/**
 * The other forms a word has when the engine needs them (the work order's and the part's cases,
 * the work order's printout's title).
 */
const CASE_FORMS = Object.freeze([
  "gen",
  "dat",
  "loc",
  "abl",
  "plural.acc",
  "document",
] as const);

/**
 * The forms a sector's words leave out: a word it renames ("object": "Araç") must also give
 * that word's plural and accusative, and the cases the engine has for it (the work order's
 * and the part's), or the screens would mix its word with the engine's ("İlk
 * nesneyi ekleyin" beside "Araçlar"). Empty when the sector says each word whole.
 */
const termGaps = (
  sectorTerms: Readonly<Record<string, string>> = {}
): string[] =>
  Object.keys(sectorTerms)
    .filter((key) => !key.includes(".") && key in SERVICE_TERMS)
    .flatMap((key) =>
      [
        ...TERM_FORMS,
        ...CASE_FORMS.filter((form) => `${key}.${form}` in SERVICE_TERMS),
      ]
        .map((form) => `${key}.${form}`)
        .filter((formKey) => sectorTerms[formKey] === undefined)
    );

/** Stops a program whose sector renames a word without its forms (see `termGaps`). */
const assertSectorTerms = (
  sectorTerms: Readonly<Record<string, string>> = {}
): void => {
  const gaps = termGaps(sectorTerms);
  if (gaps.length > 0)
    throw new Error(
      `The sector's terms leave out ${gaps.join(", ")}: a renamed word needs its plural and accusative.`
    );
};

/** Every word of a program: the sector's over the engine's, the names made of its part's word. */
const programTerms = (
  sectorTerms: Readonly<Record<string, string>> = {}
): Readonly<Record<string, string>> => ({
  ...SERVICE_TERMS,
  ...(sectorTerms.part === undefined ? {} : partNames(sectorTerms.part)),
  ...sectorTerms,
});

/**
 * A term in the sector's words, the engine's otherwise, undefined when neither has it: app-kit's
 * `TermLookup`, which then says it its own way (a missing `product.acc` is "kaydı").
 */
const termLookupOf = (sectorTerms: Readonly<Record<string, string>> = {}) => {
  const terms = programTerms(sectorTerms);
  return (key: string): string | undefined => terms[key];
};

/** A word at the head of a sentence: `atHead("ürünün")` is "Ürünün". */
const atHead = (word: string): string =>
  `${word.charAt(0).toLocaleUpperCase("tr-TR")}${word.slice(1)}`;

/** A term in the sector's words, the engine's otherwise, the key itself when neither has it. */
const termOf = (sectorTerms: Readonly<Record<string, string>> = {}) => {
  const lookup = termLookupOf(sectorTerms);
  return (key: string): string => lookup(key) ?? key;
};

export {
  assertSectorTerms,
  atHead,
  programTerms,
  SERVICE_TERMS,
  TERM_FORMS,
  termGaps,
  termLookupOf,
  termOf,
};
