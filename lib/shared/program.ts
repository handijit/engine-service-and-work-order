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
type ServiceModuleId =
  | "safekeeping"
  | "commission"
  | "personnel"
  | "approval"
  | "warranty"
  | "faults"
  | "measurements";

/** Every module a profile may name. */
const SERVICE_PROFILE_MODULES: readonly ServiceModuleId[] = Object.freeze([
  "safekeeping",
  "commission",
  "personnel",
  "approval",
  "warranty",
  // The fault code library on the job (kombi servis): Müşteriler › Markalar, a
  // work order's Arıza kodu.
  "faults",
  // The measurement forms' limits (kombi servis): İş emirleri › Ölçüm formları.
  "measurements",
]);

/** The menu items that belong to a module: the profile has to have it. */
const MENU_MODULE: Readonly<Partial<Record<ServiceMenuId, ServiceModuleId>>> =
  Object.freeze({ storage: "safekeeping" });

/**
 * The modules a profile's module needs (7.0): the usta primi has no screen of its own, its
 * month's wizard and each person's prim are Personel's.
 */
const MODULE_NEEDS: Readonly<
  Partial<Record<ServiceModuleId, ServiceModuleId>>
> = Object.freeze({ commission: "personnel" });

/**
 * A field of the intake beyond the engine's (a phone's screen lock, the accessories a device came
 * with): plain text kept with the work order (`workorder.fields.*`), asked at the complaint step,
 * shown on the work order's Özet.
 */
type IntakeField = {
  /** The stored key, lower-case ASCII (`screen_lock`). */
  readonly key: string;
  /** The field's label ("Ekran kilidi"). */
  readonly label: string;
  readonly placeholder?: string;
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
  /** The last step's button: "İş emrini aç", "Servis fişini aç", "Takımı rafa koy". */
  readonly finishLabel: string;
  /**
   * What the intake takes in (12.0): a work order (default) or a tyre set into the hotel
   * (Takım kabul: the vehicle and its owner, the set, its photos, its bin and label; no work
   * order).
   */
  readonly receives?: "work-order" | "tyre-set";
  /** The program's own intake fields, in order (none by default). */
  readonly fields?: readonly IntakeField[];
  /**
   * The identity in a list's search hint ("IMEI": "Onarım no, IMEI, müşteri ya da telefon");
   * default the identity's label in the sentence (`inSentence(codeLabel)`).
   */
  readonly searchHint?: string;
};

/**
 * A tile of Bugün (12.0, the home's figures), each its module's: the workshop's (inside, approval,
 * parts: waiting for a part, arrived, ready, receivables) and the tyre hotel's (storage.out: the
 * sets going out today, storage.appointments: today's appointments, storage.uncollected,
 * storage.free: the free bins).
 */
type HomeTileId =
  | "inside"
  | "approval"
  | "parts"
  | "arrived"
  | "ready"
  | "receivables"
  | "storage.out"
  | "storage.appointments"
  | "storage.uncollected"
  | "storage.free"
  | "calls.new"
  | "calls.urgent"
  | "calls.callback"
  | "field.today"
  | "recalls";

/** The tiles that need a module of the profile. */
const TILE_MODULE: Readonly<Partial<Record<HomeTileId, ServiceModuleId>>> =
  Object.freeze({
    approval: "approval",
    "storage.out": "safekeeping",
    "storage.appointments": "safekeeping",
    "storage.uncollected": "safekeeping",
    "storage.free": "safekeeping",
  });

/** The tiles that open a screen of the menu, or a tab of Müşteriler: the profile has to have it. */
const TILE_SCREEN: Readonly<
  Partial<Record<HomeTileId, ServiceMenuId | `customers.${CustomerTabId}`>>
