/**
 * A service program as the engine's screens draw it (engine 3.0; program-docs `ux/oto-servis.md`
 * and `ux/service-and-work-order.md`): its menu of work items, the wizard that receives an object,
 * the modules it has and the status colours of every record. Pure data: a program's sector file
 * builds its profile with `defineServiceProgram`, the screens read it. There are no feature
 * switches (7.0): the profile decides at build time what the program has.
 */

/** A work item of the sidebar (Bugün first, Raporlar last; Ayarlar and Yardım are the frame's). */
type ServiceMenuId =
  | "today"
  | "intake"
  | "calls"
  | "work-orders"
  | "maintenance"
  | "workshop"
  | "day-plan"
  | "storage"
  | "customers"
  | "parts"
  | "services"
  | "shipments"
  | "billing"
  | "staff"
  | "reports";

/** A tab of the Müşteriler page (the customer's list, the objects', the follow-ups'). */
type CustomerTabId =
  "customers" | "objects" | "recalls" | "quotes" | "contracts";

/**
 * A module a program has or does not have (7.0): fixed by its profile at build time, never
 * switched by the user. A module the profile leaves out has no screens, tabs, menu items or
 * reports. `approval` (12.0): the customer's approval of a work order's lines; a program without
 * it (kombi, lastik oteli) draws no Onaya gönder, Müşteri onayı or Onay bekleyen.
 */
type ServiceModuleId = "safekeeping" | "commission" | "personnel" | "approval";

/** Every module a profile may name. */
const SERVICE_PROFILE_MODULES: readonly ServiceModuleId[] = Object.freeze([
  "safekeeping",
  "commission",
  "personnel",
  "approval",
]);

/** The menu items that belong to a module: the profile has to have it. */
const MENU_MODULE: Readonly<Partial<Record<ServiceMenuId, ServiceModuleId>>> =
  Object.freeze({ storage: "safekeeping", staff: "personnel" });

/**
 * The modules a profile's module needs (7.0): the usta primi has no screen of its own, its
 * month's wizard and each person's prim are Personel's.
 */
const MODULE_NEEDS: Readonly<
  Partial<Record<ServiceModuleId, ServiceModuleId>>
> = Object.freeze({ commission: "personnel" });

/**
 * The menu items whose route the engine reserves but draws no screen for yet: a profile cannot
 * put them in its menu (a menu item that opens nothing is a defect).
 */
const MENU_WITHOUT_SCREEN: readonly ServiceMenuId[] = Object.freeze([
  "shipments",
]);

/** The identity of the object a program receives: a plate, an IMEI, a serial number. */
type ServiceIntake = {
  /** The wizard's and the home button's name: "Araç kabul", "Cihaz kabul". */
  readonly title: string;
  /** The identity's label: "Plaka", "IMEI ya da seri no". */
  readonly codeLabel: string;
  readonly codePlaceholder: string;
  /** A vehicle gets its vehicle card (make, model), another object its type. */
  readonly isVehicle: boolean;
  /** The last step's button: "İş emrini aç", "Servis fişini aç", "Takımı rafa koy". */
  readonly finishLabel: string;
  /**
   * What the intake takes in (12.0): a work order (default) or a tyre set into the hotel
   * (Takım kabul: the vehicle and its owner, the set, its photos, its bin and label; no work
   * order).
   */
  readonly receives?: "work-order" | "tyre-set";
};

/**
 * A tile of Bugün (12.0, the home's figures), each its module's: the workshop's (inside, approval,
 * arrived, ready, receivables) and the tyre hotel's (storage.out: the sets going out today,
 * storage.appointments: today's appointments, storage.uncollected, storage.free: the free bins).
 */
type HomeTileId =
  | "inside"
  | "approval"
  | "arrived"
  | "ready"
  | "receivables"
  | "storage.out"
  | "storage.appointments"
  | "storage.uncollected"
  | "storage.free";

/** The tiles that need a module of the profile. */
const TILE_MODULE: Readonly<Partial<Record<HomeTileId, ServiceModuleId>>> =
  Object.freeze({
    approval: "approval",
    "storage.out": "safekeeping",
    "storage.appointments": "safekeeping",
    "storage.uncollected": "safekeeping",
    "storage.free": "safekeeping",
  });

/**
 * Bugün as the profile draws it (12.0): its figures in order and its "Bekleyenler" list (the work
 * orders waiting, or the tyre sets going out today). Left out, the workshop's: its five figures
 * (Onay bekleyen with `approval` only) and the work orders.
 */
