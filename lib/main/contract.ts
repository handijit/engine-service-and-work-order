import { z } from "zod";

/** A backup file as a page lists it (its path stays in main). */
const backupEntry = z.object({
  fileName: z.string(),
  kind: z.enum(["automatic", "manual", "before-restore", "before-reset"]),
  size: z.number(),
  createdAt: z.number(),
});

/** The backup settings a page edits (ORTAK section 12). */
const backupSettings = z.object({
  autoEnabled: z.boolean(),
  keepAuto: z.number().int().min(1).max(365),
  extraFolder: z.string().nullable(),
  lastAutoAt: z.number().nullable(),
  extraFolderError: z.string().nullable(),
});

const navGroup = z.object({
  id: z.string(),
  label: z.string().optional(),
  items: z.array(z.object({ id: z.string(), label: z.string() })),
});

/** An output of a record (section 6.4) as main prints, saves or merges it. */
const outputItem = z.object({
  output: z.string().min(1),
  record: z.string().min(1),
  layout: z.string().min(1).optional(),
  params: z.record(z.string(), z.unknown()).optional(),
});
const savedFile = z.object({
  fileName: z.string().nullable(),
  error: z.string().nullable(),
});

/**
 * Main's channels of a service program (ELECTRON_APP section 6), beside the data process's
 * operations, which `service:invoke` passes on by their channel name (ORTAK section 10) after
 * checking it is a page's channel and the trial's guard: the trial's counters, a restart (a bought
 * add-on attaches at start), the layout composed at start, the backup (ORTAK section 12),
 * the Excel file out and the spreadsheet read for an import's dry run, a document printed, saved
 * as a PDF, merged or written to Excel, files attached to a record, an attachment's preview (the
 * before and after screen) and a signature's image.
 */
const SERVICE_CONTRACT = {
  invoke: {
    "service:invoke": {
      input: z.object({ channel: z.string().min(1), input: z.unknown() }),
      output: z.unknown(),
    },
    "service:layout": {
      output: z.object({
        name: z.string(),
        mark: z.string(),
        product: z.string().optional(),
        glyph: z.string().optional(),
        modules: z.array(z.string()),
        groups: z.array(navGroup),
        addons: z.array(z.string()),
        tour: z.array(
          z.object({
            id: z.string(),
            screen: z.string(),
            title: z.string(),
            text: z.string(),
          })
        ),
      }),
    },
    "service:trial": {
      output: z.array(
        z.object({
          key: z.string(),
          label: z.string(),
          used: z.number().int(),
          max: z.number().int(),
        })
      ),
    },
    "service:restart": { output: z.boolean() },
    "backup:list": { output: z.array(backupEntry) },
    "backup:create": { output: backupEntry },
    "backup:restore": {
      input: z.object({ fileName: z.string().min(1).optional() }),
      output: z.object({
        restored: z.boolean(),
        journalOk: z.boolean().nullable(),
      }),
    },
    "backup:settings": { output: backupSettings },
    "backup:save-settings": {
      input: z.object({
        autoEnabled: z.boolean().optional(),
        keepAuto: z.number().int().min(1).max(365).optional(),
        extraFolder: z.literal(null).optional(),
      }),
      output: backupSettings,
    },
    "backup:choose-folder": { output: backupSettings },
    "transfer:export-excel": {
      input: z.object({ kinds: z.array(z.string().min(1)).optional() }),
      output: z.object({ fileName: z.string().nullable() }),
    },
    "transfer:read-sheet": {
      output: z.object({
        fileName: z.string().nullable(),
        error: z.string().nullable(),
        sheets: z.array(
          z.object({
            name: z.string(),
            rows: z.array(
              z.array(z.union([z.string(), z.number(), z.boolean(), z.null()]))
            ),
          })
        ),
      }),
    },
    "outputs:print": {
      input: outputItem.extend({ printer: z.string().min(1).optional() }),
      output: z.object({ printed: z.boolean(), error: z.string().nullable() }),
    },
    "outputs:pdf": { input: outputItem, output: savedFile },
    "outputs:merge": {
      input: z.object({ items: z.array(outputItem).min(1).max(500) }),
      output: savedFile,
    },
    "outputs:excel": {
      input: outputItem.omit({ layout: true }),
      output: savedFile,
    },
    "outputs:printers": {
      output: z.array(
        z.object({
          name: z.string(),
          displayName: z.string(),
          description: z.string(),
        })
      ),
    },
    "attachments:add": {
      input: z.object({
        entity: z.object({ type: z.string().min(1), id: z.string().min(1) }),
        tag: z.string().min(1).optional(),
        angle: z.string().min(1).optional(),
        category: z.string().min(1).optional(),
      }),
      output: z.object({ outcomes: z.array(z.unknown()) }),
    },
    "attachments:preview": {
      input: z.object({
        documentId: z.string().min(1),
        no: z.number().int().min(1).optional(),
      }),
      output: z.object({
        image: z.string().nullable(),
        thumbnail: z.string().nullable(),
        error: z.string().nullable(),
      }),
    },
    "intake:signature": {
      input: z.object({
        workOrder: z.string().min(1),
        png: z.custom<Uint8Array>((value) => value instanceof Uint8Array),
        signer: z.string().trim().min(1),
        stage: z.enum(["intake", "delivery"]),
      }),
      output: z.object({
        document: z.string().nullable(),
        error: z.string().nullable(),
      }),
    },
  },
  events: {},
} as const;

export { SERVICE_CONTRACT };
