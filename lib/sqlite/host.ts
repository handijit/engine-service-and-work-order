import type { JsonValue } from "@handijitcom/data";
import type { DataHost } from "@handijitcom/data/node";
import {
  createEngineDataHost,
  moduleTables,
} from "@handijitcom/engine-kit/sqlite";
import type { EngineModule, EngineWorld } from "@handijitcom/engine-kit/sqlite";
import {
  assertModuleSet,
  assertSectorTerms,
  SERVICE_SETTINGS,
  serviceTexts,
  termOf,
} from "@handijitcom/engine-service-and-work-order";
import type { ServiceTexts } from "@handijitcom/engine-service-and-work-order";

import { SERVICE_MIGRATION_CHAIN } from "./chain";
import { earlierFiles, setEarlierFileAside } from "./earlier-file";
import { assetOperations } from "./modules/asset";
import { attachmentsOperations } from "./modules/attachments";
import { billingOperations } from "./modules/billing";
import { catalogOperations } from "./modules/catalog";
import { commissionOperations } from "./modules/commission";
import { contractOperations } from "./modules/contract";
import { coreOperations } from "./modules/core";
import { deviceOperations } from "./modules/devices";
import { faultOperations } from "./modules/faults";
import { registerPackages } from "./modules/packages";
import { requestRuleOperations } from "./modules/request-rules";
import { requestTodayOperations } from "./modules/request-today";

import type { SectorObjectType } from "./modules/devices";
import type { SectorReport } from "./modules/reports";

import { dashboardOperations } from "./modules/dashboard";
import { deliveryOperations } from "./modules/delivery";
import { externalOperations } from "./modules/external";
import { warrantyOperations } from "./modules/warranty";
import { fieldOperations } from "./modules/field";
import { salesOperations } from "./modules/sales";
import { formsOperations } from "./modules/forms";
import { measurementOperations } from "./modules/measurements";
import { intakeOperations } from "./modules/intake";
import { messagingOperations } from "./modules/messaging";
import { outputsOperations } from "./modules/outputs";
import { partsOperations } from "./modules/parts";
import { partyOperations } from "./modules/party";
import { personnelOperations } from "./modules/personnel";
import { planningOperations } from "./modules/planning";
import { recallOperations } from "./modules/recall";
import { removalOperations } from "./modules/removal";
import { requestOperations } from "./modules/request";
import { safekeepingOperations } from "./modules/safekeeping";
import { createSampleClock, sampleOperations } from "./modules/sample";
import { SERVICE_SAMPLE_SCRIPT } from "./modules/sample-script";
import type { SampleScript } from "./modules/sample-script";
import { shellOperations } from "./modules/shell";
import { staffOperations } from "./modules/staff";
import { transferOperations } from "./modules/transfer";
import { vehicleOperations } from "./modules/vehicle";
import { workorderOperations } from "./modules/workorder";
import { warrantySupportOperations } from "./modules/warranty-support";
import { workOrderFieldOperations } from "./modules/work-order-fields";
import { registerObjectCode } from "./object-card";
import { createServiceWorld } from "./world";
import type { ServiceWorld } from "./world";

/** A module's operations over one open file. */
type ModuleOperations = (
  world: ServiceWorld
) => Readonly<Record<string, (input?: unknown) => unknown>>;

/** What the data process takes of a program's sector package. */
type ServiceSector = {
  /** The sector's tables (`defineSectorModule`), migrated after the engine's. */
  readonly modules?: readonly EngineModule[];
  /**
   * The sector's own operations and hooks (engine document section 8, `hooks`): a handler of
   * `context.events` runs in the emitting write's transaction and refuses it by throwing.
   */
  readonly operations?: (
    world: EngineWorld
  ) => Readonly<Record<string, (input?: unknown) => unknown>>;
  /** The flow a new work type takes when none is named: a field service's "field". */
  readonly defaultFlow?: "workshop" | "field";
  /** The sector's words (`defineSector({ terms })`). */
  readonly terms?: Readonly<Record<string, string>>;
  /**
   * The work orders' number prefix in the sector's word, two or three capital letters (teknik
   * servis "SF" for Servis fişi); default "IE". A file keeps the numbers it gave.
   */
  readonly workOrderPrefix?: string;
  /** The settings' defaults, the sector's under `sector.<id>.*`. */
  readonly settings?: Readonly<Record<string, JsonValue>>;
  /**
   * The sector's object types with their own fields (section 8 `assetTypes`: a kombi, a klima
   * ünitesi), defined at every start; their devices are added and shown with those fields.
   */
  readonly objectTypes?: readonly SectorObjectType[];
  /**
   * The sector's own reports on the engine's query (section 6.5: kombi servis's fault code and
   * part frequency, its gas refills), listed with the engine's under their modules.
   */
  readonly reports?: readonly SectorReport[];
  /** The program's sample script (`sample.load`); default the engine's workshop set. */
  readonly sample?: SampleScript;
};

