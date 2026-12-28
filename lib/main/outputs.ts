import { basename } from "node:path";

import { outputFileName } from "@handijitcom/app-kit";
import type { OutputName } from "@handijitcom/app-kit";
import { exportTables } from "@handijitcom/data/sheet";
import { SERVICE_OUTPUTS } from "@handijitcom/engine-service-and-work-order";
import type { BackupRequester } from "@handijitcom/engine-service-and-work-order";

import type { DialogLike, ServiceHandlers } from "./handlers";

/** The channels these handlers answer (`SERVICE_CONTRACT`'s). */
type OutputHandlers = Pick<
  ServiceHandlers,
  | "outputs:render"
  | "outputs:excel"
  | "outputs:e-invoice"
  | "attachments:photos"
>;

/** A printable document as the data process renders it (`outputs.render`, `outputs.merge`). */
type Printed = {
  readonly html: string;
  readonly title?: string;
  /** The parts of its file's name. */
  readonly fileName?: OutputName;
  readonly paper: string;
  readonly widthMm: number;
  readonly heightMm: number;
};

/** An output's tables with the name of their file. */
type ExcelFile = {
  readonly fileName: OutputName;
  readonly tables: unknown[];
};

type Entity = { type: string; id: string };

/**
 * The part of domain-attachment's `AttachmentService` (`/node`) main uses itself: a drop zone's
 * photos and a record's images for a printout. The page's files go through its page service.
 */
type AttachmentPort = {
  /** Forgets the files no record uses and takes them out of the folder. */
  readonly cleanup: (options?: {
    graceMs?: number;
  }) => Promise<{ readonly removedFiles: number }>;
  readonly attachBytes: (input: {
    entity: Entity;
    files: readonly { name: string; bytes: Uint8Array }[];
    tag?: string;
    angle?: string;
    category?: string;
  }) => Promise<
    readonly { status: string; document?: { id: string }; message?: string }[]
  >;
  readonly printables: (input: { entity: Entity; maxSide?: number }) => Promise<
    readonly {
      document: {
        tag: string;
        angle: string;
        title: string;
        createdAt: string;
      };
      image: string | null;
    }[]
  >;
};

/** The longest side of a photo on paper, in pixels. */
const PRINT_SIDE = 1200;

type OutputHandlersOptions<Window> = {
  readonly data: BackupRequester;
  readonly dialog: DialogLike<Window>;
  readonly window: () => Window;
  readonly writeFile: (path: string, bytes: Uint8Array) => Promise<void>;
  readonly attachments: AttachmentPort;
};

type Answer<T> = { ok: boolean; value?: T; message?: string };
type Item = {
  output: string;
  record: string;
  layout?: string | undefined;
  params?: Record<string, unknown> | undefined;
};

/** The work order a printout's photos belong to: its record. */
const photosOf = (item: Item): Entity => ({
  type: "workorder.work_order",
  id: item.record,
});

/** A refusal's sentence; none for a fault the data process did not word. */
const refusalOf = (answer: { message?: string | undefined }): string | null =>
  answer.message ?? null;

/** The page's printable document: a roll prints as long as its document, a sheet at its size. */
const documentOf = (printed: Printed, output: string) => ({
  html: printed.html,
  // A designed label names itself ("Araç kabul etiketi"); else the output's first name.
  title: printed.title ?? titleOf(output),
  ...(printed.fileName === undefined
    ? {}
    : { fileName: outputFileName(printed.fileName) }),
  widthMm: printed.widthMm,
  ...(printed.paper.startsWith("receipt")
    ? {}
    : { heightMm: printed.heightMm }),
});

/** A document's name on screen: its output's first name ("Fatura"). */
const titleOf = (output: string): string => {
  const spec = SERVICE_OUTPUTS[output as keyof typeof SERVICE_OUTPUTS] as
    { name?: string } | undefined;
  return ((spec?.name ?? output).split(" / ")[0] as string).split(
    " görünümü"
  )[0] as string;
};

/**
 * Main's output and attachment channels (engine 4.0): a document the data process renders (one
 * record, or several merged into one) with its record's photos read here where the files are,
 * handed to the page as printable HTML (app-kit's `DocumentPreview` and document channel print it
 * or save it as a PDF; a roll has no fixed height), an output's Excel file written
 * (`@handijitcom/data/sheet`), and files the user picks attached to a record. Paths stay in main;
 * a refusal of the data process comes back as its sentence (`error`).
 */
