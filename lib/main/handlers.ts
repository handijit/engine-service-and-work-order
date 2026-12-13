import { basename, join } from "node:path";

import { wireCell } from "@handijitcom/data";
import type { ReadResult } from "@handijitcom/data";
import type {
  BackupEntry,
  BackupService,
  BackupSettings,
} from "@handijitcom/data/node";
import { exportTables } from "@handijitcom/data/sheet";
import type { Handlers } from "@handijitcom/electron/main";
import type { BackupRequester } from "@handijitcom/engine-service-and-work-order";

import type { SERVICE_CONTRACT } from "./contract";
import { createOutputHandlers } from "./outputs";
import type { AttachmentPort, PrintPort } from "./outputs";

/** The layout composed at start (`composeSector`), as the page draws its frame. */
type ServiceLayout = {
  readonly name: string;
  readonly mark: string;
  readonly modules: string[];
  readonly groups: {
    id: string;
    label?: string;
    items: { id: string; label: string }[];
  }[];
  readonly addons: string[];
  /** The tour's stops (the engine's of the modules on, then the sector's). */
  readonly tour: { id: string; screen: string; title: string; text: string }[];
};

/** The part of Electron's `dialog` the handlers use. */
type DialogLike<Window> = {
  showOpenDialog: (
    window: Window,
    options: {
      title: string;
      filters?: { name: string; extensions: string[] }[];
      properties: (
        "openFile" | "openDirectory" | "createDirectory" | "multiSelections"
      )[];
    }
  ) => Promise<{ canceled: boolean; filePaths: string[] }>;
  showSaveDialog: (
    window: Window,
    options: {
      title: string;
      defaultPath: string;
      filters: { name: string; extensions: string[] }[];
    }
  ) => Promise<{ canceled: boolean; filePath?: string }>;
};

type ServiceHandlersOptions<Window> = {
  readonly data: BackupRequester;
  /** The backup and its settings, read when a call comes (they open once the app is ready). */
  readonly backup: () => BackupService<Record<string, unknown>>;
  readonly settings: () => {
    readonly get: () => Readonly<BackupSettings>;
    readonly set: (
      patch: Partial<BackupSettings>
    ) => Promise<Readonly<BackupSettings>>;
  };
  readonly layout: () => ServiceLayout;
  /** The data process's channels a page may call (`serviceChannels()` and the sector's). */
  readonly channels: ReadonlySet<string>;
  readonly dialog: DialogLike<Window>;
  readonly window: () => Window;
  readonly writeFile: (path: string, bytes: Uint8Array) => Promise<void>;
  /** The company's day, for a file's default name. */
  readonly today: () => string;
  /** The printer and the PDF (`@handijitcom/print/electron` over a hidden window). */
  readonly print: PrintPort;
  /** domain-attachment's service in main (files, thumbnails). */
  readonly attachments: AttachmentPort;
};

type ServiceHandlers = Handlers<typeof SERVICE_CONTRACT>;

const entryOf = ({ fileName, kind, size, createdAt }: BackupEntry) => ({
  fileName,
  kind,
  size,
  createdAt,
});

/** The most rows of a spreadsheet an import's dry run reads. */
const MAX_IMPORT_ROWS = 50_000;

/**
 * Main's handlers of `SERVICE_CONTRACT`: a page's operation passed on to the data process (only a
 * page's channel: an internal one or an unknown one is refused `FORBIDDEN`, reason
 * `channelUnknown`), the layout, the backup and its settings, the Excel file and the spreadsheet
 * of an import's dry run. Files are chosen in the system's dialogs; their paths stay in main.
 */