> = Object.freeze({
  "calls.new": "calls",
  "calls.urgent": "calls",
  "calls.callback": "calls",
  "field.today": "day-plan",
  recalls: "customers.recalls",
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

/**
 * A label inside a sentence: its first letter lower case the Turkish way ("Plaka" → "plaka"); an
 * abbreviation stays as it is ("IMEI ya da seri no").
 */
const inSentence = (label: string): string =>
  /^\p{Lu}{2}/u.test(label)
    ? label
    : `${label.charAt(0).toLocaleLowerCase("tr-TR")}${label.slice(1)}`;

/** The identity in a list's search hint (`ServiceIntake.searchHint`). */
const searchHintOf = (
  intake: Pick<ServiceIntake, "codeLabel" | "searchHint">
): string => intake.searchHint ?? inSentence(intake.codeLabel);

/**
 * A tab of the work order list (`ux/service-and-work-order.md` section 1): the open ones (inside
 * the shop), those waiting for the customer's approval, for parts, those whose part has arrived,
 * those at an outside service, the ready ones, the lines the customers deferred, all.
 */
type WorkOrderTabId =
  | "open"
  | "approval"
  | "parts"
  | "arrived"
  | "external"
  | "ready"
  | "deferred"
  | "all";

/** A work order tab by its id, or with the program's own name ("Açık" for the open ones). */
type WorkOrderTab =
  WorkOrderTabId | { readonly id: WorkOrderTabId; readonly label: string };

const WORK_ORDER_TAB_IDS: readonly WorkOrderTabId[] = Object.freeze([
  "open",
  "approval",
  "parts",
  "arrived",
  "external",
  "ready",
  "deferred",
  "all",
]);

/** The oto servis tabs (`ux/oto-servis.md` section 1), every program's unless it names its own. */
const DEFAULT_WORK_ORDER_TABS: readonly WorkOrderTab[] = Object.freeze([
  "open",
  "approval",
  "parts",
  "arrived",
  "ready",
  "deferred",
  "all",
]);

/**
 * A tab of Parça ve stok: the parts, the model prices (a phone repair's prices of its repairs by
 * device model), the montaj paketleri (a klima's installation with the parts its price includes),
 * the stock movements, what is to be ordered, the supplier orders, the goods to receive.
 */
type PartsTabId =
  | "products"
  | "model-prices"
  | "packages"
  | "movements"
  | "to-order"
  | "orders"
  | "receive";

const PARTS_TAB_IDS: readonly PartsTabId[] = Object.freeze([
  "products",
  "model-prices",
  "packages",

  "movements",
  "to-order",
  "orders",
  "receive",
]);

/** The oto servis tabs (`ux/oto-servis.md` section 1), every program's unless it names its own. */
const DEFAULT_PARTS_TABS: readonly PartsTabId[] = Object.freeze([
  "products",
  "movements",
  "to-order",
  "orders",
  "receive",
]);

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
  /**
   * The wizard that receives an object; none for a program whose job starts with a call (kombi
   * servis): its objects are added on their own (Yeni cihaz) and its menu has no intake.
   */
  readonly intake?: ServiceIntake;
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
  /** The work order list's tabs, in order, "all" last (default the oto servis tabs). */
  readonly workOrderTabs?: readonly WorkOrderTab[];
  /** The work order list has a Pano view beside the list: the open ones by stage. */
  readonly workOrderBoard?: boolean;
  /** Parça ve stok's tabs, in order (default the oto servis tabs). */
  readonly partsTabs?: readonly PartsTabId[];
  /**
   * Parts and repairs carry a quality class (Orijinal, Servis paketi, Muadil) and its support
   * period (`catalog.qualityClasses`): the part's form and list show it, Parça ve stok › Kurallar sets each
   * class's days, the delivery slip prints them and an object's page says whether its last
   * repair is still in its support period.
   */
  readonly qualityClasses?: boolean;
  /**
   * İş emirleri › Kurallar has "Onay eşiği" (`approval.autoThreshold`): lines sent for approval below it are
   * approved without asking.
   */
  readonly approvalThreshold?: boolean;
};

/** A work order tab's id. */
const workOrderTabId = (tab: WorkOrderTab): WorkOrderTabId =>
  typeof tab === "string" ? tab : tab.id;

/** Checks a list of tabs: known ids, each once, and (for the work orders) "all" last. */
const checkTabs = (
  kind: string,
  ids: readonly string[],
  known: readonly string[],
  last?: string
): void => {
  for (const id of ids)
    if (!known.includes(id))
      throw new Error(`defineServiceProgram: no ${kind} tab "${id}"`);
  if (new Set(ids).size !== ids.length)
    throw new Error(`defineServiceProgram: a ${kind} tab twice`);
  if (last !== undefined && ids.at(-1) !== last)
    throw new Error(`defineServiceProgram: the last ${kind} tab is ${last}`);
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
  }
  for (const tile of profile.home?.tiles ?? []) {
    const module = TILE_MODULE[tile];
    if (module !== undefined && !modules.includes(module))
      throw new Error(
        `defineServiceProgram: the tile ${tile} needs the module ${module}`
      );
    const screen = TILE_SCREEN[tile];
    const [item, customerTab] = (screen ?? "").split(".");
    if (
      screen !== undefined &&
      (!menu.includes(item as ServiceMenuId) ||
        (customerTab !== undefined &&
          !profile.customerTabs.includes(customerTab as CustomerTabId)))
    )
      throw new Error(
        `defineServiceProgram: the tile ${tile} opens ${screen}, which the program has not`
      );
  }

  if (
    profile.intake?.receives === "tyre-set" &&
    !modules.includes("safekeeping")
  )
    throw new Error(
      "defineServiceProgram: a tyre set's intake needs the module safekeeping"
    );
  if (menu.includes("intake") && profile.intake === undefined)
    throw new Error(
      "defineServiceProgram: the menu item intake needs the intake"
    );
  if (modules.includes("safekeeping") && profile.intake === undefined)
    throw new Error(
      "defineServiceProgram: the module safekeeping needs the intake"
    );
  if (menu[0] !== "today")
    throw new Error("defineServiceProgram: the first menu item is today");
  if (menu.at(-1) !== "reports")
    throw new Error("defineServiceProgram: the last menu item is reports");
  // The staff is a record of its own: always in the menu (TASARIM section 2).
  if (!menu.includes("staff"))
    throw new Error("defineServiceProgram: the menu has staff");
  if (new Set(menu).size !== menu.length)
    throw new Error("defineServiceProgram: a menu item twice");
  if (profile.workOrderTabs !== undefined)
    checkTabs(
      "work order",
      profile.workOrderTabs.map(workOrderTabId),
      WORK_ORDER_TAB_IDS,
      "all"
    );
  if (profile.partsTabs !== undefined)
    checkTabs("parts", profile.partsTabs, PARTS_TAB_IDS);
  const keys = (profile.intake?.fields ?? []).map((field) => field.key);
  for (const key of keys)
    if (!/^[a-z][a-z0-9_]*$/.test(key))
      throw new Error(`defineServiceProgram: no intake field key "${key}"`);
  if (new Set(keys).size !== keys.length)
    throw new Error("defineServiceProgram: an intake field twice");
  return Object.freeze({ ...profile, modules: Object.freeze([...modules]) });
};

