import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { bindSchedulerTray, createScheduler } from "@handijitcom/app-kit/main";
import type { Scheduler, StoredJob } from "@handijitcom/app-kit/main";
import { createDataClient, forkDataProcess } from "@handijitcom/data/electron";
import type { DataClient } from "@handijitcom/data/electron";
import { createCompanyRegistry } from "@handijitcom/data/node";
import type { BackupService } from "@handijitcom/data/node";
import {
  createAttachmentService,
  createFileStore,
} from "@handijitcom/domain-attachment/node";
import { createNativeImageCodec } from "@handijitcom/domain-attachment/electron";
import { createRecordsOverData } from "@handijitcom/domain-attachment";
import { authContract, createAuth } from "@handijitcom/electron/auth";
import type { Auth, AuthOptions } from "@handijitcom/electron/auth";
import {
  createSettingsStore,
  createTray,
  startApp,
} from "@handijitcom/electron/main";
import type {
  AppContext,
  Logger,
  SettingsStore,
} from "@handijitcom/electron/main";
import { composeSector, composeTrialCounters } from "@handijitcom/engine-kit";
import type { Sector } from "@handijitcom/engine-kit";
import type { GlyphName } from "@handijitcom/program-identity";
import {
  BACKUP_KEEP_AUTO,
  SERVICE_INTERNAL_CHANNELS,
  serviceChannels,
  serviceShell,
  serviceWriteChannels,
  SERVICE_TRIAL_COUNTERS,
} from "@handijitcom/engine-service-and-work-order";
import {
  createAddonPredicate,
  createSubscription,
  registerSubscriptionIpc,
} from "@handijitcom/subscription/main";
import type {
  Subscription,
  SubscriptionOptions,
} from "@handijitcom/subscription/main";
import {
  listSystemPrinters,
  printHtmlSilently,
  printHtmlToPdf,
  PRINT_WINDOW_OPTIONS,
} from "@handijitcom/print/electron";
import {
  app,
  BrowserWindow,
  dialog,
  nativeImage,
  utilityProcess,
} from "electron";
import { z } from "zod";

import { createServiceBackup } from "./backup";
import type { ServiceBackup } from "./backup";
import { SERVICE_CONTRACT } from "./contract";
import { createServiceHandlers } from "./handlers";
import type { ServiceLayout } from "./handlers";
import { serviceJobs } from "./jobs";
import { operationCall } from "./operation-call";
import type { OperationCall } from "./operation-call";
import { createServiceGuard, MAIN_WRITE_CHANNELS } from "./trial";

/** What a service program is: its sector package and its identity (FAZ4 section 1). */
type ServiceProgramOptions = {
  /**
   * The program's slug and id (`oto-servis`, D36): its license, its backups, and its logo's
   * pictogram in program-identity's registry.
   */
  readonly product: string;
  /** What the user sees: the name (D28), the logo (D35), the tray's icon. */
  readonly identity: {
    readonly name: string;
    /**
     * The logo's pictogram (program-identity's `GlyphName`); none: the registry's for `product`.
     */
    readonly glyph?: GlyphName;
    /**
     * The logo's letters (D27), drawn only when there is no pictogram.
     * @deprecated D35 draws the logo from the pictogram; give `glyph` or a registered `product`.
     */
    readonly mark?: string;
    /** An absolute path of the tray icon; none: no tray. */
    readonly trayIcon?: string;
  };
  /** The program's module set (the data process gets the same one). */
  readonly modules: readonly string[];
  /** The sector package (`defineSector`); none: the engine as it is. */
  readonly sector?: Sector;
  /** The bundled files: the page's folder, the preload, the data process's entry. */
  readonly paths: {
    readonly renderer: string;
    readonly preload: string;
    readonly dataProcess: string;
  };
  /** The sector's own page channels, beside the engine's. */
  readonly channels?: readonly string[];
  /** Those of the sector's channels that write: refused in read-only mode (ORTAK section 11). */
  readonly writeChannels?: readonly string[];
  /** handijit's desktop sign-in (`@handijitcom/electron/auth`). */
  readonly auth: AuthOptions;
  /** The subscription's settings beside the product and the session (keys, store, fetch). */
  readonly subscription?: Omit<SubscriptionOptions, "product" | "auth">;
  /**
   * Wires the updater (`@handijitcom/electron/update`'s `createUpdater` and `registerUpdateIpc`)
   * once the window's security is up. None: no updates (the host).
   */
  readonly updater?: (context: AppContext<typeof SERVICE_IPC_CONTRACT>) => void;
  /** The first company's name, when the installation has none. Default "Firmam". */
  readonly firstCompanyName?: string;
  /** The company's time zone, for the scheduler. Default `Europe/Istanbul`. */
  readonly timeZone?: string;
  /**
   * The sector's install in the company's file (engine document section 8 `lists`, `forms`,
   * "kurulumda"): its work order types, its form templates, its presets, written through the
   * engine's operations. Awaited once the file is open and before the first window, so no screen
   * reads a list it has not written yet; a refusal stops the start. It runs at every start, so
   * it keeps its own mark of what it wrote.
   */
  readonly setup?: (call: OperationCall) => Promise<void>;
};

