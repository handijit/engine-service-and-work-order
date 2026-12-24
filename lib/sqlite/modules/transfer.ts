import { recordImportFields } from "@handijitcom/engine-kit";
import type {
  RecordDefinition,
  RecordExportTable,
  TextRef,
} from "@handijitcom/engine-kit";
import {
  serviceError,
  SERVICE_RECORDS,
} from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import type { ServiceWorld } from "../world";

/** The records a user exports to Excel (engine document section 5.2, `transfer`). */
const EXPORT_KINDS = Object.freeze([
  "party.account",
  "catalog.product",
  "vehicle.profile",
  "asset.object",
  "workorder.work-order",
]);

/**
 * The records a spreadsheet imports (section 6.1 `import`): each record's own
 * `<channel>:import-preview` (the dry run), `import-commit` and `import-undo`.
 */
const IMPORT_KINDS = Object.freeze([
  "party.account",
  "catalog.product",
  "vehicle.profile",
  "asset.object",
]);

const definitionOf = (channel: string): RecordDefinition =>
  SERVICE_RECORDS.find(
    (record) => record.channel === channel
  ) as RecordDefinition;

/**
 * The transfer module (`transfer`, data process side): the Excel export of the main records in
 * one file (each record's `<channel>:export`, engine-kit's `serviceRecordOps`, a sheet each), the
 * kinds an import takes with their fields (the wizard's mapping; the dry run, the commit and the
 * undo are each record's own channels) and the integrity check of a restored file (the
 * journal's chain). The backup itself, its restore and the schedule are main's
 * (`@handijitcom/data`'s `createBackupService`, the `/main` entry); a backup's snapshot names its
 * attachment files through engine-kit's data host.
 */
const transferOperations = (world: ServiceWorld, ops: ModuleOps): ModuleOps => {
  const call = (channel: string, input?: unknown): unknown =>
    (ops[channel] as (input?: unknown) => unknown)(input);
  const isKindOn = (channel: string): boolean =>
    world.isModuleOn(definitionOf(channel).module) &&
    // Where the objects are vehicles, their card is the vehicle's.
    (channel !== "asset.object" || !world.isModuleOn("vehicle"));
  const text = (ref: TextRef): string =>
    typeof ref === "string" ? ref : world.term(ref.term);
  const kindOf = (kind: string): string => {
    if (!EXPORT_KINDS.includes(kind) || !isKindOn(kind))
      throw serviceError("INVALID", world.texts.transferKindUnknown, {
        fields: [{ field: "kind", message: world.texts.transferKindUnknown }],
        details: {
          reason: "kindUnknown",
          kinds: EXPORT_KINDS.filter(isKindOn),
        },
      });
    return kind;
  };

  return operationTable(world, "transfer", {
    "transfer.export.tables": operation({
      input: z
        .object({ kinds: z.array(z.string().min(1)).min(1).optional() })
        .optional(),
      run: (input) =>
        (input?.kinds ?? EXPORT_KINDS.filter(isKindOn)).map((kind) => {
          const table = call(`${kindOf(kind)}:export`, {}) as RecordExportTable;
          return {
            ...table,
            name: world.term(definitionOf(kind).terms.many),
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
    "transfer.integrity": operation({
      input: z.object({}).optional(),
      run: () => ({ journal: world.engine.context.journal.verify() }),
    }),
  });
};

export { EXPORT_KINDS, IMPORT_KINDS, transferOperations };