/**
 * The words of an object's identity on every screen: its intake's ("Plaka", a vehicle), else a
 * device's serial number (a program without an intake).
 */
const objectIdentity = (
  profile: Pick<ServiceProgramProfile, "intake">
): { readonly codeLabel: string; readonly isVehicle: boolean } => ({
  codeLabel: profile.intake?.codeLabel ?? "Seri no",
  isVehicle: profile.intake?.isVehicle ?? false,
});

/**
 * The intake of a program that keeps objects in custody (a tyre hotel takes its sets in with it):
 * `defineServiceProgram` makes `safekeeping` need one, so its screens always find it.
 */
const intakeOf = (
  profile: Pick<ServiceProgramProfile, "intake">
): ServiceIntake => {
  if (profile.intake === undefined)
    throw new Error("intakeOf: the program has no intake");
  return profile.intake;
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

/** A work order's statuses (`ux/service-and-work-order.md` section 3) in the engine's words. */
const workOrderStatusOf = tone({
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

/**
 * A work order's status as a screen shows it: the work under way in the sector's word
 * (`workOrder.inProgress`, default "Onarımda"; a tyre hotel's "Montajda") when the screen gives
 * its words (`useService().term`).
 */
const workOrderStatus = (
  value: string | null | undefined,
  words?: (key: string) => string
): Status =>
  value === "in_progress" && words !== undefined
    ? { label: words("workOrder.inProgress"), tone: "info" }
    : workOrderStatusOf(value);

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
  "outputs:e-invoice",
  "attachments:files",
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
  IntakeField,
  PartsTabId,
  ServiceHome,
  ServiceIntake,
  ServiceModuleId,
  ServiceMenuId,
  ServiceProgramProfile,
  Status,
  StatusTone,
  WorkOrderTab,
  WorkOrderTabId,
};
export {
  appointmentStatus,
  approvalStatus,
  DEFAULT_PARTS_TABS,
  DEFAULT_WORK_ORDER_TABS,
  defineServiceProgram,
  hasModule,
  inSentence,
  intakeOf,
  invoiceStatus,
  lineApprovalStatus,
  objectIdentity,
  partWaitStatus,
  purchaseOrderStatus,
  recallStatus,
  safekeepingStatus,
  searchHintOf,
  SERVICE_BRIDGE_EXTRA,
  SERVICE_EXTENSION_CHANNELS,
  SERVICE_PROFILE_MODULES,
  workOrderStatus,
  workOrderTabId,
};
