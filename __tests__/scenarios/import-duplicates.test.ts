import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { rowOf, save, SLOW } from "../support/world";

type Report = {
  createCount: number;
  skipCount: number;
  rows: {
    row: number;
    action: string;
    candidates?: { id: string; title?: string; fields: string[] }[];
  }[];
};

const MAPPING = { name: 0, kind: 1, phone: 2, tax_number: 3 };

// Section 4.2 Hesap ("telefon ve vergi noya göre mükerrer önerisi"): an account import
// names the live accounts a new row may be, by its phone or its tax number; the row's choice adds
// it anyway, updates the account or skips the row.
describe("the account import's duplicate suggestion", () => {
  it(
    "finds candidates by phone and tax number and follows each row's choice",
    () => {
      const world = createTestWorld();
      try {
        const byPhone = save(world, "party.account", {
          name: "Ayşe Yılmaz",
          kind: "individual",
          phone: "0532 123 45 67",
        });
        const byTax = save(world, "party.account", {
          name: "Kaya Ticaret",
          kind: "corporate",
          tax_number: "10000000146",
        });
        const rows = [
          ["Ayşe Yılmaz Demir", "Bireysel", "+90 532 123 4567", null],
          ["Kaya Tic. Ltd.", "Kurumsal", null, "10000000146"],
          ["Yeni Müşteri", "Bireysel", "0555 000 11 22", null],
        ];
        const preview = world.call<Report>("party.account:import-preview", {
          fileName: "hesaplar.xlsx",
          mapping: MAPPING,
          rows,
        });
        expect(preview.rows.map((row) => row.candidates ?? [])).toEqual([
          [{ id: byPhone.id, title: "Ayşe Yılmaz", fields: ["phone"] }],
          [{ id: byTax.id, title: "Kaya Ticaret", fields: ["tax_number"] }],
          [],
        ]);
        const [first, second] = preview.rows as [
          Report["rows"][number],
          Report["rows"][number],
        ];
        const committed = world.call<{ ok: true; report: Report }>(
          "party.account:import-commit",
          {
            fileName: "hesaplar.xlsx",
            mapping: MAPPING,
            rows,
            choices: [
              { row: first.row, action: "update", id: byPhone.id },
              { row: second.row, action: "skip" },
            ],
          }
        );
        expect(committed.report).toMatchObject({
          createCount: 1,
          skipCount: 1,
        });
        expect(rowOf(world.call("party.account:get", byPhone.id)).name).toBe(
          "Ayşe Yılmaz Demir"
        );
        expect(rowOf(world.call("party.account:get", byTax.id)).name).toBe(
          "Kaya Ticaret"
        );
        expect(
          world.read(
            "SELECT COUNT(*) AS n FROM party_account WHERE deleted_at IS NULL"
          )
        ).toEqual([{ n: 3 }]);
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
