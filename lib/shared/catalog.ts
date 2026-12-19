/**
 * The engine's modules (engine document section 2): code, the name a user reads, the modules it
 * needs (zorunlu) and the ones it talks to only through `core`'s registration points (isteğe
 * bağlı), and the wave it is written in. A program's module set is closed under the required
 * edges; `checkModuleSet` is the start-up check (scenario S31).
 */
type ServiceModuleSpec = {
  readonly code: string;
  readonly label: string;
  /** The sector's term the module is named by where it has one (`asset` is "Araç"). */
  readonly term?: string;
  readonly requires: readonly string[];
  readonly optional: readonly string[];
  readonly wave: 1 | 2;
};

const CORE_TO_TRANSFER = [
  "core",
  "party",
  "attachments",
  "messaging",
  "catalog",
  "staff",
  "asset",
  "vehicle",
  "forms",
  "request",
  "workorder",
  "parts",
  "billing",
  "approval",
  "planning",
  "safekeeping",
  "warranty",
  "contract",
  "sales",
  "field",
  "recall",
  "commission",
  "personnel",
  "outputs",
  "intake",
  "dashboard",
  "transfer",
] as const;

const SERVICE_MODULE_LIST: readonly ServiceModuleSpec[] = Object.freeze([
  { code: "core", label: "Çekirdek", requires: [], optional: [], wave: 1 },
  {
    code: "party",
    label: "Müşteri ve hesap",
    requires: ["core"],
    optional: [],
    wave: 1,
  },
  {
    code: "attachments",
    label: "Ek ve fotoğraf",
    requires: ["core"],
    optional: [],
    wave: 1,
  },
  {
    code: "messaging",
    label: "Mesaj ve görev",
    requires: ["core", "party"],
    optional: [],
    wave: 1,
  },
  {
    code: "catalog",
    label: "Ürün ve hizmet",
    requires: ["core", "party"],
    optional: [],
    wave: 1,
  },
  {
    code: "staff",
    label: "Personel",
    requires: ["core", "party"],
    optional: [],
    wave: 1,
  },
  {
    code: "asset",
    label: "Servis nesnesi",
    term: "object",
    requires: ["core", "party", "attachments"],
    optional: [],
    wave: 1,
  },
  {
    code: "vehicle",
    label: "Araç",
    requires: ["core", "asset"],
    optional: [],
    wave: 1,
  },
  {
    code: "forms",
    label: "Form ve kontrol listesi",
    requires: ["core", "attachments"],
    optional: [],
    wave: 1,
  },
  {
    code: "request",
    label: "Talep ve çağrı",
    requires: ["core", "party", "asset", "messaging", "staff", "catalog"],
    optional: [],
    wave: 2,
  },
  {
    code: "workorder",
    label: "İş emri",
    term: "workOrder",
    requires: [
      "core",
      "party",
      "asset",
      "forms",
      "catalog",
      "attachments",
      "messaging",
    ],
    optional: ["request"],
    wave: 1,
  },
  {
    code: "parts",
    label: "Parça ve stok",
    requires: ["core", "workorder", "catalog", "party", "messaging"],
    optional: [],
    wave: 1,
  },
  {
    code: "billing",
    label: "Fatura ve tahsilat",
    requires: ["core", "workorder", "party", "catalog"],
    optional: [],
    wave: 1,
  },
  {
    code: "approval",
    label: "Müşteri onayı",
    requires: ["core", "workorder", "messaging", "attachments"],
    optional: [],
    wave: 1,
  },
  {
    code: "planning",
    label: "Planlama",
    requires: ["core", "workorder", "staff", "party", "messaging"],
    optional: ["request"],
    wave: 1,
  },
  {
    code: "safekeeping",
    label: "Emanet ve raf",
    requires: ["core", "workorder", "asset", "party", "messaging"],
    optional: [],
    wave: 1,
  },
  {
    code: "warranty",
    label: "Güvence ve marka hakedişi",
    requires: ["core", "workorder", "catalog", "asset", "attachments"],
    optional: [],
    wave: 2,
  },
  {
    code: "contract",
    label: "Sözleşme ve tahakkuk",
    requires: [
      "core",
      "workorder",
      "planning",
      "billing",
      "asset",
      "party",
      "messaging",
    ],
    optional: [],
    wave: 2,
  },
  {
    code: "sales",
    label: "Teklif ve fırsat",
    requires: [
      "core",
      "party",
      "asset",
      "workorder",
      "billing",
      "catalog",
      "forms",
      "messaging",
      "attachments",
      "planning",
    ],
    optional: [],
    wave: 2,
  },
  {
    code: "field",
    label: "Saha",
    requires: [
      "core",
      "planning",
      "forms",
      "workorder",
      "parts",
      "attachments",
      "messaging",
      "billing",
    ],
    optional: ["contract", "sales"],
    wave: 2,
  },
  {
    code: "recall",
    label: "Hatırlatma",
    requires: ["core", "asset", "planning", "messaging", "workorder", "party"],
    optional: ["contract", "safekeeping"],
    wave: 1,
  },
  {
    code: "commission",
    label: "Prim",
    requires: ["core", "staff", "workorder", "billing"],
    optional: [],
    wave: 1,
  },
  {
    code: "personnel",
    label: "Personel",
    // The ledger's payments go out of the till or the bank (billing's accounts); a prim month
    // posts to it and a person's usta is planned only where those modules are on.
    requires: ["core", "staff", "billing"],
    optional: ["commission", "planning"],
    wave: 1,
  },
  {
    code: "outputs",
    label: "Belge çıktıları",
    requires: ["core", "attachments"],
    optional: [],
    wave: 1,
  },
  {
    code: "intake",
    label: "Kabul ve teslim",
    requires: [
      "core",
      "workorder",
      "asset",
      "forms",
      "attachments",
      "outputs",
      "planning",
      "billing",
      "parts",
    ],
    optional: ["vehicle", "safekeeping", "approval"],
    wave: 1,
  },
  {
    code: "dashboard",
    label: "Pano ve raporlar",
    requires: ["core"],
    optional: [],
    wave: 1,
  },
  {
    code: "transfer",
    label: "İçe ve dışa aktarma, yedek",
    requires: ["core", "party", "attachments", "outputs"],
    optional: [],
    wave: 1,
  },
  {
    code: "sample",
    label: "Örnek veri ve tur",
    requires: ["core"],
    // "alan modüllerinin hepsi (2–26)": every domain module, in the document's numbering.
    optional: CORE_TO_TRANSFER.filter(
      (code) => code !== "core" && code !== "transfer"
    ),
    wave: 1,
  },
  {
    code: "shell",
    label: "Kabuk",
    // "1–29 (açık olanlar)": the shell needs only `core`; it composes whatever else is on.
    requires: ["core"],
    optional: [...CORE_TO_TRANSFER.filter((code) => code !== "core"), "sample"],
    wave: 1,
  },
]);

