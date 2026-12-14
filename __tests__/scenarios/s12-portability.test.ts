import { readFileSync } from "node:fs";

import { suggestMapping } from "@handijitcom/data";
import type { ImportField } from "@handijitcom/data";
import { exportTables, readSpreadsheet } from "@handijitcom/data/sheet";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { backupOf } from "../support/backup";
import { SLOW, valueOf } from "../support/world";

type Table = {
  name: string;
  columns: { header: string; kind: "text" }[];
  rows: (string | number | null)[][];
};
type Preview = { errorCount: number; rows: { action: string }[] };

// S12 (engine document section 9, with FAZ4 section 7 R1): a file full of sample data → its whole
// backup → restored on another computer, no password asked (D32) → exported to Excel → the
// exported file reads without an error in the import's dry run.
describe("S12: data portability", () => {
  it(
    "restores a sample file whole without a password and reads its Excel export back",
    async () => {
      const world = createTestWorld();
      const other = createTestWorld();
      try {
        expect(
          valueOf<{ rows: number }>(world.call("sample.load")).rows
        ).toBeGreaterThan(0);
        const taken = await backupOf(world).create("manual");

        // No password: the archive opens as it is, its manifest names no encryption.
        const restoring = backupOf(other);
        const { manifest } = await restoring.inspect(taken.path);
        expect(JSON.stringify(manifest)).not.toMatch(
          /password|encrypt|parola/i
        );
        await restoring.restore(taken.path);
        expect(
          valueOf<{ rows: number }>(other.call("sample.status")).rows
        ).toBe(valueOf<{ rows: number }>(world.call("sample.status")).rows);
        expect(
          valueOf<{ journal: { ok: boolean } }>(
            other.call("transfer.integrity")
          ).journal.ok
        ).toBe(true);

        // Excel out, then the dry run of each importable kind reads it back without an error.
        for (const kind of [
          "party.account",
          "catalog.product",
          "vehicle.profile",
        ]) {
          const [table] = valueOf<Table[]>(
            other.call("transfer.export.tables", { kinds: [kind] })
          ) as [Table];
          expect(table.rows.length, kind).toBeGreaterThan(0);
          const read = readSpreadsheet(
            exportTables([table] as never, "xlsx"),
            "aktarim.xlsx"
          );
          if (!read.ok) throw new Error(read.message);
          const [headers = [], ...rows] = (
            read.sheets[0] as { rows: unknown[][] }
          ).rows;
          const fields = (
            valueOf<{ kind: string; fields: ImportField[] }[]>(
              other.call("transfer.import.kinds")
            ).find((known) => known.kind === kind) as {
              fields: ImportField[];
            }
          ).fields;
          // Every field the import takes is a column, under the import's own header (E35).
          expect(headers.map(String), kind).toEqual(
            fields.map((field) => field.label)
          );
          const preview = other.call<Preview>(`${kind}:import-preview`, {
            fileName: "aktarim.xlsx",
            mapping: suggestMapping(headers.map(String), fields),
            rows: rows.map((cells) =>
              cells.map((cell) =>
                cell instanceof Date ? cell.toISOString().slice(0, 10) : cell
              )
            ),
          });
          expect(preview.rows.length, kind).toBe(table.rows.length);
          expect(preview.errorCount, kind).toBe(0);
        }
        expect(readFileSync(taken.path).subarray(0, 2).toString()).toBe("PK");
      } finally {
        world.close();
        other.close();
      }
    },
    SLOW
  );
});
