import type { SettingsSectionId } from "@handijitcom/app-kit/react";

/** Every screen of a service program; a record's page carries its id, a page its tab. */
type ServiceRoute =
  | { readonly view: "today" }
  | { readonly view: "maintenance" }
  /** A ready work's page (İş emirleri › İş türleri). */
  | { readonly view: "service"; readonly id: string }
  /** A montaj paketi's page (Parça ve stok › Montaj paketleri). */
  | { readonly view: "package"; readonly id: string }
  | {
      readonly view: "intake";
      readonly code?: string;
      /** The vehicle or device itself, from its page: one without a number is not found by it. */
      readonly object?: string;
      /** The customer whose page it was started from: known already, one of their objects or a new one. */
      readonly customer?: string;
    }
  /** İş emirleri's "Yeni …" when the intake takes in a tyre set (lastik oteli's Araç kabul). */
  | { readonly view: "work-order-intake"; readonly code?: string }
  | {
      readonly view: "calls";
      readonly tab?: string;
      /** Opens "Yeni çağrı" at once (Bugün's and the job list's main action without an intake). */
      readonly isNew?: boolean;
      /** The urgent ones only (Bugün's "Acil çağrılar"). */
      readonly isUrgent?: boolean;
    }
  | { readonly view: "call"; readonly id: string }
  | {
      readonly view: "work-orders";
      readonly tab?: string;
      /** The jobs waiting for a part only (Bugün's "Parça bekleyen"). */
      readonly isWaiting?: boolean;
    }
  | { readonly view: "work-order"; readonly id: string; readonly tab?: string }
  | {
      readonly view: "workshop";
      readonly tab?: string;
      /** Today's appointments only (Bugün's "Bugünkü randevular"). */
      readonly isToday?: boolean;
    }
  | { readonly view: "day-plan"; readonly tab?: string }
  | { readonly view: "storage"; readonly tab?: string }
  | {
      readonly view: "storage-item";
      readonly id: string;
      readonly tab?: string;
    }
  | { readonly view: "customers"; readonly tab?: string }
  | { readonly view: "customer"; readonly id: string; readonly tab?: string }
  | { readonly view: "contract"; readonly id: string; readonly tab?: string }
  | { readonly view: "quote"; readonly id: string; readonly tab?: string }
  | { readonly view: "object"; readonly id: string; readonly tab?: string }
  | {
      readonly view: "parts";
      readonly tab?: string;
      /** The parts running out only. */
      readonly isLow?: boolean;
    }
  | { readonly view: "part"; readonly id: string; readonly tab?: string }
  | {
      readonly view: "purchase-order";
      readonly id: string;
      readonly tab?: string;
    }
  | { readonly view: "supplier"; readonly id: string; readonly tab?: string }
  | { readonly view: "shipments"; readonly tab?: string }
  | {
      readonly view: "billing";
      readonly tab?: string;
      /** The list opens on today's (Bugün's "Bugün tahsil edilen"). */
      readonly isToday?: boolean;
      /** With the "cash" tab (the day's close): the list tab it was opened from. */
      readonly from?: string;
      /** The till's day closed just now: its report opens over the list, ready to print. */
      readonly report?: string;
      /** Kasa ve banka with the movements of one of them only (the bar's "Kasa", "Banka"). */
      readonly till?: "cash" | "bank";
    }
  | { readonly view: "staff"; readonly tab?: string }
  | { readonly view: "person"; readonly id: string; readonly tab?: string }
  | { readonly view: "commission-month" }
  | { readonly view: "invoice"; readonly id: string }
  | { readonly view: "reports" }
  | { readonly view: "report"; readonly id: string }
  | { readonly view: "settings"; readonly section?: SettingsSectionId }
  | { readonly view: "import" };

export type { ServiceRoute };