/** The modules by code. */
const SERVICE_MODULES: Readonly<Record<string, ServiceModuleSpec>> =
  Object.freeze(
    Object.fromEntries(SERVICE_MODULE_LIST.map((spec) => [spec.code, spec]))
  );

/** The engine's module codes, in the document's order. */
const SERVICE_MODULE_CODES: readonly string[] = Object.freeze(
  SERVICE_MODULE_LIST.map((spec) => spec.code)
);

/** A module of the set whose required modules are not all on. */
type ModuleSetGap = { readonly module: string; readonly missing: string[] };

/**
 * The modules of a set whose required modules are missing (empty: the set is closed). A code the
 * engine does not have is reported as its own gap, missing itself.
 */
const moduleSetGaps = (on: readonly string[]): ModuleSetGap[] => {
  const set = new Set(on);
  const gaps: ModuleSetGap[] = [];
  for (const code of set) {
    const spec = SERVICE_MODULES[code];
    if (spec === undefined) {
      gaps.push({ module: code, missing: [code] });
      continue;
    }
    const missing = spec.requires.filter((required) => !set.has(required));
    if (missing.length > 0) gaps.push({ module: code, missing });
  }
  return gaps;
};

/**
 * The start-up check of a program's module set (engine document section 2, scenario S31): a
 * module on without one it requires stops the start with a `TypeError` naming each gap.
 */
const assertModuleSet = (on: readonly string[]): void => {
  const gaps = moduleSetGaps(on);
  if (gaps.length === 0) return;
  throw new TypeError(
    `engine-service-and-work-order: the module set is not closed: ${gaps
      .map(
        ({ module, missing }) =>
          `${module} needs ${missing.map((code) => `"${code}"`).join(", ")}`
      )
      .join("; ")}`
  );
};

/**
 * The modules this release builds. The others are declared above so the catalog and its edges
 * are whole; they come with the release that builds them.
 */
const SERVICE_BUILT_MODULES: readonly string[] = Object.freeze([
  "core",
  "party",
  "attachments",
  "catalog",
  "asset",
  "vehicle",
  "forms",
  "workorder",
  "parts",
  "billing",
  "messaging",
  "staff",
  "planning",
  "approval",
  "safekeeping",
  "recall",
  "contract",
  "commission",
  "personnel",
  "dashboard",
  "intake",
  "outputs",
  "transfer",
  "sample",
  "shell",
]);

export type { ModuleSetGap, ServiceModuleSpec };
export {
  assertModuleSet,
  moduleSetGaps,
  SERVICE_BUILT_MODULES,
  SERVICE_MODULE_CODES,
  SERVICE_MODULE_LIST,
  SERVICE_MODULES,
};
