/**
 * The engine's words a sector renames (engine document section 8, `terms`): the record names the
 * screens and menus use, each with its plural (`<key>.plural`). A sector package gives its own
 * through `defineSector({ terms })` (oto servis: nesne → Araç, kaynak → Lift / Usta, emanet →
 * Lastik oteli).
 */
const SERVICE_TERMS: Readonly<Record<string, string>> = Object.freeze({
  account: "Hesap",
  "account.plural": "Hesaplar",
  tag: "Etiket",
  "tag.plural": "Etiketler",
  location: "Lokasyon",
  "location.plural": "Lokasyonlar",
  contactPerson: "İlgili kişi",
  "contactPerson.plural": "İlgili kişiler",
  object: "Nesne",
  "object.plural": "Nesneler",
  objectType: "Nesne türü",
  "objectType.plural": "Nesne türleri",
  plan: "Plan kuralı",
  "plan.plural": "Plan kuralları",
  vehicle: "Araç",
  "vehicle.plural": "Araçlar",
  product: "Ürün ve hizmet",
  "product.plural": "Ürünler ve hizmetler",
  brand: "Marka",
  "brand.plural": "Markalar",
  faultCode: "Arıza kodu",
  "faultCode.plural": "Arıza kodları",
  formTemplate: "Form şablonu",
  "formTemplate.plural": "Form şablonları",
  resource: "Kaynak",
  "resource.plural": "Kaynaklar",
  workOrder: "İş emri",
  "workOrder.plural": "İş emirleri",
  workOrderType: "İş emri türü",
  "workOrderType.plural": "İş emri türleri",
  invoice: "Fatura",
  "invoice.plural": "Faturalar",
  partWait: "Parça bekleme",
  "partWait.plural": "Parça bekleyenler",
  purchaseOrder: "Tedarikçi siparişi",
  "purchaseOrder.plural": "Tedarikçi siparişleri",
  documentSeries: "Belge serisi",
  "documentSeries.plural": "Belge serileri",
  till: "Kasa",
  "till.plural": "Kasalar",
  messageTemplate: "Mesaj şablonu",
  "messageTemplate.plural": "Mesaj şablonları",
  task: "Görev",
  "task.plural": "Görevler",
  custody: "Emanet",
  "custody.plural": "Emanetler",
  request: "Talep",
  "request.plural": "Talepler",
  part: "Parça",
  "part.plural": "Parçalar",
  skill: "Uzmanlık",
  "skill.plural": "Uzmanlıklar",
  employee: "Personel",
  "employee.plural": "Personel",
  appointment: "Randevu",
  "appointment.plural": "Randevular",
  messageTrigger: "Tetikleyici",
  "messageTrigger.plural": "Tetikleyiciler",
  recall: "Hatırlatma",
  "recall.plural": "Hatırlatmalar",
  complaint: "Şikâyet",
  "complaint.plural": "Şikâyetler",
  commissionRule: "Prim kuralı",
  "commissionRule.plural": "Prim kuralları",
});

/**
 * A term in the sector's words, the engine's otherwise, undefined when neither has it: app-kit's
 * `TermLookup`, which then says it its own way (a missing `product.acc` is "kaydı").
 */
const termLookupOf =
  (sectorTerms: Readonly<Record<string, string>> = {}) =>
  (key: string): string | undefined =>
    sectorTerms[key] ?? SERVICE_TERMS[key];

/** A term in the sector's words, the engine's otherwise, the key itself when neither has it. */
const termOf = (sectorTerms: Readonly<Record<string, string>> = {}) => {
  const lookup = termLookupOf(sectorTerms);
  return (key: string): string => lookup(key) ?? key;
};

export { SERVICE_TERMS, termLookupOf, termOf };
