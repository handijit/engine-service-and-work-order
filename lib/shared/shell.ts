import type { EngineShell, NavGroupLike } from "@handijitcom/engine-kit";

import { SERVICE_TERMS } from "./terms";

/** A sidebar section of the engine: a screen code and the module that brings it. */
type ServiceNavItem = {
  readonly id: string;
  readonly label: string;
  readonly module: string;
};

/**
 * The engine's sidebar (engine document section 6.1, the screens built in M1 and M2): the day's work,
 * the records, then Settings (the shell's: the company, the backup, the lists). A screen of a
 * module that is off is left out.
 */
const SERVICE_NAV: readonly NavGroupLike<ServiceNavItem>[] = Object.freeze([
  {
    id: "daily",
    label: "Günlük",
    items: [
      { id: "work-orders", label: "İş emirleri", module: "workorder" },
      { id: "parts-waiting", label: "Parça bekleyenler", module: "parts" },
      {
        id: "purchase-orders",
        label: "Tedarikçi siparişleri",
        module: "parts",
      },
      { id: "invoices", label: "Faturalar", module: "billing" },
      { id: "cash-close", label: "Kasa kapanışı", module: "billing" },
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
