import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import {
  refusalOf,
  rowOf,
  save,
  SLOW,
  valueOf,
  writer,
} from "../support/world";

type Table = {
  name: string;
  columns: { header: string; kind: string }[];
  rows: unknown[][];
};
type Preview = {
  createCount: number;
  duplicateCount: number;
  errorCount: number;
  warningCount: number;
  rows: {
    row: number;
    ok: boolean;
    issues: { field: string }[];
    warnings: string[];
    duplicateOf: string | null;
  }[];
};

describe("transfer: the Excel export and the import's dry run", () => {
  it(
    "exports every page of the main records with references by their names",
    () => {
      const world = createTestWorld();
      try {
        const owner = save(world, "party.account", {
          name: "Ayşe Yılmaz",
          kind: "individual",
        });
        save(world, "vehicle.profile", {
          plate: "34 abc 123",
          owner: owner.id,
        });
        const gone = save(world, "party.account", {
          name: "Silinen",
          kind: "individual",
        });
        save(world, "vehicle.profile", { plate: "06 zz 100", owner: gone.id });
        // The owner gone from under its vehicle: the reference has no name left to print.
        const db = writer(world);
        db.prepare(
          "UPDATE party_account SET deleted_at = '2026-12-13T00:00:00.000Z' WHERE id = ?"
        ).run(gone.id);
        db.close();
        for (let index = 0; index < 201; index += 1)
          save(world, "catalog.product", {
            code: `P${index}`,
            name: `Parça ${index}`,
            kind: "stock",
            unit: "adet",
          });
        const tables = valueOf<Table[]>(world.call("transfer.export.tables"));
        expect(tables.map((table) => table.name)).toEqual([
          "Hesaplar",
          "Ürünler ve hizmetler",
          "Araçlar",
          "İş emirleri",
        ]);
        expect(tables[1]?.rows).toHaveLength(201);
        expect(tables[2]?.rows).toContainEqual(
          expect.arrayContaining(["34 ABC 123", "Ayşe Yılmaz"])
        );
        expect(tables[2]?.rows).toContainEqual([
          "06 ZZ 100",
          null,
          null,
          null,
          null,
        ]);
        const [vehicles] = valueOf<Table[]>(
          world.call("transfer.export.tables", { kinds: ["vehicle.profile"] })
        );
        expect(vehicles?.rows).toHaveLength(2);
        expect(
          refusalOf(
            world.call("transfer.export.tables", { kinds: ["billing.invoice"] })
          )
        ).toMatchObject({ code: "INVALID", reason: "kindUnknown" });
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "checks every row without writing, with errors, warnings and duplicates",
    () => {
      const world = createTestWorld();
      try {
        const owner = save(world, "party.account", {
          name: "Ayşe Yılmaz",
          kind: "individual",
        });
        const kinds = valueOf<{ kind: string; fields: unknown[] }[]>(
          world.call("transfer.import.kinds")
        );
        expect(kinds.map((kind) => kind.kind)).toEqual([
          "party.account",
          "catalog.product",
          "vehicle.profile",
        ]);
        const accounts = valueOf<Preview>(
          world.call("transfer.import.preview", {
            kind: "party.account",
            fileName: "hesaplar.xlsx",
            headers: ["Ad", "Tür", "Bakiye"],
            rows: [
              ["Ayşe Yılmaz", "Bireysel", 10],
              ["Mehmet Kaya", "Uzaylı", null],
              [null, "Bireysel", null],
            ],
          })
        );
        expect(accounts).toMatchObject({
          createCount: 0,
          duplicateCount: 1,
          errorCount: 2,
        });
        expect(accounts.rows[0]).toMatchObject({
          row: 2,
          ok: true,
          duplicateOf: owner.id,
        });
        expect(accounts.rows[1]?.issues.map((issue) => issue.field)).toEqual([
          "kind",
        ]);
        expect(accounts.rows[2]?.issues.map((issue) => issue.field)).toEqual([
          "name",
        ]);

        const products = valueOf<Preview>(
          world.call("transfer.import.preview", {
            kind: "catalog.product",
            fileName: "urunler.csv",
            rows: [["F1", "Filtre", "Parça", "12,345678"]],
            mapping: {
              code: 0,
              name: 1,
              kind: 2,
              sale_price: 3,
              unit: null,
              nope: 3,
            },
            firstRow: 5,
          })
        );
        expect(products).toMatchObject({ createCount: 1, warningCount: 1 });
        expect(products.rows[0]?.row).toBe(5);

        const vehicles = valueOf<Preview>(
          world.call("transfer.import.preview", {
            kind: "vehicle.profile",
            fileName: "araclar.xlsx",
            headers: ["Plaka", "Hesap"],
            rows: [
              ["35 xy 99", "Ayşe Yılmaz"],
              ["35 xy 98", "Kimse"],
            ],
          })
        );
        expect(vehicles.rows.map((row) => row.ok)).toEqual([true, false]);
        // No header and no mapping: no column is read, so every required field is missing.
        expect(
          valueOf<Preview>(
            world.call("transfer.import.preview", {
              kind: "vehicle.profile",
              fileName: "bos.csv",
              rows: [["35 xy 97"]],
            })
          ).errorCount
        ).toBe(1);
        expect(world.read("SELECT COUNT(*) AS n FROM asset_object")).toEqual([
          { n: 0 },
        ]);
        expect(
          refusalOf(
            world.call("transfer.import.preview", {
              kind: "workorder.work-order",
              fileName: "x.xlsx",
              rows: [],
            })
          ).reason
        ).toBe("kindUnknown");
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "verifies the journal and names the attachments a backup carries; a module off has no kinds",
    () => {
      const world = createTestWorld({
        modules: [
          "core",
          "party",
          "attachments",
          "messaging",
          "catalog",
          "asset",
          "forms",
          "workorder",
          "outputs",
          "transfer",
        ],
      });
      try {
        expect(
          valueOf<{ journal: { ok: boolean } }>(
            world.call("transfer.integrity")
          ).journal.ok
        ).toBe(true);
        expect(valueOf(world.call("transfer.attachments.names"))).toEqual([]);
        expect(
          valueOf<{ kind: string }[]>(world.call("transfer.import.kinds")).map(
            (kind) => kind.kind
          )
        ).toEqual(["party.account", "catalog.product"]);
        expect(
          valueOf<Table[]>(world.call("transfer.export.tables")).map(
            (table) => table.name
          )
        ).toEqual(["Hesaplar", "Ürünler ve hizmetler", "İş emirleri"]);
        expect(
          rowOf(
            world.call("party.account:save", { name: "A", kind: "individual" })
          ).name
        ).toBe("A");
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
