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
 * printed, saved as a PDF, merged or written to Excel, an invoice's e-invoice file saved, files
 * attached to a record, seen and opened.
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
    "outputs:render": {
      input: z.object({ items: z.array(outputItem).min(1).max(500) }),
      output: z.object({
        document: z
          .object({
            html: z.string(),
            title: z.string(),
            widthMm: z.number(),
            heightMm: z.number().optional(),
          })
          .nullable(),
        error: z.string().nullable(),
      }),
    },
    "outputs:excel": {
      input: outputItem.omit({ layout: true }),
      output: savedFile,
    },
    // ORTAK §13: an issued invoice's UBL-TR file (e-Fatura or e-Arşiv), saved where the user picks.
    "outputs:e-invoice": {
      input: z.object({ invoice: z.string().min(1) }),
      output: savedFile,
    },
    // A method of domain-attachment's page service (`AttachmentPanel`) with its arguments: the
    // dispatcher checks both, and a file is named by its document's id, never by a path.
    "attachments:files": {
      input: z.object({
        method: z.string().min(1).max(60),
        args: z.array(z.unknown()).max(8),
      }),
      output: z.unknown(),
    },
    // ux/oto-servis.md 1.5: the photos of a drop zone, as their bytes, each with its tag.
    "attachments:photos": {
      input: z.object({
        entity: z.object({ type: z.string().min(1), id: z.string().min(1) }),
        tag: z.string().min(1),
        photos: z
          .array(
            z.object({
              name: z.string().min(1).max(255),
              bytes: z.custom<Uint8Array>(
                (value) => value instanceof Uint8Array
              ),
              angle: z.string().min(1).optional(),
            })
          )
          .min(1)
          .max(50),
      }),
      output: z.object({ outcomes: z.array(z.unknown()) }),
    },
  },
  events: {},
} as const;

export { SERVICE_CONTRACT };
