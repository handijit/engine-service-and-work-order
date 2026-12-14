import type { EngineShell, NavGroupLike } from "@handijitcom/engine-kit";

import { SERVICE_TERMS } from "./terms";

/** A sidebar section of the engine: a screen code and the module that brings it. */
type ServiceNavItem = {
  readonly id: string;
  readonly label: string;
  readonly module: string;
  /** The term the section is named by (section 8 `terms`): the sector's word wins the label. */
  readonly term?: string;
};

/**
 * The engine's sidebar (engine document section 6.1, the screens built in M1 to M4): the
 * dashboard and the day's work, the follow-up (recalls, satisfaction, prim), the records, then
 * Settings (the shell's: the company, the backup, the lists). A screen of a module that is off is
 * left out.
 */
const SERVICE_NAV: readonly NavGroupLike<ServiceNavItem>[] = Object.freeze([
  {
    id: "daily",
    label: "Günlük",
    items: [
      { id: "dashboard", label: "Pano", module: "dashboard" },
      { id: "reports", label: "Raporlar", module: "dashboard" },
      { id: "intake", label: "Kabul ve teslim", module: "intake" },
      { id: "compare", label: "Öncesi ve sonrası", module: "intake" },
      {
        id: "work-orders",
        label: "İş emirleri",
        module: "workorder",
        term: "workOrder.plural",
      },
      { id: "workshop-board", label: "Atölye panosu", module: "planning" },
      { id: "day-plan", label: "Gün planı", module: "planning" },
      { id: "approvals", label: "Onay kuyruğu", module: "approval" },
      { id: "deferred", label: "Ertelenen işler", module: "workorder" },
      {
        id: "parts-waiting",
        label: "Parça bekleyenler",
        module: "parts",
        term: "partWait.plural",
      },
      {
        id: "purchase-orders",
        label: "Tedarikçi siparişleri",
        module: "parts",
        term: "purchaseOrder.plural",
      },
      {
        id: "invoices",
        label: "Faturalar",
        module: "billing",
        term: "invoice.plural",
      },
      { id: "cash-close", label: "Kasa kapanışı", module: "billing" },
      {
        id: "safekeeping",
        label: "Emanet ve raf",
        module: "safekeeping",
        term: "custody.plural",
      },
      {
        id: "uncollected",
        label: "Teslim alınmayanlar",
        module: "safekeeping",
      },
    ],
  },
  {
    id: "follow-up",
    label: "Takip",
    items: [
      {
        id: "recalls",
        label: "Hatırlatma",
        module: "recall",
        term: "recall.plural",
      },
      { id: "feedback", label: "Memnuniyet ve şikâyet", module: "feedback" },
      { id: "commission", label: "Prim", module: "commission" },
    ],
  },
  {
    id: "records",
    label: "Kayıtlar",
    items: [
      {
        id: "accounts",
        label: "Hesaplar",
        module: "party",
        term: "account.plural",
      },
      {
        id: "vehicles",
        label: "Araçlar",
        module: "vehicle",
        term: "vehicle.plural",
      },
      {
        id: "objects",
        label: "Servis nesneleri",
        module: "asset",
        term: "object.plural",
      },
      {
        id: "catalog",
        label: "Ürün ve hizmetler",
        module: "catalog",
        term: "product.plural",
      },
      {
        id: "employees",
        label: "Personel",
        module: "staff",
        term: "employee.plural",
      },
      {
        id: "resources",
        label: "Kaynaklar",
        module: "planning",
        term: "resource.plural",
      },
      {
        id: "appointments",
        label: "Randevular",
        module: "planning",
        term: "appointment.plural",
      },
      { id: "reschedule", label: "Yeniden planlama", module: "planning" },
    ],
  },
  {
    id: "system",
    items: [
      { id: "import", label: "İçe aktarma", module: "transfer" },
      { id: "settings", label: "Ayarlar", module: "shell" },
    ],
  },
]);

/** A stop of the tour (section 8 `tour`): the screen it opens and what it says there. */
type ServiceTourStop = {
  readonly id: string;
  /** The screen it opens (a sidebar section's id). */
  readonly screen: string;
  readonly module: string;
  readonly title: string;
  readonly text: string;
};

/**
 * The engine's tour (section 10, the first start; 5 to 8 stops): a workshop's day from the
 * dashboard to the recall list. A stop of a module that is off is left out; a sector adds its
 * own stops at the `tour` registration point.
 */
const SERVICE_TOUR: readonly ServiceTourStop[] = Object.freeze([
  {
    id: "dashboard",
    screen: "dashboard",
    module: "dashboard",
    title: "Pano",
    text: "Günün özeti: açık işler, bugünkü tahsilat, onay ve parça bekleyenler; altında bugünün planı ve ilgilenilmesi gerekenler.",
  },
  {
    id: "intake",
    screen: "intake",
    module: "intake",
    title: "Kabul ve teslim (F2)",
    text: "Plakayı okutun ya da yazın; kabul formu, fotoğraflar ve imza ile iş emri açılır. Teslim de buradan yapılır.",
  },
  {
    id: "workshop-board",
    screen: "workshop-board",
    module: "planning",
    title: "Atölye panosu",
    text: "İşler durumlarına ya da liftlere göre dizilir; kartı sürükleyerek ilerletin.",
  },
  {
    id: "approvals",
    screen: "approvals",
    module: "approval",
    title: "Onay kuyruğu (F8)",
    text: "Müşteri onayı bekleyen işler en eskiden sıralanır; yanıtı kalem kalem girin.",
  },
  {
    id: "work-orders",
    screen: "work-orders",
    module: "workorder",
    title: "İş emirleri",
    text: "Bütün iş emirleri, kalemleri ve geçmişi; tamamlanan iş buradan faturalanır.",
  },
  {
    id: "cash-close",
    screen: "cash-close",
    module: "billing",
    title: "Kasa kapanışı",
    text: "Gün sonunda kasayı sayın; fark tutanağa yazılır.",
  },
  {
    id: "recalls",
    screen: "recalls",
    module: "recall",
    title: "Hatırlatma",
    text: "Bakımı yaklaşan araçlar ve ertelenen işler burada listelenir; arama listesini basın ya da randevu verin.",
  },
  {
    id: "settings",
    screen: "settings",
    module: "shell",
    title: "Ayarlar",
    text: "Firma bilgileri, yedek, şablonlar ve listeler. Örnek veriyi buradan silebilirsiniz.",
  },
]);

/**
 * The engine's side of `composeSector` (engine-kit) for a module set: its sidebar with the
 * sections of the modules that are on, a sector section's entry, the engine's words and its tour
 * (the `tour` registration point).
 */
const serviceShell = (
  modules: readonly string[]
): EngineShell<
  ServiceNavItem,
  unknown,
  { readonly tour: readonly ServiceTourStop[] }
> => {
  const on = new Set(modules);
  return {
    groups: SERVICE_NAV.map((group) => ({
      ...group,
      items: group.items.filter((item) => on.has(item.module)),
    })).filter((group) => group.items.length > 0),
    sectorItem: (section) => ({
      id: `sector:${section.id}`,
      label: section.label,
      module: "shell",
    }),
    terms: SERVICE_TERMS,
    sectorGroup: { before: "system" },
    points: { tour: SERVICE_TOUR.filter((stop) => on.has(stop.module)) },
  };
};

export type { ServiceNavItem, ServiceTourStop };
export { SERVICE_NAV, SERVICE_TOUR, serviceShell };
