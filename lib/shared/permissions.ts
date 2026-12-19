import { definePermissions } from "@handijitcom/access";
import type { PermissionRegistry } from "@handijitcom/access";

/**
 * The engine's permission keys (ORTAK section 10, engine document section 0):
 * `service.<module>.read` and `service.<module>.write`, and the special keys of section 5.2
 * (`service.core.settings.write`, `service.party.merge`, `service.forms.publish`,
 * `service.billing.issue`, `service.billing.collect`,
 * `service.commission.approve`, `service.outputs.design`). The domain packages' own keys (a reopening's `workorder.reopen`) are
 * merged by the program (`mergePermissions`).
 */
const SERVICE_PERMISSION_SPECS = Object.freeze([
  { key: "service.core.read", label: "Ayarları görme", group: "Çekirdek" },
  {
    key: "service.core.settings.write",
    label: "Ayarları değiştirme",
    group: "Çekirdek",
  },
  {
    key: "service.party.read",
    label: "Hesapları görme",
    group: "Müşteri ve hesap",
  },
  {
    key: "service.party.write",
    label: "Hesap ekleme ve değiştirme",
    group: "Müşteri ve hesap",
  },
  {
    key: "service.party.merge",
    label: "Mükerrer hesapları birleştirme",
    group: "Müşteri ve hesap",
  },
  {
    key: "service.attachments.read",
    label: "Ekleri görme",
    group: "Ek ve fotoğraf",
  },
  {
    key: "service.attachments.write",
    label: "Ek ekleme ve değiştirme",
    group: "Ek ve fotoğraf",
  },
  {
    key: "service.catalog.read",
    label: "Ürün ve hizmetleri görme",
    group: "Ürün ve hizmet",
  },
  {
    key: "service.catalog.write",
    label: "Ürün ve hizmet ekleme ve değiştirme",
    group: "Ürün ve hizmet",
  },
  {
    key: "service.asset.read",
    label: "Servis nesnelerini görme",
    group: "Servis nesnesi",
  },
  {
    key: "service.asset.write",
    label: "Servis nesnesi ekleme ve değiştirme",
    group: "Servis nesnesi",
  },
  { key: "service.vehicle.read", label: "Araçları görme", group: "Araç" },
  {
    key: "service.vehicle.write",
    label: "Araç ekleme ve değiştirme",
    group: "Araç",
  },
  {
    key: "service.forms.read",
    label: "Formları görme",
    group: "Form ve kontrol listesi",
  },
  {
    key: "service.forms.write",
    label: "Form doldurma ve şablon düzenleme",
    group: "Form ve kontrol listesi",
  },
  {
    key: "service.forms.publish",
    label: "Form şablonu yayımlama",
    group: "Form ve kontrol listesi",
  },
  {
    key: "service.workorder.read",
    label: "İş emirlerini görme",
    group: "İş emri",
  },
  {
    key: "service.workorder.write",
    label: "İş emri açma ve değiştirme",
    group: "İş emri",
  },
  {
    key: "service.parts.read",
    label: "Parça bekleyenleri ve siparişleri görme",
    group: "Parça ve stok",
  },
  {
    key: "service.parts.write",
    label: "Sipariş, mal kabul ve tedarikçiye dönüş",
    group: "Parça ve stok",
  },
  {
    key: "service.billing.read",
    label: "Faturaları ve tahsilatları görme",
    group: "Fatura ve tahsilat",
  },
  {
    key: "service.billing.write",
    label: "Fatura taslağı hazırlama",
    group: "Fatura ve tahsilat",
  },
  {
    key: "service.billing.issue",
    label: "Faturayı kesinleştirme",
    group: "Fatura ve tahsilat",
  },
  {
    key: "service.billing.collect",
    label: "Tahsilat, kapora ve kasa kapanışı",
    group: "Fatura ve tahsilat",
  },
  {
    key: "service.messaging.read",
    label: "Mesaj şablonlarını ve görevleri görme",
    group: "Mesaj ve görev",
  },
  {
    key: "service.messaging.write",
    label: "Şablon ve görev ekleme, değiştirme",
    group: "Mesaj ve görev",
  },
  { key: "service.staff.read", label: "Personeli görme", group: "Personel" },
  {
    key: "service.staff.write",
    label: "Personel ekleme, değiştirme ve gelemedi işareti",
    group: "Personel",
  },
  {
    key: "service.planning.read",
    label: "Gün planını, randevuları ve panoyu görme",
    group: "Planlama",
  },
  {
    key: "service.planning.write",
    label: "Randevu, atama ve usta değiştirme",
    group: "Planlama",
  },
  {
    key: "service.request.read",
    label: "Çağrıları görme",
    group: "Talep ve çağrı",
  },
  {
    key: "service.request.write",
    label: "Çağrı kaydetme, önceliği değiştirme, işe ya da teklife çevirme",
    group: "Talep ve çağrı",
  },
  {
    key: "service.warranty.read",
    label: "Garanti, destek süreleri ve marka hakedişini görme",
    group: "Güvence ve marka hakedişi",
  },
  {
    key: "service.warranty.write",
    label: "Garantili iş ve hakediş bildirimi",
    group: "Güvence ve marka hakedişi",
  },
  {
    key: "service.sales.read",
    label: "Teklifleri görme",
    group: "Teklif",
  },
  {
    key: "service.sales.write",
    label: "Teklif hazırlama, kararını ve kabulünü kaydetme",
    group: "Teklif",
  },
  {
    key: "service.field.read",
    label: "Saha işlerini ve gün planını görme",
    group: "Saha",
  },
  {
    key: "service.field.write",
    label: "Saha dönüşünü kaydetme",
    group: "Saha",
  },
  {
    key: "service.approval.read",
    label: "Onay kuyruğunu görme",
    group: "Müşteri onayı",
  },
  {
    key: "service.approval.write",
    label: "Onay isteme ve yanıt kaydetme",
    group: "Müşteri onayı",
  },
  {
    key: "service.safekeeping.read",
    label: "Emanetleri ve rafları görme",
    group: "Emanet ve raf",
  },
  {
    key: "service.safekeeping.write",
    label: "Emanet kabulü, yerleştirme ve teslim",
    group: "Emanet ve raf",
  },
  {
    key: "service.intake.read",
    label: "Kabulleri görme",
    group: "Kabul ve teslim",
  },
  {
    key: "service.intake.write",
    label: "Araç kabulü ve teslim",
    group: "Kabul ve teslim",
  },
  {
    key: "service.recall.read",
    label: "Hatırlatma listesini görme",
    group: "Hatırlatma",
  },
  {
    key: "service.recall.write",
    label: "Hatırlatma taraması, davet ve randevu",
    group: "Hatırlatma",
  },
  {
    key: "service.contract.read",
    label: "Sözleşmeleri görme",
    group: "Sözleşme ve tahakkuk",
  },
  {
    key: "service.contract.write",
    label: "Sözleşme, kapsam ve yenileme",
    group: "Sözleşme ve tahakkuk",
  },
  {
    key: "service.commission.read",
    label: "Prim dönemlerini ve dökümü görme",
    group: "Prim",
  },
  {
    key: "service.commission.write",
    label: "Prim kuralı ve dönem hesabı",
    group: "Prim",
  },
  {
    key: "service.commission.approve",
    label: "Ayın primini onaylama",
    group: "Prim",
  },
  {
    key: "service.personnel.read",
    label: "Personel hesaplarını görme",
    group: "Personel",
  },
  {
    key: "service.personnel.write",
    label: "Personel ekleme, maaş, ödeme, masraf ve düzeltme",
    group: "Personel",
  },
  {
    key: "service.dashboard.read",
    label: "Panoyu görme",
    group: "Pano ve raporlar",
  },
  {
    key: "service.outputs.read",
    label: "Belgeleri görme ve yazdırma",
    group: "Belge çıktıları",
  },
  {
    key: "service.outputs.design",
    label: "Belge şablonlarını düzenleme",
    group: "Belge çıktıları",
  },
  {
    key: "service.transfer.read",
    label: "Excel'e dışa aktarma",
    group: "İçe ve dışa aktarma, yedek",
  },
  {
    key: "service.transfer.write",
    label: "İçe aktarma",
    group: "İçe ve dışa aktarma, yedek",
  },
  {
    key: "service.transfer.backup",
    label: "Yedek alma ve geri yükleme",
    group: "İçe ve dışa aktarma, yedek",
  },
  {
    key: "service.sample.read",
    label: "Örnek veriyi görme",
    group: "Örnek veri",
  },
  {
    key: "service.sample.write",
    label: "Örnek veriyi yükleme ve silme",
    group: "Örnek veri",
  },
  {
    key: "service.shell.read",
    label: "Genel arama ve firma bilgisi",
    group: "Kabuk",
  },
] as const);

/** The registry of the engine's keys, in the role editor's order. */
const SERVICE_PERMISSIONS: PermissionRegistry = definePermissions(
  SERVICE_PERMISSION_SPECS
);

/** A module's read and write keys. */
const modulePermissions = (
  module: string
): { readonly read: string; readonly write: string } => ({
  read: `service.${module}.read`,
  write: `service.${module}.write`,
});

export { modulePermissions, SERVICE_PERMISSION_SPECS, SERVICE_PERMISSIONS };
