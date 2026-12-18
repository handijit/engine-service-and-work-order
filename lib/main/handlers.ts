import { basename } from "node:path";

import { wireCell } from "@handijitcom/data";
import type { ReadResult } from "@handijitcom/data";
import { exportTables } from "@handijitcom/data/sheet";
import type { Handlers } from "@handijitcom/electron/main";
import type { BackupRequester } from "@handijitcom/engine-service-and-work-order";

import type { SERVICE_CONTRACT } from "./contract";
import { createOutputHandlers } from "./outputs";
import type { AttachmentPort } from "./outputs";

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
  readonly dialog: DialogLike<Window>;
  readonly window: () => Window;
  readonly writeFile: (path: string, bytes: Uint8Array) => Promise<void>;
  /** The company's day, for a file's default name. */
  readonly today: () => string;
  /** domain-attachment's service in main (files, thumbnails). */
  readonly attachments: AttachmentPort;
  /** The trial and the read-only mode (app-kit's program guard), in front of every write. */
  readonly guard: {
    readonly check: (channel: string) => Promise<{
      readonly code: string;
      readonly message: string;
      readonly details?: { readonly reason?: string };
    } | null>;
  };
};

type ServiceHandlers = Handlers<typeof SERVICE_CONTRACT>;

/** The most rows of a spreadsheet an import's dry run reads. */
const MAX_IMPORT_ROWS = 50_000;

/**
 * The engine's own main-side handlers (`startProgram`'s `extension`, engine 3.0): the printouts
 * (rendered for the page's DocumentPreview, Excel), the attachments and the signature (each write past the trial's guard),
 * the Excel export and the spreadsheet of an import's dry run. Files are chosen in the system's
 * dialogs; their paths stay in main.
 */
const createServiceExtensionHandlers = <Window>({
  data,
  dialog,
  window,
  writeFile,
  today,
  attachments,
  guard,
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
  const outputs = createOutputHandlers({
    data,
    dialog,
    window,
    writeFile,
    attachments,
  });
  return {
    ...outputs,
    // Main's own writes pass the same guard; a refusal is their typed answer's message.
    "attachments:add": async (input, event) => {
      const refused = await guard.check("attachments:add");
      if (refused === null) return outputs["attachments:add"](input, event);
      return {
        outcomes: [
          {
            status: "rejected",
            fileName: "",
            code: refused.code,
            reason: refused.details?.reason,
            message: refused.message,
          },
        ],
      };
    },
    "attachments:photos": async (input, event) => {
      const refused = await guard.check("attachments:photos");
      if (refused === null) return outputs["attachments:photos"](input, event);
      return {
        outcomes: [
          {
            status: "rejected",
            fileName: "",
            code: refused.code,
            reason: refused.details?.reason,
            message: refused.message,
          },
        ],
      };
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

export type { DialogLike, ServiceHandlers, ServiceHandlersOptions };
export { createServiceExtensionHandlers, MAX_IMPORT_ROWS };
