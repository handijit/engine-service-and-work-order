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
  /** domain-attachment's service in main (files, thumbnails). */
  readonly attachments: AttachmentPort;
  /** The page's half of the same service (`createAttachmentDispatcher`), its own guard in front. */
  readonly files: (
    method: string,
    args: readonly unknown[]
  ) => Promise<unknown>;
  /** The license's read-only mode (app-kit's program guard), in front of every write. */
  readonly guard: {
    readonly check: (channel: string) => {
      readonly code: string;
      readonly message: string;
      readonly details?: { readonly reason?: string };
    } | null;
  };
};

type ServiceHandlers = Handlers<typeof SERVICE_CONTRACT>;

/**
 * The engine's own main-side handlers (`startProgram`'s `extension`, engine 3.0): the printouts
 * (rendered for the page's DocumentPreview, Excel), the attachments (each write past
 * the license's guard). Files are chosen in the system's dialogs; their paths stay in main. The
 * records' Excel file and an import's spreadsheet are app-kit's own channels.
 */
const createServiceExtensionHandlers = <Window>({
  data,
  dialog,
  window,
  writeFile,
  attachments,
  files,
  guard,
}: ServiceHandlersOptions<Window>): ServiceHandlers => {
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
    "attachments:files": ({ method, args }) => files(method, args),
    // Asked right after a deletion: nothing is on its way to a record, so no file is spared.
    "attachments:cleanup": async () => {
      const { removedFiles } = await attachments.cleanup({ graceMs: 0 });
      return { removedFiles };
    },
    "attachments:photos": async (input, event) => {
      const refused = guard.check("attachments:photos");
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
  };
};

export type { DialogLike, ServiceHandlers, ServiceHandlersOptions };
export { createServiceExtensionHandlers };
