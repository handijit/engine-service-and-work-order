import { basename } from "node:path";

import { exportTables } from "@handijitcom/data/sheet";
import { isAttachmentError } from "@handijitcom/domain-attachment";
import { SERVICE_OUTPUTS } from "@handijitcom/engine-service-and-work-order";
import type { BackupRequester } from "@handijitcom/engine-service-and-work-order";

import type { DialogLike, ServiceHandlers } from "./handlers";

/** The channels these handlers answer (`SERVICE_CONTRACT`'s). */
type OutputHandlers = Pick<
  ServiceHandlers,
  | "outputs:render"
  | "outputs:excel"
  | "outputs:e-invoice"
  | "attachments:add"
  | "attachments:preview"
  | "attachments:photos"
>;

/** A printable document as the data process renders it (`outputs.render`, `outputs.merge`). */
type Printed = {
  readonly html: string;
  readonly title?: string;
  readonly paper: string;
  readonly widthMm: number;
  readonly heightMm: number;
};

type Entity = { type: string; id: string };

/**
 * The part of domain-attachment's `AttachmentService` (`/node`) main uses: files the user picks
 * (`attachments:add`), a record's images for a
 * printout and a document's preview for a page (`attachments:preview`).
 */
type AttachmentPort = {
  readonly attachFiles: (input: {
    entity: Entity;
    paths: readonly string[];
    tag?: string;
    angle?: string;
    category?: string;
  }) => Promise<readonly unknown[]>;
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
  readonly preview: (input: { documentId: string; no?: number }) => Promise<{
    image: string | null;
    thumbnail: string | null;
  }>;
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

/** The work order a printout's photos belong to: `params.workOrder`, else its record. */
const photosOf = (item: Item): Entity => ({
  type: "workorder.work_order",
  id:
    typeof item.params?.workOrder === "string"
      ? item.params.workOrder
      : item.record,
});

/** A refusal's sentence; none for a fault the data process did not word. */
const refusalOf = (answer: { message?: string | undefined }): string | null =>
  answer.message ?? null;

/** The page's printable document: a roll prints as long as its document, a sheet at its size. */
const documentOf = (printed: Printed, output: string) => ({
  html: printed.html,
  // A designed label names itself ("Araç kabul etiketi"); else the output's first name.
  title: printed.title ?? titleOf(output),
  widthMm: printed.widthMm,
  ...(printed.paper.startsWith("receipt")
    ? {}
    : { heightMm: printed.heightMm }),
});

/** A document's name on screen and as a file: its output's first name ("Fatura"). */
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
   * delivery slips, the approval list, the comparison), read here where the files are.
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
      const answer = await op<{ fileName: string; tables: unknown[] }>(
        "outputs.excel",
        item
      );
      if (!answer.ok) return { fileName: null, error: refusalOf(answer) };
      const file = answer.value as { fileName: string; tables: unknown[] };
      // A report may be asked for as CSV (`params.format`); every other output is Excel.
      const csv = item.params?.format === "csv";
      return saveAs(
        csv ? "CSV dosyasını kaydedin" : "Excel dosyasını kaydedin",
        file.fileName,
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
    // A document's image and thumbnail as `data:` URLs (the before and after screen); a
    // document that is gone or whose file is missing comes back as its sentence.
    "attachments:preview": async ({
      documentId,
      no,
    }: {
      documentId: string;
      no?: number | undefined;
    }) => {
      try {
        const { image, thumbnail } = await attachments.preview({
          documentId,
          ...(no === undefined ? {} : { no }),
        });
        return { image, thumbnail, error: null };
      } catch (error) {
        if (!isAttachmentError(error)) throw error;
        return { image: null, thumbnail: null, error: error.message };
      }
    },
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

export type { AttachmentPort };
export { createOutputHandlers };
