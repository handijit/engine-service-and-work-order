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
  typeFixed: "{term:workOrder} türü açıldıktan sonra değişmez.",
  lineDescription: "Kalemin açıklamasını yazın.",
  linePrice: "Kalemin birim fiyatını ve KDV oranını yazın.",
  invoiceNotCompleted:
    "Fatura yalnız tamamlanan {lower:workOrder.abl} hazırlanır.",
  invoiceExists: "Bu {lower:workOrder.gen} faturası zaten hazırlandı.",
  coveredLines: "Kapsam içi işler ({code})",
  deductibleRest: "Muafiyet ve tavanı aşan kısım ({code})",
  capRest: "Tavanı aşan kısım ({code})",
  periodNote: "Dönem: {from} – {to}",
  periodDays: "Dönemin ilk günü son gününden sonra olamaz.",
  depositWorkOrder: "Kapora iptal edilmemiş bir {lower:workOrder.dat} alınır.",
  tillUnknown: "Kasa bulunamadı; listedeki kasalardan birini seçin.",
  openingDifference:
    "Kasada {balance} olmalı, sayım {count}. Farkın nedenini yazın.",
  receiptPayer: "Ödeyen",
  receiptCollector: "Tahsil eden",
  posAccount: "POS",
  bankAccount: "Banka",
  seriesTypeFixed: "Serinin belge türü kaydedildikten sonra değişmez.",
  waitFromLine:
    "Parça bekleme {lower:workOrder.gen} kaleminden açılır; Sipariş edilecekler listesini kullanın.",
  lineNotStocked:
    "Bu kalem stoklu bir parça değil; siparişe ya da beklemeye alınamaz.",
  orderItem:
    "Her sipariş satırı için bir {lower:workOrder} kalemi ya da bir ürün seçin.",
  orderQuantity: "Sipariş miktarını yazın.",
  notPurchaseOrder: "Bu belge bir tedarikçi siparişi değil.",
  orderNotFinal: "Mal kabul yalnız kesinleşmiş ve kapanmamış siparişe yapılır.",
  receiveLine: "Bu satır bu siparişte yok.",
  serialCount: "Seri takipli parçada her adet için bir seri no yazın.",
  lotRequired: "Lot takipli parçada lot numarasını yazın.",
  serialNotInStock: "Bu seri no depoda bulunamadı.",
  returnReason: "Tedarikçiye dönüş nedenini yazın.",
  negativeStock: "{product} stoğu eksiye düştü: {quantity}.",
  partsShort: "Stokta olmayan parça: {parts}",
  awaitingParts:
    "Stokta olmayan parça var ({parts}); sipariş edilecekler listesinde. İşi bekletmek için Parça bekliyor'a basın.",
  mergeMixed:
    "Tek dosyada yalnız aynı belge çıktısının aynı düzeni birleştirilir.",
  excelUnknown: "Bu belgenin Excel dosyası yok.",
  notInvoice: "Bu belge bir satış faturası değil.",
  collectAccount:
    "Tahsilat için bir müşteri, {lower:workOrder} ya da fatura seçin.",
  dueBeforeToday: "Ödeme tarihi bugünden önce olamaz.",
  dueRequired: "Veresiye bırakmak için ödeme tarihini seçin.",
  nothingDue: "Bu işin ödenmemiş tutarı yok.",
  statementOpening: "Devir",
  statementCarried: "Devreden",
  statementAll: "Başlangıçtan bugüne",
  statementCollection: "Tahsilat",
  statementInvoice: "Fatura",
  /** The e-document recorded for an invoice, after its number on the statement. */
  statementEDocument: "e-Belge",
  openingDescription: "Önceki borç",
  invoiceNoDebt: "Fatura işin belgesidir; borç {lower:workOrder.abl} gelir.",
  taskClosed: "Görev kapanmış; değiştirilemez.",
  outputUnknown: "Bu belge çıktısı tanımlı değil.",
  layoutUnknown: "Bu belge bu düzende basılmaz.",
  transferKindUnknown: "Bu kayıt türü dışa ya da içe aktarılmaz.",
  sampleLoaded:
    "Örnek veri zaten yüklü; yeniden yüklemek için önce örnek veriyi silin.",
  sampleRefused: "Örnek veri yüklenemedi; hiçbir satır eklenmedi.",
  noResource:
    "Bu personel planda {lower:resource} olarak yok; önce Personel sayfasında onu plana ekleyin.",
  appointmentRemoved: "Randevu silindi.",
  unassigned: "Atanmamış",
  autoApproved: "Eşik altı otomatik onay",
  uncollectedItem:
    "{label} etiketli emanet {days} gündür teslim alınmadı: sahibine haber verin",
  approvalUnanswered: "{code} {lower:workOrder.gen} onay isteği yanıtsız",
  notAnswered: "Kanıt yalnız yanıtlanmış onaya eklenir.",
  itemRemoved: "{term:custody} kaydı silindi.",
  recallSeason: "{season} {size} ({label})",
  seasonWinter: "Kış lastikleri",
  seasonSummer: "Yaz lastikleri",
  blockTaken: "Bu adla bir raf bloğu zaten var; başka bir ad yazın.",
  blockInUse:
    "Bu bloğun gözlerinde lastik takımı var; önce takımları başka gözlere taşıyın.",
  labelMismatch:
    "Okutulan etiket bu {lower:workOrder.gen} değil; doğru etiketi okutun.",
  labelKindUnknown: "Bu etiket türü tanımlı değil.",
  notProforma: "Bu belge proforma fatura değil.",
  proformaClosed: "Kapanmış ya da iptal edilmiş işin proforması yazdırılmaz.",
  proformaNoLines:
    "Proformaya yazılacak kalem yok; önce işçilik ya da parça ekleyin.",
  partNotStocked: "Hizmet ve işçilik stok tutmaz; stok yalnız parçada olur.",
  partTracked:
    "Seri ya da lot izlenen parça stoğa mal kabulle girer; tedarikçi siparişinden teslim alın.",
  shelfMissing:
    "Parçanın raf yeri yok; önce Stok ayarları'ndan raf yerini yazın.",
  labelCode:
    "Parça no ya da barkod etikete basılamıyor: yalnız Latin harf, rakam ve işaret olabilir.",
  // The object in the sector's word ("Araç", "Cihaz"), never a fixed one.
  intakeDeclaration:
    "{term:object} yukarıda yazılı durumda servise teslim edildi. Onayım alınmadan ek iş yapılmaz; içinde bırakılan eşyadan servis sorumlu değildir.",
  informCustomer: "Müşteriye bilgi ver: {code} ({template})",
  claimStatus: "Bu hakediş satırı bu adım için uygun durumda değil.",
  externalJobClosed: "Bu gönderim dönmüş ya da iptal edilmiş; artık değişmez.",
  externalWhere: "Cihazın gittiği servisi ya da yeri yazın.",
  externalJobOpen:
    "Cihaz dış serviste: önce dönüşünü kaydedin ya da gönderimi iptal edin.",
  quoteGiven: "Teklif müşteriye verildi; değiştirmek için yeni sürüm açın.",
  quoteChanged:
    "Teklif siz açtıktan sonra değişmiş; yeniden açıp tekrar deneyin.",
  quoteDecided: "Bu teklif karara bağlandı; artık değişmez.",
  quoteNoLines: "Teklifin her seçeneğinde en az bir kalem olmalı.",
  quoteDraftPrint: "Taslak teklif yazdırılmaz; önce Teklifi yazdır ile verin.",
  quoteValidUntil: "Geçerlilik günü teklifin gününden önce olamaz.",
  quoteLineDescription: "Kalemin açıklamasını yazın.",
  quoteLinePrice: "Birim fiyatı yazın.",
  quoteOptionLimit: "Bir teklifte en çok dört seçenek olur.",
  quoteLastOption: "Teklifin tek seçeneği silinmez.",
  quoteReason: "Nedeni seçin.",
  quoteRevised: "Bu teklifin yeni sürümü var; yeni sürümde çalışın.",
  quoteFirstRevision:
    "Bu teklifin ilk sürümü; karşılaştıracak önceki sürüm yok.",
  requestFromCall:
    "Çağrı yalnız Yeni çağrı ile kaydedilir; kayıtta arayanın söyledikleri değişir.",
  requestClosed:
    "Bu çağrı işe ya da teklife dönmüş, ya da kaybedilmiş; artık değişmez.",
  requestChanged:
    "Çağrı siz açtıktan sonra değişmiş; yeniden açıp tekrar deneyin.",
  recallFromScan:
    "Hatırlatma satırı taramayla açılır; listeden vazgeçebilir ya da davet edebilirsiniz.",
  recallStatus:
    "Satırın durumu elle yalnız Listede ile Vazgeçildi arasında değişir; davet ve randevu kendi adımlarıyla işlenir.",
  recallWrongStatus: "Bu satır bu adım için uygun durumda değil.",
  recallMaintenance: "{plan} ({object})",
  recallDeferred: "Ertelenen iş: {line}",
  commissionValue:
    "Yüzde kuralında oranı, iş başı ve saatlik kuralda tutarı yazın.",
  commissionPeriodDays: "Dönemin başlangıç ve bitiş gününü yazın.",
  workOrderEnded:
    "Kapanmış ya da iptal edilmiş {lower:workOrder.dat} {lower:custody} alınamaz. {term:custody} {lower:workOrder} olmadan ya da yeni bir {lower:workOrder} açarak alınır.",
  stageUnknown: "Bu aşama {lower:workOrder.gen} aşama setinde yok: {stage}.",
  staffCommissionEntry:
    "Prim satırı onaylı aylık primden gelir; silinemez ve elle değiştirilmez.",
  staffPaymentNote: "{kind} · {name}",
  contractEndBeforeStart: "Sözleşmenin bitişi başlangıcından önce olamaz.",
  contractRenewEnd:
    "Yeni bitiş günü sözleşmenin bugünkü bitişinden sonra olmalı.",
  contractVisitWorkType:
    "Bu {term:object} türünün bakım ziyareti için iş türü yok; {term:workOrder.plural} > İş türleri'nden ekleyin.",
  contractVisitComplaint: "Sözleşmeli bakım ziyareti ({code})",
  contractVisitCancelled: "{term:workOrder} iptal edildi.",
  contractVisitDropped: "Sözleşme ziyareti iptal edildi.",
  contractTermLocked:
    "Yürürlükteki sözleşmenin süresi Yenile ya da Feshet ile değişir.",
  contractAccrual: "Sözleşme bedeli ({code})",
  contractRenewalTask: "Sözleşme yenileme: {code} · {customer}",
  statementContract: "Sözleşme {code} · {month}",
  // A device back within its support period (warranty): the free return job's reason and the
  // refusal when the period is over.
  supportReturn: "Destek süresi içinde geri geldi.",
  supportOver:
    "Bu {term:object} için destek süresi sürmüyor; ücretli olarak kabul edin.",
  supportReturnDeferred:
    "Garantili dönüşe ertelenen iş eklenmez; ertelenen işler için ayrı kabul yapın.",
  imeiInvalid:
    "IMEI 15 haneli olmalı ve son hanesi tutmalı. IMEI'yi kutusundan ya da *#06# ile yeniden okuyun.",
  measurementObject:
    "Ölçüm girmek için iş emrine önce {term:object.acc} ekleyin.",
  measurementFields: "Bir ölçüm formu en çok yedi alan alır.",
  packageSurcharge: "Paket aşımı:",
  packageIncluded: "(pakete dahil)",
});

type ServiceTexts = { -readonly [K in keyof typeof SERVICE_TEXTS]: string };

/**
 * A sentence's place for a term of the sector: `{term:object}` as the word is ("Araç"),
 * `{lower:workOrder.dat}` inside a sentence ("iş emrine", "onarıma").
 */
const TERM_PLACE = /\{(term|lower):([^}]+)\}/g;

/**
 * The engine's sentences with a program's over them, each `{term:<key>}` in the sector's word
 * when `term` is given (the data process's: "Araç" for an oto servis, "Cihaz" for a repairer).
 */
const serviceTexts = (
  overrides: Partial<ServiceTexts> = {},
  term?: (key: string) => string
): ServiceTexts => {
  const texts = { ...SERVICE_TEXTS, ...overrides };
  return term === undefined
    ? texts
    : (Object.fromEntries(
        Object.entries(texts).map(([key, text]) => [
          key,
          text.replace(TERM_PLACE, (_, how: string, name: string) =>
            how === "lower" ? term(name).toLocaleLowerCase("tr-TR") : term(name)
          ),
        ])
      ) as ServiceTexts);
};

export type { ServiceTexts };
export { SERVICE_TEXTS, serviceTexts };
