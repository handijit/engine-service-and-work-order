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
});

type ServiceTexts = { -readonly [K in keyof typeof SERVICE_TEXTS]: string };

/** The engine's sentences with a program's over them. */
const serviceTexts = (overrides: Partial<ServiceTexts> = {}): ServiceTexts => ({
  ...SERVICE_TEXTS,
  ...overrides,
});

export type { ServiceTexts };
export { SERVICE_TEXTS, serviceTexts };
