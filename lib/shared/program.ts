/**
 * A service program as the engine's screens draw it (engine 3.0; program-docs `ux/oto-servis.md`
 * and `ux/service-and-work-order.md`): its menu of at most eight work items, the wizard that
 * receives an object, its optional features and the status colours of every record. Pure data: a
 * program's sector file builds its profile with `defineServiceProgram`, the screens read it.
 */

/** A work item of the sidebar (Bugün first, Raporlar last; Ayarlar and Yardım are the frame's). */
type ServiceMenuId =
  | "today"
  | "intake"
  | "calls"
  | "work-orders"
  | "workshop"
  | "day-plan"
  | "storage"
  | "customers"
  | "parts"
  | "shipments"
  | "billing"
  | "reports";

/** A tab of the Müşteriler page (the customer's list, the objects', the follow-ups'). */
type CustomerTabId =
  "customers" | "objects" | "recalls" | "quotes" | "contracts" | "complaints";

/** An optional feature (Ayarlar > Özellikler): off by default unless `isDefaultOn`. */
type ServiceFeature = {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly isDefaultOn: boolean;
};

/** The identity of the object a program receives: a plate, an IMEI, a serial number. */
type ServiceIntake = {
  /** The wizard's and the home button's name: "Araç kabul", "Cihaz kabul". */
  readonly title: string;
  /** The identity's label: "Plaka", "IMEI ya da seri no". */
  readonly codeLabel: string;
  readonly codePlaceholder: string;
  /** A vehicle gets its vehicle card (make, model), another object its type. */
  readonly isVehicle: boolean;
  /** The last step's button: "İş emrini aç", "Servis fişini aç". */
  readonly finishLabel: string;
};

/** A service program's profile. */
type ServiceProgramProfile = {
  /** The sector's id (`otoservis`). */
  readonly sector: string;
  /** The sector's words over the engine's (`defineSector({ terms })`). */
  readonly terms: Readonly<Record<string, string>>;
  /** The sidebar, in order: "today" first, "reports" last, at most eight. */
  readonly menu: readonly ServiceMenuId[];
  /** A menu item's own name in this program ("Müşteriler ve araçlar", "Lastik deposu"). */
  readonly labels?: Readonly<Partial<Record<ServiceMenuId, string>>>;
  readonly intake: ServiceIntake;
  /** The Müşteriler page's tabs, in order. */
  readonly customerTabs: readonly CustomerTabId[];
  /** The optional features of Ayarlar > Özellikler. */
  readonly features: readonly ServiceFeature[];
  /** The page or tab an optional feature opens: hidden while it is off. */
  readonly featureOf?: Readonly<Partial<Record<string, string>>>;
};

/** The sidebar's limit (TASARIM section 2). */
const MENU_LIMIT = 8;

/** The features a new company starts with (main holds them: `startProgram({ defaultFeatures })`). */
const defaultFeaturesOf = (
  profile: Pick<ServiceProgramProfile, "features">
): string[] =>
  profile.features.filter((each) => each.isDefaultOn).map((each) => each.id);

/** A profile, checked: the menu's order and size (a broken one fails the program's tests). */
const defineServiceProgram = (
  profile: ServiceProgramProfile
): ServiceProgramProfile => {
  const { menu } = profile;
  if (menu.length > MENU_LIMIT)
    throw new Error(
      `defineServiceProgram: ${String(menu.length)} menu items (at most ${String(MENU_LIMIT)})`
    );
  if (menu[0] !== "today")
    throw new Error("defineServiceProgram: the first menu item is today");
  if (menu.at(-1) !== "reports")
    throw new Error("defineServiceProgram: the last menu item is reports");
  if (new Set(menu).size !== menu.length)
    throw new Error("defineServiceProgram: a menu item twice");
  return Object.freeze({ ...profile });
};

/** A status's colour by its meaning (TASARIM section 7): never chosen by a screen. */
type StatusTone = "info" | "warning" | "success" | "danger" | "neutral";
type Status = { readonly label: string; readonly tone: StatusTone };

const tone =
  (
    table: Readonly<Record<string, Status>>
  ): ((value: string | null | undefined) => Status) =>
  (value) =>
    table[value ?? ""] ?? { label: value ?? "–", tone: "neutral" };

/** A work order (`ux/service-and-work-order.md` section 3). */
const workOrderStatus = tone({
  open: { label: "Açık", tone: "info" },
  planned: { label: "Planlandı", tone: "info" },
  en_route: { label: "Yolda", tone: "info" },
  in_progress: { label: "Onarımda", tone: "info" },
  awaiting_approval: { label: "Onay bekliyor", tone: "warning" },
  awaiting_parts: { label: "Parça bekliyor", tone: "warning" },
  at_external_service: { label: "Dış serviste", tone: "warning" },
  completed: { label: "Hazır", tone: "success" },
  delivered: { label: "Teslim edildi", tone: "success" },
  closed: { label: "Kapandı", tone: "neutral" },
  cancelled: { label: "İptal", tone: "neutral" },
});