type ServiceHome = {
  readonly tiles: readonly HomeTileId[];
  readonly nextUp: "work-orders" | "storage";
};

/** A service program's profile. */
type ServiceProgramProfile = {
  /** The sector's id (`otoservis`). */
  readonly sector: string;
  /** The sector's words over the engine's (`defineSector({ terms })`). */
  readonly terms: Readonly<Record<string, string>>;
  /** The sidebar, in order: "today" first, "reports" last, each item once. */
  readonly menu: readonly ServiceMenuId[];
  /** A menu item's own name in this program ("Müşteriler ve araçlar", "Lastik deposu"). */
  readonly labels?: Readonly<Partial<Record<ServiceMenuId, string>>>;
  readonly intake: ServiceIntake;
  /** The Müşteriler page's tabs, in order. */
  readonly customerTabs: readonly CustomerTabId[];
  /**
   * İş emirleri's "Yeni …" wizard when the intake takes in something else (a tyre set): the
   * vehicle's intake that opens a work order (lastik oteli's "Araç kabul").
   */
  readonly workOrderIntake?: ServiceIntake;
  /** Bugün's figures and list (default the workshop's). */
  readonly home?: ServiceHome;
  /** The modules the program has (`has(module)` in the screens); the others it does not have. */
  readonly modules: readonly ServiceModuleId[];
};

/**
 * A profile, checked: the menu's order, no item twice, every module known and named once with the
 * modules it needs, and a menu item only with its module (a broken profile fails the program's tests). The sidebar has no
 * limit (7.0): its items scroll inside it.
 */
const defineServiceProgram = (
  profile: ServiceProgramProfile
): ServiceProgramProfile => {
  const { menu, modules } = profile;
  for (const module of modules)
    if (!SERVICE_PROFILE_MODULES.includes(module))
      throw new Error(`defineServiceProgram: no module "${String(module)}"`);
  if (new Set(modules).size !== modules.length)
    throw new Error("defineServiceProgram: a module twice");
  for (const module of modules) {
    const needed = MODULE_NEEDS[module];
    if (needed !== undefined && !modules.includes(needed))
      throw new Error(
        `defineServiceProgram: the module ${module} needs the module ${needed}`
      );
  }
  for (const id of menu) {
    const module = MENU_MODULE[id];
    if (module !== undefined && !modules.includes(module))
      throw new Error(
        `defineServiceProgram: the menu item ${id} needs the module ${module}`
      );
    if (MENU_WITHOUT_SCREEN.includes(id))
      throw new Error(
        `defineServiceProgram: the menu item ${id} has no screen yet`
      );
  }
  for (const tile of profile.home?.tiles ?? []) {
    const module = TILE_MODULE[tile];
    if (module !== undefined && !modules.includes(module))
      throw new Error(
        `defineServiceProgram: the tile ${tile} needs the module ${module}`
      );
  }
  if (
    profile.intake.receives === "tyre-set" &&
    !modules.includes("safekeeping")
  )
    throw new Error(
      "defineServiceProgram: a tyre set's intake needs the module safekeeping"
    );
  if (menu[0] !== "today")
    throw new Error("defineServiceProgram: the first menu item is today");
  if (menu.at(-1) !== "reports")
    throw new Error("defineServiceProgram: the last menu item is reports");
  if (new Set(menu).size !== menu.length)
    throw new Error("defineServiceProgram: a menu item twice");
  return Object.freeze({ ...profile, modules: Object.freeze([...modules]) });
};

/** Whether a profile has a module (the screens' `has`). */
const hasModule = (
  profile: Pick<ServiceProgramProfile, "modules">,
  module: ServiceModuleId
): boolean => profile.modules.includes(module);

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
  // Taken in, not on a bin yet: Rafa koy is its next step.
  received: { label: "Rafa konmadı", tone: "warning" },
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
  "attachments:photos",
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
  HomeTileId,
  ServiceHome,
  ServiceIntake,
  ServiceModuleId,
  ServiceMenuId,
  ServiceProgramProfile,
  Status,
  StatusTone,
};
export {
  appointmentStatus,
  approvalStatus,
  defineServiceProgram,
  hasModule,
  invoiceStatus,
  lineApprovalStatus,
  partWaitStatus,
  purchaseOrderStatus,
  recallStatus,
  safekeepingStatus,
  SERVICE_BRIDGE_EXTRA,
  SERVICE_EXTENSION_CHANNELS,
  SERVICE_PROFILE_MODULES,
  workOrderStatus,
};
