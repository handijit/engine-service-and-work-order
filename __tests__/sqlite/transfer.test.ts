import { suggestMapping } from "@handijitcom/data";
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
type Field = Parameters<typeof suggestMapping>[1][number];
type Report = {
  createCount: number;
  updateCount: number;
  errorCount: number;
  warningCount: number;
  rows: { row: number; action: string; issues: { field: string }[] }[];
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
          "Müşteriler",
          "Ürünler ve hizmetler",
          "Araçlar",
          "İş emirleri",
        ]);
        expect(tables[1]?.rows).toHaveLength(201);
        expect(tables[2]?.rows).toContainEqual(
          expect.arrayContaining(["34 ABC 123", "Ayşe Yılmaz"])
        );
        // Every field the import takes: plate, VIN, make, model, year, colour, owner and
        // the three due days; the gone owner's cell empty.
        expect(tables[2]?.rows).toContainEqual([
          "06 ZZ 100",
          ...Array.from({ length: 9 }, () => null),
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
    "checks every row without writing, then imports and takes the import back",
    () => {
      const world = createTestWorld();
      try {
        const kinds = valueOf<{ kind: string; fields: Field[] }[]>(
          world.call("transfer.import.kinds")
        );
        expect(kinds.map((kind) => kind.kind)).toEqual([
          "party.account",
          "catalog.product",
          "vehicle.profile",
        ]);
        const mappingOf = (kind: string, headers: string[]) =>
          suggestMapping(
            headers,
            (kinds.find((known) => known.kind === kind) as { fields: Field[] })
              .fields
          );
        const accounts = world.call<Report>("party.account:import-preview", {
          fileName: "hesaplar.xlsx",
          mapping: mappingOf("party.account", ["Ad", "Tür"]),
          rows: [
            ["Ayşe Yılmaz", "Bireysel"],
            ["Mehmet Kaya", "Uzaylı"],
            [null, "Bireysel"],
          ],
        });
        expect(accounts).toMatchObject({ createCount: 1, errorCount: 2 });
        expect(accounts.rows[1]?.issues.map((issue) => issue.field)).toEqual([
          "kind",
        ]);
        const products = world.call<Report>("catalog.product:import-preview", {
          fileName: "urunler.csv",
          rows: [["F1", "Filtre", "Parça", "12,345678"]],
          mapping: { code: 0, name: 1, kind: 2, sale_price: 3 },
          firstRow: 5,
        });
        expect(products).toMatchObject({ createCount: 1, warningCount: 1 });
        expect(products.rows[0]?.row).toBe(5);
        expect(world.read("SELECT COUNT(*) AS n FROM product_product")).toEqual(
          [{ n: 0 }]
        );
        // The commit writes through domain-product; the undo takes it back.
        const committed = world.call<{ ok: true; batchId: number }>(
          "catalog.product:import-commit",
          {
            fileName: "urunler.csv",
            rows: [["F1", "Filtre", "Parça", "12,34"]],
            mapping: { code: 0, name: 1, kind: 2, sale_price: 3 },
          }
        );
        expect(
          world.read(
            "SELECT COUNT(*) AS n FROM product_product WHERE deleted_at IS NULL"
          )
        ).toEqual([{ n: 1 }]);
        expect(
          world.call("catalog.product:import-undo", committed.batchId)
        ).toMatchObject({ ok: true, done: 1 });
        expect(
          world.read(
            "SELECT COUNT(*) AS n FROM product_product WHERE deleted_at IS NULL"
          )
        ).toEqual([{ n: 0 }]);
        expect(
          refusalOf(
            world.call("transfer.export.tables", { kinds: ["billing.invoice"] })
          ).reason
        ).toBe("kindUnknown");
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "takes the devices in and out with their guarantee's day",
    () => {
      const world = createTestWorld({
        modules: [
          "core",
          "party",
          "attachments",
          "outputs",
          "asset",
          "transfer",
        ],
      });
      try {
        save(world, "asset.type", { code: "K", name: "Kombi" });
        save(world, "party.account", {
          name: "Ayşe Yılmaz",
          kind: "individual",
        });
        const row = [
          "Kombi",
          "KMB-1",
          "Demirdöküm",
          "Ayşe Yılmaz",
          "31.01.2029",
        ];
        const mapping = {
          type: 0,
          code: 1,
          name: 2,
          owner: 3,
          warranty_ends_on: 4,
        };
        const commit = (rows: string[][]) =>
          world.call("asset.object:import-commit", {
            fileName: "cihazlar.xlsx",
            rows,
            mapping,
          });
        expect(commit([row])).toMatchObject({ ok: true });
        const exported = (): Record<string, unknown> => {
          const [table] = valueOf<Table[]>(
            world.call("transfer.export.tables", { kinds: ["asset.object"] })
          ) as [Table];
          return Object.fromEntries(
            table.columns.map(({ header }, index) => [
              header,
              table.rows[0]?.[index],
            ])
          );
        };
        expect(exported()).toMatchObject({ Ad: "Demirdöküm" });
        expect(
          world.read("SELECT ends_on FROM service_object_warranty")
        ).toEqual([{ ends_on: "2029-01-31" }]);
        expect(exported()["Garanti bitişi"]).toBeTruthy();
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "verifies the journal; a module off has no kinds",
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
        expect(
          valueOf<{ kind: string }[]>(world.call("transfer.import.kinds")).map(
            (kind) => kind.kind
          )
        ).toEqual(["party.account", "catalog.product", "asset.object"]);
        expect(
          valueOf<Table[]>(world.call("transfer.export.tables")).map(
            (table) => table.name
          )
        ).toEqual([
          "Müşteriler",
          "Ürünler ve hizmetler",
          "Cihazlar",
          "İş emirleri",
        ]);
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
