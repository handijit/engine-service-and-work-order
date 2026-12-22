import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { Job } from "@handijitcom/app-kit/main";
import type { ProgramOptions } from "@handijitcom/app-kit/program";
import {
  createAttachmentDispatcher,
  createRecordsOverData,
} from "@handijitcom/domain-attachment";
import {
  createAttachmentPageService,
  createNativeImageCodec,
} from "@handijitcom/domain-attachment/electron";
import {
  backupAttachments,
  createAttachmentService,
  createFileStore,
} from "@handijitcom/domain-attachment/node";
import {
  SERVICE_EXTENSION_CHANNELS,
  SERVICE_INTERNAL_CHANNELS,
  serviceChannels,
  serviceWriteChannels,
} from "@handijitcom/engine-service-and-work-order";
import { app, nativeImage, shell } from "electron";

import { SERVICE_CONTRACT } from "./contract";
import { createServiceExtensionHandlers } from "./handlers";
import { serviceJobs } from "./jobs";
import type { SectorSettings } from "./jobs";
import { operationCall } from "./operation-call";
import type { OperationCall } from "./operation-call";

/**
 * Main's own writes (files attached): refused while the license is read-only. Reads and writes of a
 * record's files travel on one channel, so its writes go by a name of their own.
 */
const MAIN_WRITE_CHANNELS = Object.freeze([
  "attachments:write",
  "attachments:photos",
]);

type ExtensionChannel = (typeof SERVICE_EXTENSION_CHANNELS)[number];

const pick = <T extends Record<string, unknown>>(
  table: T
): Pick<T, ExtensionChannel> =>
  Object.fromEntries(
    SERVICE_EXTENSION_CHANNELS.map((channel) => [channel, table[channel]])
  ) as never;

/** The extension's contract (a part of the engine's main contract). */
const SERVICE_EXTENSION_CONTRACT = {
  invoke: pick(SERVICE_CONTRACT.invoke),
  events: {},
};

/** The company's day in its time zone (`YYYY-MM-DD`). */
const dayIn = (timeZone: string): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());

type Extension = NonNullable<ProgramOptions["extension"]>;
type ExtensionContext = Parameters<Extension["handlers"]>[0];

/** The handlers of the engine's main-side channels over `startProgram`'s context. */
const serviceExtensionHandlers = (
  { data, window, dialog, folders, guard }: ExtensionContext,
  timeZone: string
) => {
  const attachments = createAttachmentService({
    records: createRecordsOverData({
      request: (message) => data.request(message),
    }),
    files: createFileStore({ directory: folders.attachments }),
    codec: createNativeImageCodec(nativeImage as never, {
      platform: process.platform,
    }),
    openDirectory: join(app.getPath("userData"), "acilan-belgeler"),
    timeZone,
  });
  // The read-only copies opened in the last run; one still open elsewhere goes next time.
  void attachments.clearOpenCopies().catch(() => undefined);
  return createServiceExtensionHandlers({
    data,
    dialog: dialog as never,
    window: window as never,
    writeFile: (path, bytes) => writeFile(path, bytes),
    today: () => dayIn(timeZone),
    attachments,
    files: createAttachmentDispatcher(
      createAttachmentPageService({
        service: attachments,
        dialog: dialog as never,
        shell,
        window: window as never,
      }),
      { readOnly: () => guard.check("attachments:write") !== null }
    ),
    guard: guard as never,
  });
};

/** What a service program says of itself to the engine's part of its start. */
type ServiceStartOptions = {
  /** The program's module set (the data process gets the same one). */
  readonly modules: readonly string[];
  /**
   * The sector's settings (`ServiceSector.settings`): the scheduled jobs they leave out (storage
   * contracts alone plan no visits). Default none.
   */
  readonly settings?: SectorSettings;
  /** The sector's install in the company's file, through the engine's operations. */
  readonly setup?: (call: OperationCall) => Promise<void>;
  /** The company's time zone. Default `Europe/Istanbul`. */
  readonly timeZone?: string;
};

/**
 * The engine's part of `startProgram`'s options (engine 3.0): the page's channels and those that
 * write (refused while the license is read-only), the modules' scheduled jobs, the attachments in the
 * backup, the main-side channels (`extension`: the printouts rendered for the page, attachments, files) and the sector's
 * install. A program spreads it into its own `startProgram` call beside its identity, paths,
 * license and updater.
 */
const serviceProgramOptions = ({
  modules,
  settings = {},
  setup,
  timeZone = "Europe/Istanbul",
}: ServiceStartOptions): Pick<
  ProgramOptions,
  | "channels"
  | "writeChannels"
  | "jobs"
  | "backupAttachments"
  | "extension"
  | "setup"
> => {
  const internal = new Set(SERVICE_INTERNAL_CHANNELS);
  return {
    channels: serviceChannels().filter((channel) => !internal.has(channel)),
    writeChannels: [...serviceWriteChannels(), ...MAIN_WRITE_CHANNELS],
    jobs: (client) => serviceJobs(client, modules, settings) as Job[],
    backupAttachments: (folder) => backupAttachments({ directory: folder }),
    extension: {
      contract: SERVICE_EXTENSION_CONTRACT,
      handlers: (context) =>
        serviceExtensionHandlers(context, timeZone) as never,
    } as Extension,
    setup: async (client) => {
      await setup?.(operationCall((message) => client.request(message)));
    },
  };
};

export type { ServiceStartOptions };
export {
  MAIN_WRITE_CHANNELS,
  SERVICE_EXTENSION_CONTRACT,
  serviceProgramOptions,
};
