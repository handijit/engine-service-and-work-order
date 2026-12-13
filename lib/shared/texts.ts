/**
 * Every sentence of the engine a user reads, in Turkish (the domain packages and engine-kit
 * bring their own). A program replaces any of them through the `texts` options.
 */
const SERVICE_TEXTS = Object.freeze({
  notFound: "Kayıt bulunamadı; silinmiş ya da hiç eklenmemiş olabilir.",
  saved: "kaydedildi",
  removed: "silindi",
  restored: "geri getirildi",
  versionRequired: "Kaydı değiştirmek için okunduğu sürümü de gönderin.",
  staleVersion:
    "Kayıt siz açtıktan sonra değişmiş; yeniden açıp değişikliğinizi tekrar yapın.",
  restoreByUndo: "Bu kayıt silindiği ekrandaki Geri al ile geri getirilir.",
  settingUnknown: "Bu ayar tanımlı değil.",
  settingValue: "Ayarın değeri JSON olarak yazılabilmeli.",
  personEnded:
    "Görevi biten ilgili kişi silinmez; geçmiş kayıtlarda adı görünmeye devam eder.",
  locationAccount: "Üst lokasyon aynı hesabın lokasyonu olmalı.",
  noVehicleType:
    "Araç türü kurulmamış; araç modülü açılışta türü kurar, programı yeniden başlatın.",
  lookupEmpty: "Aranacak bir kimlik, plaka ya da etiket yazın.",
  phoneUnreadable: "Bu telefon numarası okunamadı.",
  formTemplateUnknown: "Bu kayıt için uygun form şablonu yok.",
  meterAt: "Okuma anı geçerli bir zaman olmalı.",
  causeTooMany: "En çok 50 olası neden yazılabilir.",
  formIncomplete: "Formun zorunlu alanları boş: {fields}.",
  typeFixed: "İş emrinin türü açıldıktan sonra değişmez.",
  lineDescription: "Kalemin açıklamasını yazın.",
  linePrice: "Kalemin birim fiyatını ve KDV oranını yazın.",
  invoiceNotCompleted: "Fatura yalnız tamamlanan iş emrinden hazırlanır.",
  invoiceExists: "Bu iş emrinin faturası zaten hazırlandı.",
  coverageLater:
    "Bu kapsam tipindeki iş emri henüz faturalanamıyor; ödeyen bölmesi sonraki sürümle gelecek.",
  notInvoice: "Bu belge bir satış faturası değil.",
  collectAccount: "Tahsilat için bir hesap ya da fatura seçin.",
  addonOff: "Bu işlem mesaj eklentisiyle çalışır; eklenti açık değil.",
  taskClosed: "Görev kapanmış; değiştirilemez.",
  taskNoteRequired: "Bu görev sonuç notu yazılmadan kapanmaz.",
  outputUnknown: "Bu belge çıktısı tanımlı değil.",
  layoutUnknown: "Bu belge bu düzende basılmaz.",
  transferKindUnknown: "Bu kayıt türü dışa ya da içe aktarılmaz.",
  sampleLoaded:
    "Örnek veri zaten yüklü; yeniden yüklemek için önce örnek veriyi silin.",
  sampleRefused: "Örnek veri yüklenemedi; hiçbir satır eklenmedi.",
});

type ServiceTexts = { -readonly [K in keyof typeof SERVICE_TEXTS]: string };

/** The engine's sentences with a program's over them. */
const serviceTexts = (overrides: Partial<ServiceTexts> = {}): ServiceTexts => ({
  ...SERVICE_TEXTS,
  ...overrides,
});

export type { ServiceTexts };
export { SERVICE_TEXTS, serviceTexts };