/** A customer's approval request. */
const approvalStatus = tone({
  pending: { label: "Yanıt bekliyor", tone: "warning" },
  answered: { label: "Yanıtlandı", tone: "success" },
  locked: { label: "Kilitlendi", tone: "danger" },
  expired: { label: "Süresi doldu", tone: "danger" },
  withdrawn: { label: "Geri çekildi", tone: "neutral" },
  superseded: { label: "Yenilendi", tone: "neutral" },
});

/** A work order line's approval. */
const lineApprovalStatus = tone({
  not_required: { label: "Onay gerekmez", tone: "neutral" },
  pending: { label: "Onay bekliyor", tone: "warning" },
  approved: { label: "Onaylandı", tone: "success" },
  rejected: { label: "Reddedildi", tone: "neutral" },
  deferred: { label: "Ertelendi", tone: "neutral" },
});

/** A part wait. */
const partWaitStatus = tone({
  to_order: { label: "Sipariş edilecek", tone: "warning" },
  ordered: { label: "Sipariş verildi", tone: "info" },
  in_transit: { label: "Yolda", tone: "info" },
  arrived: { label: "Geldi", tone: "success" },
  cancelled: { label: "İptal", tone: "neutral" },
});

/** A kept item (a tyre set, a device on the shelf). */
const safekeepingStatus = tone({
  received: { label: "Teslim alındı", tone: "info" },
  stored: { label: "Rafta", tone: "info" },
  out: { label: "Teslime hazır", tone: "warning" },
  released: { label: "Teslim edildi", tone: "success" },
  cancelled: { label: "İptal", tone: "neutral" },
});

/** An invoice. */
const invoiceStatus = tone({
  draft: { label: "Taslak", tone: "neutral" },
  needs_fix: { label: "Düzeltilecek", tone: "danger" },
  pending_approval: { label: "Onay bekliyor", tone: "warning" },
  approved: { label: "Onaylandı", tone: "info" },
  final: { label: "Kesildi", tone: "info" },
  closed: { label: "Ödendi", tone: "success" },
  cancelled: { label: "İptal", tone: "neutral" },
  rejected: { label: "Reddedildi", tone: "danger" },
});

/** A supplier's order. */
const purchaseOrderStatus = tone({
  draft: { label: "Taslak", tone: "neutral" },
  final: { label: "Sipariş verildi", tone: "info" },
  approved: { label: "Sipariş verildi", tone: "info" },
  closed: { label: "Teslim alındı", tone: "success" },
  cancelled: { label: "İptal", tone: "neutral" },
});

/** An appointment. */
const appointmentStatus = tone({
  booked: { label: "Randevulu", tone: "info" },
  arrived: { label: "Geldi", tone: "success" },
  done: { label: "Tamamlandı", tone: "success" },
  no_show: { label: "Gelmedi", tone: "danger" },
  cancelled: { label: "İptal", tone: "neutral" },
});

/** A recall row. */
const recallStatus = tone({
  listed: { label: "Aranacak", tone: "warning" },
  excluded_no_consent: { label: "İzin yok", tone: "neutral" },
  invited: { label: "Davet edildi", tone: "info" },
  booked: { label: "Randevu verildi", tone: "success" },
  converted: { label: "İş emri açıldı", tone: "success" },
  dismissed: { label: "Kapatıldı", tone: "neutral" },
});

/**
 * The engine's own main-side channels beside a program's (`startProgram`'s `extension`): the
 * printouts through a window, the files chosen in dialogs, the attachments and the signature.
 */
const SERVICE_EXTENSION_CHANNELS = [
  "outputs:render",
  "outputs:excel",
  "attachments:add",
  "attachments:preview",
  "intake:signature",
  "transfer:export-excel",
  "transfer:read-sheet",
] as const;

/** The same channels for the preload (`exposeProgramBridge(SERVICE_BRIDGE_EXTRA)`). */
const SERVICE_BRIDGE_EXTRA: {
  readonly invoke: Readonly<Record<string, true>>;
} = Object.freeze({
  invoke: Object.freeze(
    Object.fromEntries(
      SERVICE_EXTENSION_CHANNELS.map((channel) => [channel, true as const])
    )
  ),
});

export type {
  CustomerTabId,
  ServiceFeature,
  ServiceIntake,
  ServiceMenuId,
  ServiceProgramProfile,
  Status,
  StatusTone,
};
export {
  appointmentStatus,
  approvalStatus,
  defaultFeaturesOf,
  defineServiceProgram,
  invoiceStatus,
  lineApprovalStatus,
  MENU_LIMIT,
  partWaitStatus,
  purchaseOrderStatus,
  recallStatus,
  safekeepingStatus,
  SERVICE_BRIDGE_EXTRA,
  SERVICE_EXTENSION_CHANNELS,
  workOrderStatus,
};
