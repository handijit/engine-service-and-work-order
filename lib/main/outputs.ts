import { basename } from "node:path";

import { exportTables } from "@handijitcom/data/sheet";
import type { BackupRequester } from "@handijitcom/engine-service-and-work-order";

import type { DialogLike, ServiceHandlers } from "./handlers";

/** The channels these handlers answer (`SERVICE_CONTRACT`'s). */
type OutputHandlers = Pick<
  ServiceHandlers,
  | "outputs:print"
  | "outputs:pdf"
  | "outputs:merge"
  | "outputs:excel"
  | "outputs:printers"
  | "attachments:add"
>;

/** A printable document as the data process renders it (`outputs.render`, `outputs.merge`). */
type Printed = {
  readonly html: string;
  readonly paper: string;
  readonly widthMm: number;
  readonly heightMm: number;
};

/** A print job: a document on a paper (`"content"`: a roll as long as the document). */
type PrintJob = {
  readonly html: string;
  readonly widthMm: number;
  readonly heightMm: number | "content";
};

/** `@handijitcom/print/electron` over the program's hidden print window. */
type PrintPort = {
  readonly toPdf: (job: PrintJob) => Promise<Uint8Array>;
  readonly print: (job: PrintJob & { deviceName?: string }) => Promise<void>;
  readonly printers: () => Promise<
    { name: string; displayName: string; description: string }[]
  >;
};

/** The part of domain-attachment's `AttachmentService` (`/node`) main's `attachments:add` uses. */
type AttachmentPort = {
  readonly attachFiles: (input: {
    entity: { type: string; id: string };
    paths: readonly string[];
    tag?: string;
    angle?: string;
    category?: string;
  }) => Promise<readonly unknown[]>;
};

type OutputHandlersOptions<Window> = {
  readonly data: BackupRequester;
  readonly dialog: DialogLike<Window>;
  readonly window: () => Window;
  readonly writeFile: (path: string, bytes: Uint8Array) => Promise<void>;
  readonly print: PrintPort;
  readonly attachments: AttachmentPort;
};

type Answer<T> = { ok: boolean; value?: T; message?: string };
type Item = {
  output: string;
  record: string;
  layout?: string | undefined;
  params?: Record<string, unknown> | undefined;
};

/** A roll prints as long as its document; a sheet at its size. */
const jobOf = ({ html, paper, widthMm, heightMm }: Printed): PrintJob => ({
  html,
  widthMm,
  heightMm: paper.startsWith("receipt") ? "content" : heightMm,
});

/**
 * Main's output and attachment channels (section 5.2: `outputs.print`, `outputs.merge`,
 * `attachments.add`): a document the data process renders is printed on a system printer without
 * a dialog, saved as a PDF, several records of one output merged into one PDF, an output's Excel
 * file written (`@handijitcom/data/sheet`), and files the user picks attached to a record. Paths
 * stay in main; a refusal of the data process comes back as its sentence (`error`).
 *
 * The print queue of `@handijitcom/print` (a printer's fallback, retries) comes with the label
 * printers (M3); a document goes straight to the system printer meanwhile.
 */
const createOutputHandlers = <Window>({
  data,
  dialog,
  window,
  writeFile,
  print,
  attachments,
}: OutputHandlersOptions<Window>): OutputHandlers => {
  const op = <T>(channel: string, input: unknown): Promise<Answer<T>> =>
    data.request<Answer<T>>({ type: "op", channel, input, actorId: null });
  const saveAs = async (
    title: string,
    defaultPath: string,
    filter: { name: string; extensions: string[] },
    bytes: () => Promise<Uint8Array>
  ): Promise<{ fileName: string | null; error: string | null }> => {
    const chosen = await dialog.showSaveDialog(window(), {
      title,
      defaultPath,
      filters: [filter],
    });
    if (chosen.canceled || chosen.filePath === undefined)
      return { fileName: null, error: null };
    await writeFile(chosen.filePath, await bytes());
    return { fileName: basename(chosen.filePath), error: null };
  };
  const savePdf = async (
    channel: string,
    input: unknown,
    name: string
  ): Promise<{ fileName: string | null; error: string | null }> => {
    const answer = await op<Printed>(channel, input);
    if (!answer.ok) return { fileName: null, error: answer.message ?? null };
    const printed = answer.value as Printed;
    return saveAs(
      "PDF dosyasını kaydedin",
      `${name}.pdf`,
      { name: "PDF", extensions: ["pdf"] },
      () => print.toPdf(jobOf(printed))
    );
  };
  return {
    "outputs:print": async ({
      printer,
      ...item
    }: Item & { printer?: string | undefined }) => {
      const answer = await op<Printed>("outputs.render", item);
      if (!answer.ok) return { printed: false, error: answer.message ?? null };
      await print.print({
        ...jobOf(answer.value as Printed),
        ...(printer === undefined ? {} : { deviceName: printer }),
      });
      return { printed: true, error: null };
    },
    "outputs:pdf": (item: Item) => savePdf("outputs.render", item, item.output),
    "outputs:merge": ({ items }: { items: Item[] }) =>
      savePdf("outputs.merge", { items }, (items[0] as Item).output),
    "outputs:excel": async (item: Omit<Item, "layout">) => {
      const answer = await op<{ fileName: string; tables: unknown[] }>(
        "outputs.excel",
        item
      );
      if (!answer.ok) return { fileName: null, error: answer.message ?? null };
      const file = answer.value as { fileName: string; tables: unknown[] };
      return saveAs(
        "Excel dosyasını kaydedin",
        file.fileName,
        { name: "Excel", extensions: ["xlsx"] },
        () => Promise.resolve(exportTables(file.tables as never, "xlsx"))
      );
    },
    "outputs:printers": () => print.printers(),
    "attachments:add": async ({
      entity,
      ...options
    }: {
      entity: { type: string; id: string };
      tag?: string | undefined;
      angle?: string | undefined;
      category?: string | undefined;
    }) => {
      const chosen = await dialog.showOpenDialog(window(), {
        title: "Eklenecek dosyaları seçin",
        properties: ["openFile", "multiSelections"],
      });
      if (chosen.canceled || chosen.filePaths.length === 0)
        return { outcomes: [] };
      return {
        outcomes: [
          ...(await attachments.attachFiles({
            entity,
            paths: chosen.filePaths,
            ...Object.fromEntries(
              Object.entries(options).filter(([, value]) => value !== undefined)
            ),
          })),
        ],
      };
    },
  };
};

export type { AttachmentPort, PrintJob, PrintPort };
export { createOutputHandlers };