/** Options of `createServiceDataHost`. */
type ServiceDataHostOptions = {
  /** The program's module set: closed under the required edges (S31), checked here. */
  readonly modules: readonly string[];
  readonly sector?: ServiceSector;
  /** The database file's name in the data folder. Default `service.db` (a program: `data.sqlite`). */
  readonly databaseFile?: string;
  /** The company's time zone. Default `Europe/Istanbul`. */
  readonly timeZone?: string;
  readonly now?: () => number;
  readonly texts?: Partial<ServiceTexts>;
  /**
   * The documents' stylesheet: `@handijitcom/print/node`'s `readDocumentCss()`, read once in
   * main and passed in. Default none (a printout without the theme's look).
   */
  readonly documentStylesheet?: string;
};

/**
 * The modules this release builds, each a function of the open file's world. The others' channels
 * are not here yet.
 */
const BUILT_MODULES: Readonly<Record<string, ModuleOperations>> = {
  party: partyOperations,
  attachments: attachmentsOperations,
  catalog: catalogOperations,
  asset: assetOperations,
  vehicle: vehicleOperations,
  forms: (world) => ({
    ...formsOperations(world),
    ...measurementOperations(world),
  }),
  workorder: workorderOperations,
  parts: partsOperations,
  billing: billingOperations,
  messaging: messagingOperations,
  staff: staffOperations,
  planning: planningOperations,
  safekeeping: safekeepingOperations,
  recall: recallOperations,
  contract: contractOperations,
  commission: commissionOperations,
  personnel: personnelOperations,
  dashboard: dashboardOperations,
  // A work order's own intake fields (`workorder`) and the support periods (`warranty`).
  workOrderFields: workOrderFieldOperations,
  warrantySupport: warrantySupportOperations,
};

/**
 * The engine's data process (`serveDataProcess(process.parentPort, host)`): engine-kit's data
 * host over the engine's migration chain (section 3.3) and the sector's modules, with every
 * built module's operations. A module off answers `ENGINE_MODULE_OFF`; the module set must be
 * closed under the required edges or the start stops (S31).
 */
const createServiceDataHost = ({
  modules,
  sector = {},
  databaseFile = "service.db",
  timeZone = "Europe/Istanbul",
  now,
  texts,
  documentStylesheet = "",
}: ServiceDataHostOptions): DataHost => {
  assertModuleSet(modules);
  assertSectorTerms(sector.terms);
  const on = new Set(modules);
  const isModuleOn = (module: string): boolean => on.has(module);
  const sentences = serviceTexts(texts, termOf(sector.terms));
  // The company's moment a sample load moves back while it writes its past (section 10, N05).
  const sampleClock = createSampleClock();
  const registry = moduleTables([
    ...SERVICE_MIGRATION_CHAIN,
    ...(sector.modules ?? []),
  ]);
  let dataDirectory = "";
  const host = createEngineDataHost({
    engine: { name: "service", prefix: "service_" },
    modules: SERVICE_MIGRATION_CHAIN,
    records: [],
    isModuleOn,
    databaseFile,
    timeZone,
    ...(now === undefined ? {} : { now }),
    operations: (engine) => {
      const world = createServiceWorld(engine, {
        isModuleOn,
        term: termOf(sector.terms),
        texts: sentences,
        timeZone,
        stylesheet: documentStylesheet,
        defaultFlow: sector.defaultFlow ?? "workshop",
        ...(sector.workOrderPrefix === undefined
          ? {}
          : { workOrderPrefix: sector.workOrderPrefix }),
        settings: sector.settings ?? {},
        reports: sector.reports ?? [],
        clockShift: sampleClock.offset,
      });
      registerObjectCode(world);
      registerPackages(world);
      const ops: Record<string, (input?: unknown) => unknown> = Object.assign(
        {},
        coreOperations(world, {
          settings: { ...SERVICE_SETTINGS, ...sector.settings },
          terms: sector.terms ?? {},
          earlierFiles: () => earlierFiles(dataDirectory, databaseFile),
        }),
        ...Object.values(BUILT_MODULES).map((operations) => operations(world))
      );
      // The modules that work through the others' operations: intake writes through the
      // owners', transfer reads the records' lists, the sample script writes through them, the
      // search reads them. `outputs` installs the templates of the outputs every module
      // registered, intake's among them, so it comes after intake.
      return Object.assign(
        ops,
        intakeOperations(world, ops),
        deliveryOperations(world, ops),
        deviceOperations(world, sector.objectTypes ?? []),
        faultOperations(world),
        requestOperations(world, ops),
        fieldOperations(world, ops),
        externalOperations(world),
        warrantyOperations(world, ops),
        salesOperations(world, ops),
        requestRuleOperations(world, ops),
        requestTodayOperations(world),
        outputsOperations(world),
        transferOperations(world, ops),
        sampleOperations(world, ops, {
          script: sector.sample ?? SERVICE_SAMPLE_SCRIPT,
          clock: sampleClock,
          registry,
        }),
        removalOperations(world, registry),
        shellOperations(world, ops)
      );
    },
    sector: {
      modules: sector.modules ?? [],
      ...(sector.operations === undefined
        ? {}
        : { operations: sector.operations }),
    },
  });
  return {
    ...host,
    answer: (requestId, request) => {
      if (request.type === "init") {
        ({ dataDirectory } = request);
        setEarlierFileAside(dataDirectory, databaseFile, (now ?? Date.now)());
      }
      return host.answer(requestId, request);
    },
  };
};

export type { ServiceDataHostOptions, ServiceSector };
export { createServiceDataHost };
