import { suggestMapping } from "@handijitcom/data";
import type { WireCell } from "@handijitcom/data";
import { attachmentFileNames } from "@handijitcom/domain-attachment/sqlite";
import {
  checkRecordInput,
  exportKind,
  readCell,
  recordImportFields,
  writeCell,
} from "@handijitcom/engine-kit";
import type {
  FieldDef,
  RecordDefinition,
  StoredValue,
  TextRef,
} from "@handijitcom/engine-kit";
import {
  serviceError,
  serviceRecord,
  SERVICE_RECORDS,
} from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import type { ServiceWorld } from "../world";

/** A record page as a list channel answers it. */
type Page = {
  readonly rows: readonly Record<string, unknown>[];
  readonly nextCursor: string | null;
};

/** The records a user exports to Excel (engine document section 5.2, `transfer`). */
const EXPORT_KINDS = Object.freeze([
  "party.account",
  "catalog.product",
  "vehicle.profile",
  "workorder.work-order",
]);

/** The records an import's dry run reads (section 6.1 `import`). */
const IMPORT_KINDS = Object.freeze([
  "party.account",
  "catalog.product",
  "vehicle.profile",
]);

/** The most rows one dry run reads. */
const MAX_ROWS = 50_000;

/** The rows an export reads at a time. */
const PAGE_SIZE = 200;

const definitionOf = (channel: string): RecordDefinition =>
  SERVICE_RECORDS.find(
    (record) => record.channel === channel
  ) as RecordDefinition;

const cell = z.union([z.string(), z.number(), z.boolean(), z.null()]);

/**
 * The transfer module (`transfer`, data process side): the Excel export of the main records, an
 * import's dry run (sınama kipi: every row read and checked, nothing written, duplicates
 * suggested), the integrity check of a restored file (the journal's chain) and the attachment
 * names a backup carries. The backup itself, its restore and the schedule are main's
 * (`@handijitcom/data`'s `createBackupService`, the `/main` entry).
 *
 * TODO(package): engine-kit's `serviceRecordOps` refuses a definition with an export or an
 * import channel, and every record of the engine is bridged to its domain service; the export
 * and the dry run are built here from engine-kit's own cell rules (`writeCell`, `readCell`,
 * `checkRecordInput`) until the bridge gives them. The import's commit and undo come with them.
 * `transfer.attachments.names` gives a backup's snapshot its files (`backupRequester`).
 */