/** A running service program. */
type ServiceProgram = {
  readonly context: AppContext<typeof SERVICE_IPC_CONTRACT>;
  readonly data: DataClient;
  readonly backup: BackupService<Record<string, unknown>>;
  readonly scheduler: Scheduler;
  readonly subscription: Subscription;
  readonly auth: Auth;
  readonly layout: () => ServiceLayout;
};

/** Main's contract: the session's channels and the engine's (the subscription adds its own). */
const SERVICE_IPC_CONTRACT = {
  invoke: { ...authContract.invoke, ...SERVICE_CONTRACT.invoke },
  events: { ...authContract.events, ...SERVICE_CONTRACT.events },
};

const backupSettingsSchema = z.object({
  autoEnabled: z.boolean().default(true),
  keepAuto: z.number().int().min(1).max(365).default(BACKUP_KEEP_AUTO),
  extraFolder: z.string().nullable().default(null),
  lastAutoAt: z.number().nullable().default(null),
  extraFolderError: z.string().nullable().default(null),
});

const jobsSchema = z.object({
  jobs: z
    .record(
      z.string(),
      z.object({
        lastRunAt: z.string().nullable(),
        lastOkAt: z.string().nullable(),
        lastResult: z.enum(["ok", "failed"]).nullable(),
        lastError: z.string().nullable(),
      })
    )
    .default({}),
});

/** The company's day in its time zone (`YYYY-MM-DD`). */
const dayIn = (timeZone: string): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());

/**
 * Starts a service program (FAZ4 section 1: one function, so no program copies the start):
 * the development data folder when unpackaged (ELECTRON_APP section 8), the company registry
 * (`companies/<id>/{data.sqlite, attachments, backups}`, ORTAK section 1), the data process in
 * Electron's utility process, the session and the subscription (`createAddonPredicate` →
 * `composeSector({ isAddonEnabled })`, once at start: a newly bought add-on asks for a restart),
 * the trial's guard (ORTAK section 11: a write refused `LIMIT_REACHED` at a trial limit and
 * `NOT_ENTITLED` once no licence is in force, the read-only mode; reading, reports, backups and
 * exports stay open), the backup with its automatic job and the modules' jobs (section 5.3) on
 * app-kit's scheduler, the backup at close, the tray, the updater hook, then the window. A
 * restart (`service:restart`) relaunches the program. The sector's install (`setup`) runs once
 * the file is open, before the window. Resolves null when another instance already runs.
 */
