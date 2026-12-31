import { atHead } from "./terms";

/**
 * Every sentence of the engine a user reads, in Turkish (the domain packages and engine-kit
 * bring their own). A program replaces any of them through the `texts` options.
 */
const SERVICE_TEXTS = Object.freeze({
  notFound: "Kayıt bulunamadı; silinmiş ya da hiç eklenmemiş olabilir.",
  saved: "kaydedildi",
  removed: "silindi",
  restored: "geri getirildi",
  migrationFailed:
    "Kayıtlarınız bu sürüme taşınamadı, ama silinmedi. Programı kapatıp yeniden açın; sürerse Han Dijit'i arayın.",
  migrationBackup:
    "Kayıtlarınızın sağlam bir yedeği alınamadığı için dosyanız bu sürüme taşınmadı; hiçbir kayıt değişmedi. Diskte yer açıp programı yeniden açın.",
  earlierFileGone:
    "Önceki dosya yerinde değil ya da değişti. Sayfayı yenileyip yeniden deneyin.",
  staleVersion:
    "Kayıt siz açtıktan sonra değişmiş; yeniden açıp değişikliğinizi tekrar yapın.",
  personEnded:
    "Görevi biten ilgili kişi silinmez; geçmiş kayıtlarda adı görünmeye devam eder.",
  mergeSameCard: "İki ayrı müşteri seçin.",
  phoneUnreadable: "Bu telefon numarası okunamadı.",
  /** A name typed with a phone another customer has, or a name already on record. */
  phoneOfAnotherName:
    "Bu numara {name} adına kayıtlı, siz {typed} yazdınız. Aynı kişi mi?",
  nameOnRecord: "Kayıtlı bir {name}{phone} var. Aynı kişi mi?",
  /** Somebody else is typed beside a registered vehicle: its owner never changes without a word. */
  ownerChanged:
    "{code} {owner} adına kayıtlı. Sahibi değişti mi, artık {name} mi?",
  /** Half a plate or number typed where a new object would be opened. */
  codePartOf:
    "{code} kayıtlı. Yazdığınız: {typed}. Yine de yeni {lower:object} olarak açılsın mı?",
  codeWithoutDigit:
    "Yazdığınız {typed} içinde rakam yok. Yine de yeni {lower:object} olarak açılsın mı?",
  phoneChanged: "{name} için kayıtlı telefon {old}. {new} ile değişsin mi?",
  chargeAhead: "Borcun tarihi bugünden sonra olamaz.",
  chargeCollected:
    "Bu borcun {amount} kadarı tahsil edildi. Devam ederseniz o para müşterinin alacağı olarak kalır. Devam edilsin mi?",
  statementCharge: "Borç",
  /** What a tyre set's keeping costs, and the job its season change is. */
  storageFee: "Saklama ücreti",
  seasonChange: "Sezon değişimi",
  seasonNoType: "Önce bir iş türü ekleyin; sezon değişimi onunla açılır.",
  /** What a hand-back without a scanned label is written with. */
  keptChosen: "Etiket okutulmadan ekrandan seçildi.",
  keptInDebt: "{name} {amount} borçlu. Takım yine de teslim edilsin mi?",
  statementChargeBack: "Borç düzeltmesi",
  ownerRequired: "Müşterinin adını ya da telefonunu yazın.",
  /** Why the plan holds an hour that may be another's too. */
  planBack: "İptal geri alındı",
  planDone: "İş bitti",
  busyAccepted: "Dolu olduğu bilinerek yazıldı",
  busyAsked: "Yine de yazılsın mı?",
  pastDayAsked: "Yazdığınız gün geçti: {day}. Doğru mu?",
  lostWithoutReason: "Neden yazılmadı",
  formTemplateUnknown: "Bu kayıt için uygun form şablonu yok.",
  causeTooMany: "En çok 50 olası neden yazılabilir.",
  serviceIncomplete: "Hizmetin adını ve fiyatını yazın.",
  formIncomplete: "Formun zorunlu alanları boş: {fields}.",
  jobLocked:
    "{term:workOrder} teslim edilmiş. Değiştirmek için önce “Yeniden aç”ı seçin.",
  jobCancelled:
    "{term:workOrder} iptal edilmiş. Değiştirmek için önce “İptali geri al”ı seçin.",
  discountTooMuch: "İskonto müşterinin ödeyeceği {amount} tutarını aşamaz.",
  /** The kilometres written on a job do not go with the ones around them. */
  meterBefore:
    "Önceki gelişte {last} {unit}. Yazdığınız {value} {unit}. Doğru mu?",
  meterAfter:
    "{date} günü {last} {unit} yazılmış. Yazdığınız {value} {unit}. Doğru mu?",
  meterCorrected: "İşten düzeltildi",
  lineDescription: "Kalemin açıklamasını yazın.",
  linePriceOf: "“{line}” için fiyat yazın; ücretsizse 0 yazın.",
  invoiceNotCompleted:
    "Fatura yalnız tamamlanan {lower:workOrder.abl} hazırlanır.",
  invoiceExists: "Bu {lower:workOrder.gen} faturası zaten hazırlandı.",
  invoiceOverJob:
    "Kesilmiş faturayla birlikte {lower:workOrder.gen} tutarı aşılıyor. Önce kesilmiş faturayı iptal edin, sonra yeniden kesin.",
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
    "{term:partWait} {lower:workOrder.gen} kaleminden açılır; Sipariş edilecekler listesini kullanın.",
  lineNotStocked:
    "Bu kalem stoklu bir {lower:part} değil; siparişe ya da beklemeye alınamaz.",
  orderItem:
    "Her sipariş satırı için bir {lower:workOrder} kalemi ya da bir ürün seçin.",
  primRate: "Yüzde türünde oranı yazın.",
  primAmount: "İş başı türünde tutarı yazın.",
  orderQuantity: "Sipariş miktarını yazın.",
  notPurchaseOrder: "Bu belge bir tedarikçi siparişi değil.",
  orderNotFinal: "Mal kabul yalnız kesinleşmiş ve kapanmamış siparişe yapılır.",
  receiveLine: "Bu satır bu siparişte yok.",
  serialCount: "Seri takipli {lower:part.loc} her adet için bir seri no yazın.",
  lotRequired: "Lot takipli {lower:part.loc} lot numarasını yazın.",
  serialNotInStock: "Bu seri no depoda bulunamadı.",
  returnReason: "Tedarikçiye dönüş nedenini yazın.",
  invoiceDiffers:
    "Bu işin kesilmiş faturası {invoice}, iş şimdi {total}. Kesilmiş fatura değişmez.",
  negativeStock: "{product} stoğu eksiye düştü: {quantity}.",
  notInvoice: "Bu belge bir satış faturası değil.",
  invoicePayer: "İşin ödeyeni: {name}",
  invoiceCancelled: "Bu fatura zaten iptal edilmiş.",
  invoiceCancelReason: "Fatura iptal edildi",
  notPayment: "Bu hareket bir müşteri ödemesi değil.",
  refundTooMuch: "Geri verilecek para en çok {amount}.",
  freeWarranty: "Garanti kapsamında; müşteriden ücret alınmaz.",
  freeContract: "Sözleşme kapsamında; müşteriden ücret alınmaz.",
  freeRevisit: "Ücretsiz tekrar; müşteriden ücret alınmaz.",
  overDebt: "Kalan {left}, siz {amount} yazdınız.",
  overOwed:
    "Bu tedarikçiye borcunuz {left}, siz {amount} yazdınız. Yine de kaydedilsin mi?",
  supplierPaidNote: "{name} ödemesi",
  externalReturnDay:
    "Dönüş günü, gönderildiği günden önce ya da bugünden sonra olamaz.",
  externalExpectedDay: "Beklenen dönüş günü geçmiş bir gün olamaz.",
  noSupport: "Bu {object} için destek süresi süren bir {workOrder} yok.",
  goAgain: "{day}: iş yapılamadı, {next} gününe alındı.",
  refundNote: "{code} için alınan para geri verildi",
  moneyMoved: "{code} için alınan para doğru müşteriye yazıldı",
  refundTakenNote: "{code} için geri verilen para yeniden alındı",
  jobCancelReason: "İptal edildi",
  jobReopenReason: "Yeniden açıldı",
  cancelMoney: "Bu iş için {amount} alındı. Parayı geri verdiniz mi?",
  overpaidMoney: "Bu iş için {amount} fazla alındı. Parayı geri verdiniz mi?",
  restoreMoney:
    "İptalde {amount} geri verildi yazılmıştı. Para şimdi sizde mi, müşteride mi?",
  paymentCancelReason: "{number} tahsilatı iptal edildi",
  collectAccount:
    "Tahsilat için bir müşteri, {lower:workOrder} ya da fatura seçin.",
  dueBeforeToday: "Ödeme tarihi bugünden önce olamaz.",
  statementOpening: "Devir",
  statementCarried: "Devreden",
  statementAll: "Başlangıçtan bugüne",
  statementCollection: "Tahsilat",
  statementRefund: "Geri verilen para",
  statementGoods: "Mal kabul",
  statementReturn: "İade",
  statementPaid: "Ödeme",
  statementTakenBack: "{type} iptali",
  statementInvoice: "Fatura",
  /** The e-document recorded for an invoice, after its number on the statement. */
  statementEDocument: "e-Belge",
  openingDescription: "Önceki borç",
  invoiceNoDebt: "Fatura işin belgesidir; borç {lower:workOrder.abl} gelir.",
  taskClosed: "Görev kapanmış; değiştirilemez.",
  transferKindUnknown: "Bu kayıt türü dışa ya da içe aktarılmaz.",
  sampleLoaded:
    "Örnek veri zaten yüklü; yeniden yüklemek için önce örnek veriyi silin.",
  sampleRefused: "Örnek veri yüklenemedi; hiçbir satır eklenmedi.",
  noResource:
    "Bu personel planda {lower:resource} olarak yok; önce Personel sayfasında onu plana ekleyin.",
  notTillEntry: "Bu hareket kendi yerinden geri alınır (tahsilat, personel).",
  appointmentNotFound: "Randevu bulunamadı; silinmiş olabilir.",
  uncollectedItem:
    "{label} etiketli emanet {days} gündür teslim alınmadı: sahibine haber verin",
  itemRemoved: "{term:custody} kaydı silindi.",
  recallSeason: "{season} {size} ({label})",
  seasonWinter: "Kış lastikleri",
  seasonSummer: "Yaz lastikleri",
  blockTaken: "Bu adla bir raf bloğu zaten var; başka bir ad yazın.",
  blockInUse:
    "Bu bloğun gözlerinde lastik takımı var; önce takımları başka gözlere taşıyın.",
  /** The job's one labour line on a paper. */
  labour: "İşçilik",
  /** The page shows an older state of the job. */
  workOrderChanged:
    "{term:workOrder} bu arada değişti; sayfayı yenileyip yeniden deneyin.",
  /** The month's prim is not what the screen showed when it was approved. */
  commissionChanged:
    "Prim siz bakarken değişti; yeni tutarlar gösteriliyor. Kontrol edip yeniden onaylayın.",
  labelMismatch:
    "Okutulan etiket bu {lower:workOrder.gen} değil; doğru etiketi okutun.",
  labelKindUnknown: "Bu etiket türü tanımlı değil.",
  notProforma: "Bu belge proforma fatura değil.",
  proformaClosed: "Kapanmış ya da iptal edilmiş işin proforması yazdırılmaz.",
  proformaNoLines:
    "Proformaya yazılacak kalem yok; önce işçilik ya da {lower:part} ekleyin.",
  partNotStocked:
    "Hizmet ve işçilik stok tutmaz; stok yalnız {lower:part.loc} olur.",
  partTracked:
    "Seri ya da lot izlenen {lower:part} stoğa mal kabulle girer; tedarikçi siparişinden teslim alın.",
  partCountTracked:
    "Seri ya da lot izlenen {lower:part.gen} miktarı elle düzeltilmez; seri ve lotlarıyla değişir.",
  stockMoved:
    "Bu {lower:part.gen} stoğu siz yazarken değişti; yeni miktar gösteriliyor. Raftakini yeniden yazın.",
  correctionNotFound: "Bu hareket bir stok düzeltmesi değil.",
  correctionTakenBack: "Bu düzeltme daha önce geri alınmış.",
  shelfMissing:
    "{head:part.gen} raf yeri yok; önce Düzenle'den raf yerini yazın.",
  labelCode:
    "{term:part} no ya da barkod etikete basılamıyor: yalnız Latin harf, rakam ve işaret olabilir.",
  // The object in the sector's word ("Araç", "Cihaz"), never a fixed one.
  intakeDeclaration:
    "{term:object} yukarıda yazılı durumda servise teslim edildi. İçinde bırakılan eşyadan servis sorumlu değildir.",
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
  workOrderEnded:
    "Kapanmış ya da iptal edilmiş {lower:workOrder.dat} {lower:custody} alınamaz. {term:custody} {lower:workOrder} olmadan ya da yeni bir {lower:workOrder} açarak alınır.",
  staffCommissionEntry:
    "Prim satırı onaylı aylık primden gelir; silinemez ve elle değiştirilmez.",
  commissionPaid:
    "{name} bu primi almış. Önce Personel'de yapılan ödemeyi silin, sonra onayı geri alın.",
  staffPaymentNote: "{kind} · {name}",
  contractEndBeforeStart: "Sözleşmenin bitişi başlangıcından önce olamaz.",
  contractDebtRemoved: "Sözleşme borcu silindi",
  contractRenewEnd:
    "Yeni bitiş günü sözleşmenin bugünkü bitişinden sonra olmalı.",
  contractVisitWorkType:
    "Bu {term:object} türünün bakım ziyareti için iş türü yok; {term:workOrder.plural} > İş türleri'nden ekleyin.",
  contractObjectOwner:
    "Bu {term:object} sözleşmenin müşterisine ait değil; kapsama yalnız kendi kayıtları girer.",
  contractVisitComplaint: "Sözleşmeli bakım ziyareti ({code})",
  contractVisitCancelled: "{term:workOrder} iptal edildi.",
  contractVisitDropped: "Sözleşme ziyareti iptal edildi.",
  contractTermLocked:
    "Yürürlükteki sözleşmenin süresi Yenile ya da Feshet ile değişir.",
  contractAccrual: "Sözleşme bedeli ({code})",
  contractRenewalTask: "Sözleşme yenileme: {code} · {customer}",
  statementContractType: "Sözleşme",
  statementContract: "Sözleşme {code} · {month}",
  // A device back within its support period (warranty): the free return job's reason and the
  // refusal when the period is over.
  supportReturn: "Destek süresi içinde geri geldi.",
  pastJob: "Geçmiş tarihli iş girildi.",
  workOrderPastDay:
    "{code} önceki bir günde alındı ve o günün raporunda sayılıyor; silinmez. Yapılmayacaksa iptal edin.",
  recordInUse:
    "Bu kayıt bir işte, teklifte, sözleşmede ya da başka bir kayıtta kullanılıyor; silinmedi.",
  accountHasMovements:
    "Hesabında hareket olan müşteri ya da tedarikçi tek başına silinmez. Hareketleriyle birlikte silmek için sayfasındaki “Müşteriyi sil”i seçin.",
  staffInUse:
    "{name} için maaş, prim, ödeme ya da iş kaydı var; silinirse geçmiş ayların raporu değişir. Kartını silmeyin, “Ayrıldı” yapın.",
  resourceInUse:
    "{name} planda iş ya da randevu almış; silinirse geçmiş günlerin raporu değişir. Silmeyin, personel kartını “Ayrıldı” yapın.",
  workTypeRequired: "İş türünü seçin.",
  pastDayAhead: "Tarih bugünden ileri olamaz.",
  pastDeliveredOn: "Bu tarih ilk tarihle bugün arasında olmalı.",
  pastWorkDay: "İşin tarihi {date}",
  supportOver:
    "Bu {term:object} için destek süresi sürmüyor; ücretli olarak kabul edin.",
  measurementObject: "Ölçüm girmek için işe önce {term:object.acc} ekleyin.",
  measurementFields: "Bir ölçüm formu en çok yedi alan alır.",
  packageIncluded: "(pakete dahil)",
  /** The part a model's repair price includes. */
  priceIncluded: "(fiyata dahil)",
  /** What a job uses of a part beyond its package, a line of its own among the parts. */
  packageOver: "{part} (paket aşımı)",
});

type ServiceTexts = { -readonly [K in keyof typeof SERVICE_TEXTS]: string };

/**
 * A sentence's place for a term of the sector: `{term:object}` as the word is ("Araç"),
 * `{lower:workOrder.dat}` inside a sentence ("iş emrine", "onarıma"), `{head:part.gen}` at its
 * head ("Parçanın").
 */
const TERM_PLACE = /\{(term|lower|head):([^}]+)\}/g;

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
            how === "lower"
              ? term(name).toLocaleLowerCase("tr-TR")
              : how === "head"
                ? atHead(term(name))
                : term(name)
          ),
        ])
      ) as ServiceTexts);
};

export type { ServiceTexts };
export { SERVICE_TEXTS, serviceTexts };