const createServiceHandlers = <Window>({
  data,
  backup,
  settings,
  layout,
  channels,
  dialog,
  window,
  writeFile,
  today,
  print,
  attachments,
}: ServiceHandlersOptions<Window>): ServiceHandlers => {
  const openOne = async (
    title: string,
    filters: { name: string; extensions: string[] }[]
  ): Promise<string | null> => {
    const chosen = await dialog.showOpenDialog(window(), {
      title,
      filters,
      properties: ["openFile"],
    });
    return chosen.canceled ? null : (chosen.filePaths[0] ?? null);
  };
  return {
    ...createOutputHandlers({
      data,
      dialog,
      window,
      writeFile,
      print,
      attachments,
    }),
    "service:invoke": async ({ channel, input }) =>
      channels.has(channel)
        ? data.request({ type: "op", channel, input, actorId: null })
        : {
            ok: false,
            code: "FORBIDDEN",
            message: "Bu işlem bu programda yok.",
            fields: [],
            details: { reason: "channelUnknown", channel },
          },
    "service:layout": () => layout(),
    "backup:list": async () => (await backup().list()).map(entryOf),
    "backup:create": async () => entryOf(await backup().create("manual")),
    "backup:restore": async ({ fileName }) => {
      const path =
        fileName === undefined
          ? await openOne("Geri yüklenecek yedeği seçin", [
              { name: "Yedek", extensions: ["zip"] },
            ])
          : join(backup().directory, basename(fileName));
      if (path === null) return { restored: false, journalOk: null };
      await backup().restore(path);
      const integrity = await data.request<{
        ok: boolean;
        value?: { journal: { ok: boolean } };
      }>({ type: "op", channel: "transfer.integrity", actorId: null });
      return {
        restored: true,
        journalOk: integrity.ok ? (integrity.value?.journal.ok ?? null) : null,
      };
    },
    "backup:settings": () => settings().get(),
    "backup:save-settings": (patch) => settings().set(patch),
    "backup:choose-folder": async () => {
      const chosen = await dialog.showOpenDialog(window(), {
        title: "Yedeğin kopyalanacağı ikinci klasörü seçin",
        properties: ["openDirectory", "createDirectory"],
      });
      return chosen.canceled || chosen.filePaths[0] === undefined
        ? settings().get()
        : settings().set({
            extraFolder: chosen.filePaths[0],
            extraFolderError: null,
          });
    },
    "transfer:export-excel": async ({ kinds }) => {
      const answer = await data.request<{ ok: boolean; value?: unknown[] }>({
        type: "op",
        channel: "transfer.export.tables",
        input: kinds === undefined ? {} : { kinds },
        actorId: null,
      });
      if (!answer.ok) return { fileName: null };
      const chosen = await dialog.showSaveDialog(window(), {
        title: "Excel dosyasını kaydedin",
        defaultPath: `aktarim-${today()}.xlsx`,
        filters: [{ name: "Excel", extensions: ["xlsx"] }],
      });
      if (chosen.canceled || chosen.filePath === undefined)
        return { fileName: null };
      await writeFile(
        chosen.filePath,
        exportTables(answer.value as never, "xlsx")
      );
      return { fileName: basename(chosen.filePath) };
    },
    "transfer:read-sheet": async () => {
      const path = await openOne("İçe aktarılacak dosyayı seçin", [
        { name: "Excel ya da CSV", extensions: ["xlsx", "xls", "csv", "txt"] },
      ]);
      if (path === null) return { fileName: null, sheets: [], error: null };
      const read = await data.request<ReadResult>({
        type: "read-sheet",
        path,
        maxRows: MAX_IMPORT_ROWS,
      });
      return read.ok
        ? {
            fileName: basename(path),
            sheets: read.sheets.map((sheet) => ({
              name: sheet.name,
              rows: sheet.rows.map((cells) => cells.map(wireCell)),
            })),
            error: null,
          }
        : { fileName: basename(path), sheets: [], error: read.message };
    },
  };
};

export type {
  DialogLike,
  ServiceHandlers,
  ServiceHandlersOptions,
  ServiceLayout,
};
export { createServiceHandlers, MAX_IMPORT_ROWS };