const transferOperations = (world: ServiceWorld, ops: ModuleOps): ModuleOps => {
  const call = (channel: string, input?: unknown): unknown =>
    (ops[channel] as (input?: unknown) => unknown)(input);
  const isKindOn = (channel: string): boolean =>
    world.isModuleOn(definitionOf(channel).module);
  const text = (ref: TextRef): string =>
    typeof ref === "string" ? ref : world.term(ref.term);

  /** Every live row of a record, page by page. */
  const allRows = (channel: string): Record<string, unknown>[] => {
    const rows: Record<string, unknown>[] = [];
    let cursor: string | null = null;
    do {
      const page = call(`${channel}:list`, {
        limit: PAGE_SIZE,
        cursor,
      }) as Page;
      rows.push(...page.rows);
      cursor = page.nextCursor;
    } while (cursor !== null);
    return rows;
  };

  /** The display text of the record a reference names. */
  const refText =
    (field: { record: string; display: string }) =>
    (id: string): string | null => {
      const target = serviceRecord(field.record) as RecordDefinition;
      const answer = call(`${target.channel}:get`, id) as {
        ok: boolean;
        row?: Record<string, unknown>;
      };
      return answer.ok
        ? String((answer.row as Record<string, unknown>)[field.display])
        : null;
    };

  /** The live record of a reference whose display text is exactly `value`. */
  const findRef =
    (field: { record: string; display: string }) =>
    (value: string): string | null => {
      const target = serviceRecord(field.record) as RecordDefinition;
      const page = call(`${target.channel}:list`, {
        search: value,
        limit: 20,
      }) as Page;
      const hit = page.rows.find((row) => row[field.display] === value);
      return hit === undefined ? null : (hit.id as string);
    };

  const kindOf = (kinds: readonly string[], kind: string): RecordDefinition => {
    if (!kinds.includes(kind) || !isKindOn(kind))
      throw serviceError("INVALID", world.texts.transferKindUnknown, {
        fields: [{ field: "kind", message: world.texts.transferKindUnknown }],
        details: { reason: "kindUnknown", kinds: kinds.filter(isKindOn) },
      });
    return definitionOf(kind);
  };

  return operationTable(world, "transfer", {
    "transfer.export.tables": operation({
      input: z
        .object({ kinds: z.array(z.string().min(1)).min(1).optional() })
        .optional(),
      run: (input) =>
        (input?.kinds ?? EXPORT_KINDS.filter(isKindOn)).map((kind) => {
          const definition = kindOf(EXPORT_KINDS, kind);
          const fields = definition.list.columns.map(
            (column) =>
              [
                column.field,
                definition.fields[column.field] as FieldDef,
              ] as const
          );
          return {
            name: world.term(definition.terms.many),
            columns: fields.map(([, field]) => ({
              header: text(field.label),
              kind: exportKind(field),
            })),
            rows: allRows(kind).map((row) =>
              fields.map(([name, field]) =>
                writeCell(field, (row[name] ?? null) as StoredValue, {
                  text,
                  timeZone: world.timeZone,
                  ...(field.kind === "ref" || field.kind === "ref-list"
                    ? { refText: refText(field) }
                    : {}),
                })
              )
            ),
          };
        }),
    }),
    "transfer.import.kinds": operation({
      input: z.object({}).optional(),
      run: () =>
        IMPORT_KINDS.filter(isKindOn).map((kind) => {
          const definition = definitionOf(kind);
          return {
            kind,
            label: world.term(definition.terms.many),
            fields: recordImportFields(definition, text),
          };
        }),
    }),
    "transfer.import.preview": operation({
      input: z.object({
        kind: z.string().min(1),
        fileName: z.string().min(1),
        rows: z.array(z.array(cell)).max(MAX_ROWS),
        headers: z.array(z.string()).optional(),
        mapping: z
          .record(z.string(), z.number().int().min(0).nullable())
          .optional(),
        firstRow: z.number().int().min(1).optional(),
      }),
      run: ({ kind, rows, headers, mapping, firstRow = 2 }) => {
        const definition = kindOf(IMPORT_KINDS, kind);
        const columns =
          mapping ??
          suggestMapping(headers ?? [], recordImportFields(definition, text));
        const titleField = definition.title;
        const report = rows.map((cells, index) => {
          const values: Record<string, StoredValue> = {};
          const issues: { field: string; message: string }[] = [];
          const warnings: string[] = [];
          for (const [name, column] of Object.entries(columns)) {
            const field = definition.fields[name];
            if (
              column === null ||
              field === undefined ||
              field.readOnly === true
            )
              continue;
            const read = readCell(field, (cells[column] ?? null) as WireCell, {
              text,
              ...(field.kind === "ref" || field.kind === "ref-list"
                ? { findRef: findRef(field) }
                : {}),
            });
            if (!read.ok) issues.push({ field: name, message: read.message });
            else {
              values[name] = read.value;
              if (read.warning !== null) warnings.push(read.warning);
            }
          }
          if (issues.length === 0)
            issues.push(
              ...checkRecordInput(definition, values).issues.map((issue) => ({
                field: issue.field,
                message: issue.message,
              }))
            );
          const title = values[titleField];
          const duplicateOf =
            typeof title === "string" && title !== ""
              ? findRef({ record: definition.id, display: titleField })(title)
              : null;
          return {
            row: firstRow + index,
            ok: issues.length === 0,
            issues,
            warnings,
            duplicateOf,
          };
        });
        return {
          createCount: report.filter(
            (row) => row.ok && row.duplicateOf === null
          ).length,
          duplicateCount: report.filter((row) => row.duplicateOf !== null)
            .length,
          errorCount: report.filter((row) => !row.ok).length,
          warningCount: report.filter((row) => row.warnings.length > 0).length,
          rows: report,
        };
      },
    }),
    "transfer.integrity": operation({
      input: z.object({}).optional(),
      run: () => ({ journal: world.engine.context.journal.verify() }),
    }),
    "transfer.attachments.names": operation({
      input: z.object({}).optional(),
      run: () => attachmentFileNames(world.engine.db.raw),
    }),
  });
};

export { EXPORT_KINDS, IMPORT_KINDS, transferOperations };