const createOutputHandlers = <Window>({
  data,
  dialog,
  window,
  writeFile,
  attachments,
}: OutputHandlersOptions<Window>): OutputHandlers => {
  const op = <T>(channel: string, input: unknown): Promise<Answer<T>> =>
    data.request<Answer<T>>({ type: "op", channel, input, actorId: null });
  /**
   * An output's item with its record's photos (section 6.4: the intake and
   * delivery slips, the comparison), read here where the files are.
   */
  const withImages = async (item: Item): Promise<Item> => {
    const spec = SERVICE_OUTPUTS[
      item.output as keyof typeof SERVICE_OUTPUTS
    ] as { images?: boolean } | undefined;
    if (spec?.images !== true) return item;
    const images = await attachments.printables({
      entity: photosOf(item),
      maxSide: PRINT_SIDE,
    });
    return {
      ...item,
      params: {
        ...item.params,
        images: images.map(({ document, image }) => ({
          tag: document.tag,
          angle: document.angle,
          title: document.title.replace(/\.[A-Za-z0-9]+$/, ""),
          createdAt: document.createdAt,
          image,
        })),
      },
    };
  };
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
  return {
    "outputs:render": async ({ items }: { items: Item[] }) => {
      const first = items[0] as Item;
      const answer =
        items.length === 1
          ? await op<Printed>("outputs.render", await withImages(first))
          : await op<Printed>("outputs.merge", {
              items: await Promise.all(items.map(withImages)),
            });
      return answer.ok
        ? {
            document: documentOf(answer.value as Printed, first.output),
            error: null,
          }
        : { document: null, error: refusalOf(answer) };
    },
    "outputs:excel": async (item: Omit<Item, "layout">) => {
      const answer = await op<ExcelFile>("outputs.excel", item);
      if (!answer.ok) return { fileName: null, error: refusalOf(answer) };
      const file = answer.value as ExcelFile;
      // A report may be asked for as CSV (`params.format`); every other output is Excel.
      const csv = item.params?.format === "csv";
      return saveAs(
        csv ? "CSV dosyasını kaydedin" : "Excel dosyasını kaydedin",
        outputFileName(file.fileName, csv ? "csv" : "xlsx"),
        csv
          ? { name: "CSV", extensions: ["csv"] }
          : { name: "Excel", extensions: ["xlsx"] },
        () =>
          Promise.resolve(
            exportTables(file.tables as never, csv ? "csv" : "xlsx")
          )
      );
    },
    // ORTAK §13: an issued invoice as GİB's UBL-TR file (e-Fatura or e-Arşiv), unsigned, for the
    // user's own integrator; a document the file cannot be written for comes back as its
    // sentence (what to fix).
    "outputs:e-invoice": async ({ invoice }: { invoice: string }) => {
      const answer = await op<{ fileName: string; xml: string }>(
        "billing.invoice.eInvoice",
        { invoice }
      );
      if (!answer.ok) return { fileName: null, error: refusalOf(answer) };
      const file = answer.value as { fileName: string; xml: string };
      return saveAs(
        "e-Fatura XML dosyasını kaydedin",
        file.fileName,
        { name: "XML", extensions: ["xml"] },
        () => Promise.resolve(new TextEncoder().encode(file.xml))
      );
    },
    // ux/oto-servis.md 1.5: the photos a drop zone handed over, each attached with its tag as its
    // angle.
    "attachments:photos": async ({
      entity,
      tag,
      photos,
    }: {
      entity: { type: string; id: string };
      tag: string;
      photos: { name: string; bytes: Uint8Array; angle?: string | undefined }[];
    }) => {
      const outcomes: unknown[] = [];
      for (const photo of photos)
        outcomes.push(
          ...(await attachments.attachBytes({
            entity,
            files: [{ name: photo.name, bytes: photo.bytes }],
            tag,
            ...(photo.angle === undefined ? {} : { angle: photo.angle }),
          }))
        );
      return { outcomes };
    },
  };
};

export type { AttachmentPort };
export { createOutputHandlers };