const startServiceProgram = async (
  options: ServiceProgramOptions
): Promise<ServiceProgram | null> => {
  const { identity, product, modules, paths } = options;
  const timeZone = options.timeZone ?? "Europe/Istanbul";
  if (!app.isPackaged)
    app.setPath(
      "userData",
      join(app.getPath("appData"), `${identity.name} (geliştirme)`)
    );
  const userData = app.getPath("userData");
  const registry = createCompanyRegistry({ root: userData });
  const company =
    registry.list()[0] ??
    registry.create({ name: options.firstCompanyName ?? "Firmam" });
  registry.markOpened(company.id);
  const folders = registry.paths(company.id);

  let logger: Logger | null = null;
  const log = {
    warn: (message: string, context?: Record<string, unknown>) =>
      logger?.warn(message, context),
    error: (message: string, context?: Record<string, unknown>) =>
      logger?.error(message, context),
  };
  const onError = (cause: unknown): void => {
    log.error("service program", { cause: String(cause) });
  };

  const data = createDataClient({
    spawn: () =>
      forkDataProcess(utilityProcess, paths.dataProcess, {
        serviceName: `${identity.name} veri`,
      }),
    init: {
      type: "init",
      dataDirectory: folders.folder,
      backupDirectory: folders.backups,
    },
    logger: log,
  });
  // Nothing is awaited before `startApp`: its scheme registration must come before `ready`.
  // The settings files, the backup and the scheduler open in `beforeWindow`.
  let parts: {
    readonly settings: SettingsStore<z.infer<typeof backupSettingsSchema>>;
    readonly backup: ServiceBackup;
    readonly scheduler: Scheduler;
  } | null = null;
  const ready = (): NonNullable<typeof parts> =>
    parts as NonNullable<typeof parts>;
  const openParts = async (): Promise<NonNullable<typeof parts>> => {
    const [backupSettings, jobs] = await Promise.all([
      createSettingsStore({
        schema: backupSettingsSchema,
        directory: folders.folder,
        fileName: "backup.json",
      }),
      createSettingsStore({
        schema: jobsSchema,
        directory: userData,
        fileName: "jobs.json",
      }),
    ]);
    const backup = createServiceBackup({
      data,
      paths: folders,
      program: {
        slug: product,
        productName: identity.name,
        version: app.getVersion(),
      },
      settings: backupSettings,
      onError,
    });
    const scheduler = createScheduler({
      store: {
        load: () => jobs.get().jobs as Record<string, StoredJob>,
        save: (next) => jobs.set({ jobs: next }),
      },
      timeZone,
      onError: (job, cause) =>
        log.error(`job ${job.id}`, { cause: String(cause) }),
    });
    scheduler.register(backup.job);
    for (const job of serviceJobs(data, modules)) scheduler.register(job);
    return { settings: backupSettings, backup, scheduler };
  };

  const auth = createAuth(options.auth);
  const subscription = createSubscription({
    product,
    auth,
    ...options.subscription,
  });
  // domain-attachment's service in main: its records through the data process, its files in
  // the company's folder, thumbnails from Electron's nativeImage.
  const attachments = createAttachmentService({
    records: createRecordsOverData({
      request: (message) => data.request(message),
    }),
    files: createFileStore({ directory: folders.attachments }),
    codec: createNativeImageCodec(nativeImage as never, {
      platform: process.platform,
    }),
    openDirectory: join(userData, "acilan-belgeler"),
    timeZone,
  });
  // A bought add-on attaches at start (`composeSector`): the page asks for a restart.
  const restart = (): void => {
    app.relaunch();
    app.quit();
  };
  const guard = createServiceGuard({
    data,
    license: subscription,
    counters: composeTrialCounters({
      counters: SERVICE_TRIAL_COUNTERS,
      ...(options.sector === undefined ? {} : { sector: options.sector }),
    }).counters,
    writes: [
      ...serviceWriteChannels(),
      ...MAIN_WRITE_CHANNELS,
      ...(options.writeChannels ?? []),
    ],
  });
  const printWindow = () => new BrowserWindow(PRINT_WINDOW_OPTIONS) as never;
  const internal = new Set(SERVICE_INTERNAL_CHANNELS);
  const channels = new Set(
    [...serviceChannels(), ...(options.channels ?? [])].filter(
      (channel) => !internal.has(channel)
    )
  );
  let layout: ServiceLayout = {
    name: identity.name,
    mark: identity.mark ?? "",
    product,
    ...(identity.glyph === undefined ? {} : { glyph: identity.glyph }),
    modules: [...modules],
    groups: [],
    addons: [],
    tour: [],
  };

  const context = await startApp({
    contract: SERVICE_IPC_CONTRACT,
    rendererRoot: paths.renderer,
    window: {
      preload: paths.preload,
      width: 1280,
      height: 800,
      title: identity.name,
    },
    handlers: (app) => ({
      ...auth.handlers,
      ...createServiceHandlers({
        data,
        backup: () => ready().backup.service,
        settings: () => ready().settings,
        layout: () => layout,
        channels,
        dialog,
        window: () => app.showWindow(),
        writeFile: (path, bytes) => writeFile(path, bytes),
        today: () => dayIn(timeZone),
        print: {
          toPdf: (job) => printHtmlToPdf(printWindow, job),
          print: (job) => printHtmlSilently(printWindow, job),
          printers: () => listSystemPrinters(app.showWindow().webContents),
        },
        attachments,
        guard,
        restart,
      }),
    }),
    beforeWindow: async (started) => {
      logger = started.logger;
      parts = await openParts();
      const { scheduler } = parts;
      auth.attach(started);
      registerSubscriptionIpc({ subscription, policy: started.policy });
      await subscription.start();
      const isAddonEnabled = createAddonPredicate(subscription.license());
      const renamed = options.sector?.rename ?? {};
      const composed = composeSector({
        engine: serviceShell(modules),
        ...(options.sector === undefined ? {} : { sector: options.sector }),
        isAddonEnabled,
      });
      layout = {
        ...layout,
        groups: composed.groups.map((group) => ({
          id: group.id,
          ...(group.label === undefined ? {} : { label: group.label }),
          // A section named by a term takes the sector's word, unless the sector renamed it.
          items: group.items.map(({ id, label, term }) => ({
            id,
            label:
              term === undefined || Object.hasOwn(renamed, id)
                ? label
                : composed.term(term),
          })),
        })),
        addons: [...(subscription.license()?.claims.addons ?? [])].filter(
          isAddonEnabled
        ),
        tour: composed.points.tour.map(({ id, screen, title, text }) => ({
          id,
          screen,
          title,
          text,
        })),
      };
      await data.whenReady();
      await data.request({
        type: "op",
        channel: "shell.company.ensure",
        input: { id: company.id, name: company.name },
      });
      await options.setup?.(operationCall((message) => data.request(message)));
      if (identity.trayIcon !== undefined) {
        // `@handijitcom/electron`'s tray: "Aç" shows the window, the scheduler's items between.
        bindSchedulerTray({
          scheduler,
          programName: identity.name,
          tray: createTray({
            icon: identity.trayIcon,
            tooltip: identity.name,
            onOpen: () => started.showWindow(),
          }),
        });
      }
      await scheduler.start();
      options.updater?.(started);
    },
  });
  if (context === null) return null;
  const { backup, scheduler } = ready();

  // ELECTRON_APP section 7: the quit waits for the scheduler, the backup at close and the data
  // process, then quits again on the next turn.
  let closed = false;
  app.on("before-quit", (event) => {
    if (closed) return;
    event.preventDefault();
    closed = true;
    void (async () => {
      // The scheduler first: it waits for a run still going, and starts none after the backup.
      await scheduler.stop();
      await backup.atClose();
      await data.stop();
    })()
      .catch(onError)
      .finally(() => setImmediate(() => app.quit()));
  });

  return {
    context,
    data,
    backup: backup.service,
    scheduler,
    subscription,
    auth,
    layout: () => layout,
  };
};

export type { ServiceProgram, ServiceProgramOptions };
export { SERVICE_IPC_CONTRACT, startServiceProgram };
