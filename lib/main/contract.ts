import { z } from "zod";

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
 * The engine's own main-side channels (engine 3.0, `startProgram`'s `extension`), beside the
 * program's: the Excel file out and the spreadsheet read for an import's dry run, a document
 * printed, saved as a PDF, merged or written to Excel, files attached to a record, an
 * attachment's preview and a signature's image.
 */
const SERVICE_CONTRACT = {
  invoke: {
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
