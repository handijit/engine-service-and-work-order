import type { EngineShell, NavGroupLike } from "@handijitcom/engine-kit";

import { SERVICE_TERMS } from "./terms";

/** A sidebar section of the engine: a screen code and the module that brings it. */
type ServiceNavItem = {
  readonly id: string;
  readonly label: string;
  readonly module: string;
};

/**
 * The engine's sidebar (engine document section 6.1, the screens built in M1 to M3): the day's work,
 * the records, then Settings (the shell's: the company, the backup, the lists). A screen of a
 * module that is off is left out.
 */
const SERVICE_NAV: readonly NavGroupLike<ServiceNavItem>[] = Object.freeze([
  {
    id: "daily",
    label: "Günlük",
    items: [
      { id: "intake", label: "Kabul ve teslim", module: "intake" },
      { id: "work-orders", label: "İş emirleri", module: "workorder" },
      { id: "workshop-board", label: "Atölye panosu", module: "planning" },
      { id: "day-plan", label: "Gün planı", module: "planning" },
      { id: "approvals", label: "Onay kuyruğu", module: "approval" },
      { id: "parts-waiting", label: "Parça bekleyenler", module: "parts" },
      {
        id: "purchase-orders",
        label: "Tedarikçi siparişleri",
        module: "parts",
      },
      { id: "invoices", label: "Faturalar", module: "billing" },
      { id: "cash-close", label: "Kasa kapanışı", module: "billing" },
      { id: "safekeeping", label: "Emanet ve raf", module: "safekeeping" },
      {
        id: "uncollected",
        label: "Teslim alınmayanlar",
        module: "safekeeping",
      },
    ],
  },
  {
    id: "records",
    label: "Kayıtlar",
    items: [
      { id: "accounts", label: "Hesaplar", module: "party" },
      { id: "vehicles", label: "Araçlar", module: "vehicle" },
      { id: "objects", label: "Servis nesneleri", module: "asset" },
      { id: "catalog", label: "Ürün ve hizmetler", module: "catalog" },
      { id: "employees", label: "Personel", module: "staff" },
      { id: "resources", label: "Kaynaklar", module: "planning" },
      { id: "appointments", label: "Randevular", module: "planning" },
      { id: "reschedule", label: "Yeniden planlama", module: "planning" },
    ],
  },
  {
    id: "system",
    items: [{ id: "settings", label: "Ayarlar", module: "shell" }],
  },
]);

/**
 * The engine's side of `composeSector` (engine-kit) for a module set: its sidebar with the
 * sections of the modules that are on, a sector section's entry, the engine's words.
 */
const serviceShell = (
  modules: readonly string[]
): EngineShell<ServiceNavItem, unknown, Record<string, never>> => {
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
  };
};

export type { ServiceNavItem };
export { SERVICE_NAV, serviceShell };
