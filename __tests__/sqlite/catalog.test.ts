import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createDataContext } from "@handijitcom/data/sqlite";
import { asPrice4, asQty4 } from "@handijitcom/decimal";
import {
  createProductService,
  systemUnitId,
} from "@handijitcom/domain-product/sqlite";

import {
  refusalOf,
  rowOf,
  save,
  SLOW,
  valueOf,
  writer,
} from "../support/world";

let world: TestWorld;
beforeEach(() => {
  world = createTestWorld();
});
afterEach(() => {
  world.close();
});

type Page = { rows: Record<string, unknown>[]; total: number };

describe("catalog: products", () => {
  it(
    "keeps a card with one variant, its prices and VAT, and writes it back whole",
    () => {
      const pad = save(world, "catalog.product", {
        code: "FB-01",
        name: "Fren balatası",
        kind: "stock",
        unit: "takım",
        sale_price: 1_500_000,
        purchase_price: 900_000,
        vat_rate: 2000,
        brand: "Bosch",
      });
      expect(pad).toMatchObject({
        unit: "takım",
        sale_price: 1_500_000,
        brand: "Bosch",
      });
      const oil = save(world, "catalog.product", {
        code: "YG-01",
        name: "Motor yağı",
        kind: "consumable",
      });
      expect(oil).toMatchObject({
        unit: "adet",
        sale_price: null,
        // Left empty, the company's rate is its rate.
        vat_rate: null,
        brand: null,
      });
      save(world, "catalog.product", {
        code: "SRV",
        name: "Arıza tespiti",
        kind: "service",
      });
      const changed = save(world, "catalog.product", {
        id: pad.id,
        version: pad.version,
        sale_price: 1_650_000,
      });
      expect(changed).toMatchObject({
        sale_price: 1_650_000,
        purchase_price: 900_000,
        unit: "takım",
      });
      expect(
        world.call<Page>("catalog.product:list", { search: "fren" }).rows
      ).toMatchObject([{ id: pad.id }]);
      expect(
        world.call<Page>("catalog.product:list", {
          filters: { kind: ["service"] },
        }).total
      ).toBe(1);
      expect(
        world
          .call<Page>("catalog.product:list", {
            filters: { kind: ["service", "stock"] },
          })
          .rows.map((row) => row.code)
      ).toEqual(["SRV", "FB-01"]);
      expect(
        refusalOf(
          world.call("catalog.product:remove", { id: oil.id, version: 9 })
        )
      ).toMatchObject({ code: "CONFLICT", reason: "versionConflict" });
      rowOf(
        world.call("catalog.product:remove", {
          id: oil.id,
          version: oil.version,
        })
      );
      expect(refusalOf(world.call("catalog.product:get", oil.id)).code).toBe(
        "NOT_FOUND"
      );
      expect(world.call<Page>("catalog.product:list", {}).total).toBe(2);
    },
    SLOW
  );

  it(
    "writes back a card with several variants, barcodes and codes as it was",
    () => {
      // A card made by another screen of the program (domain-product's own), changed here.
      const db = writer(world);
      const service = createProductService(createDataContext(db), {
        companyRate: () => 2_000 as never,
      });
      const id = service.products.save({
        id: null,
        code: "LS-1",
        name: "Lastik",
        baseUnitId: systemUnitId("adet"),
        variants: [
          { id: null, key: "yaz", sku: "LS-1-Y", salePrice: asPrice4(10_000) },
          { id: null, key: "kis", sku: "LS-1-K", salePrice: asPrice4(12_000) },
        ],
        units: [{ unitId: systemUnitId("koli"), factor: asQty4(40_000) }],
        barcodes: [{ code: "8690000000012", variantKey: "kis" }],
        codes: [{ kind: "oem", code: "OEM-1" }],
      });
      db.close();
      const card = rowOf(world.call("catalog.product:get", id));
      const again = save(world, "catalog.product", {
        id,
        version: card.version,
        sale_price: 11_000,
      });
      expect(again).toMatchObject({ sale_price: 11_000 });
      expect(
        world.read(
          "SELECT sku, sale_price FROM product_variant WHERE product_id = ? ORDER BY sku",
          id
        )
      ).toEqual([
        { sku: "LS-1-K", sale_price: 12_000 },
        { sku: "LS-1-Y", sale_price: 11_000 },
      ]);
      expect(world.read("SELECT code FROM product_barcode")).toEqual([
        { code: "8690000000012" },
      ]);
    },
    SLOW
  );
});

describe("catalog: brands and fault codes (section 3.1)", () => {
  it(
    "keeps brands with a unique name and fault codes with their causes",
    () => {
      const account = save(world, "party.account", {
        name: "Bosch Türkiye",
        kind: "supplier",
      });
      const bosch = save(world, "catalog.brand", {
        name: "Bosch",
        warranty_months: 36,
        visit_fee_text: "Ziyaret ücreti 500 TL",
        account: account.id,
        active: true,
      });
      expect(bosch).toMatchObject({
        warranty_months: 36,
        account: account.id,
        active: true,
      });
      const plain = save(world, "catalog.brand", { name: "Vaillant" });
      expect(plain).toMatchObject({
        warranty_months: 24,
        visit_fee_text: null,
        active: true,
      });
      expect(
        refusalOf(world.call("catalog.brand:save", { name: "BOSCH" }))
      ).toMatchObject({
        code: "CONFLICT",
        fields: ["name"],
      });
      const off = save(world, "catalog.brand", {
        id: plain.id,
        version: plain.version,
        active: false,
        warranty_months: 12,
        visit_fee_text: "Yok",
        account: null,
      });
      expect(off).toMatchObject({
        active: false,
        warranty_months: 12,
        name: "Vaillant",
      });
      expect(
        world.call<Page>("catalog.brand:list", { filters: { active: false } })
          .rows
      ).toMatchObject([{ id: plain.id }]);
      expect(
        world.call<Page>("catalog.brand:list", { search: "bos" }).total
      ).toBe(1);
      expect(
        world.call<Page>("catalog.brand:list", { filters: { active: true } })
          .total
      ).toBe(1);
      const renamed = save(world, "catalog.brand", {
        id: bosch.id,
        version: bosch.version,
        name: "Bosch TR",
      });
      expect(renamed).toMatchObject({ warranty_months: 36, active: true });
      expect(
        refusalOf(
          world.call(
            "catalog.brand:get",
            "01a26e49-0000-7000-8000-000000000000"
          )
        ).code
      ).toBe("NOT_FOUND");
      expect(
        refusalOf(
          world.call(
            "catalog.fault-code:get",
            "01a26e49-0000-7000-8000-000000000000"
          )
        ).code
      ).toBe("NOT_FOUND");

      const f1 = save(world, "catalog.fault-code", {
        brand: bosch.id,
        object_type_code: "kombi",
        code: "F28",
        description: "Ateşleme yok",
        causes: "Gaz yok\n\n Elektrot arızası ",
      });
      expect(f1).toMatchObject({
        causes: "Gaz yok\nElektrot arızası",
        object_type_code: "kombi",
      });
      const general = save(world, "catalog.fault-code", {
        code: "F28",
        description: "Genel ateşleme",
      });
      expect(general).toMatchObject({
        brand: null,
        causes: null,
        object_type_code: null,
      });
      expect(
        refusalOf(
          world.call("catalog.fault-code:save", {
            code: "f28",
            description: "İkinci",
          })
        )
      ).toMatchObject({ code: "CONFLICT", fields: ["code"] });
      expect(
        refusalOf(
          world.call("catalog.fault-code:save", {
            code: "F99",
            description: "Çok neden",
            causes: Array.from(
              { length: 51 },
              (_, index) => `Neden ${index}`
            ).join("\n"),
          })
        )
      ).toMatchObject({ code: "INVALID", reason: "tooManyCauses" });
      const edited = save(world, "catalog.fault-code", {
        id: general.id,
        version: general.version,
        description: "Genel ateşleme hatası",
      });
      expect(edited.code).toBe("F28");
      const caused = save(world, "catalog.fault-code", {
        id: edited.id,
        version: edited.version,
        causes: "Pil",
      });
      expect(caused).toMatchObject({
        causes: "Pil",
        description: "Genel ateşleme hatası",
      });
      expect(
        world.call<Page>("catalog.fault-code:list", {
          search: "atesleme",
          filters: { brand: [bosch.id] },
        }).rows
      ).toMatchObject([{ id: f1.id }]);

      const found = valueOf<{ id: string; causes: string[] }[]>(
        world.call("catalog.faultCode.lookup", { brand: bosch.id, code: "f28" })
      );
      expect(found.map((row) => row.id)).toEqual([f1.id, general.id]);
      expect(found[0]?.causes).toEqual(["Gaz yok", "Elektrot arızası"]);
      expect(
        valueOf<unknown[]>(
          world.call("catalog.faultCode.lookup", { code: "F28" })
        )
      ).toHaveLength(1);

      const removed = rowOf(
        world.call("catalog.fault-code:remove", {
          id: f1.id,
          version: f1.version,
        })
      );
      expect(
        rowOf(
          world.call("catalog.fault-code:restore", {
            id: f1.id,
            version: removed.version,
          })
        )
      ).toMatchObject({
        code: "F28",
      });
      const gone = rowOf(
        world.call("catalog.brand:remove", { id: off.id, version: off.version })
      );
      expect(
        rowOf(
          world.call("catalog.brand:restore", {
            id: off.id,
            version: gone.version,
          })
        ).name
      ).toBe("Vaillant");
    },
    SLOW
  );
});

describe("a part's shelf and level", () => {
  it(
    "is taken off its shelf, and stands among those that are not low",
    () => {
      const pad = save(world, "catalog.product", {
        code: "FB-01",
        name: "Fren balatası",
        kind: "stock",
        shelf: "A-1",
      });
      expect(pad.shelf).toBe("A-1");
      expect(
        save(world, "catalog.product", {
          id: pad.id,
          version: pad.version,
          shelf: "",
        }).shelf
      ).toBeNull();
      const listed = (low: boolean): number =>
        (
          world.call("catalog.product:list", {
            filters: { "low-stock": low },
          }) as Page
        ).total;
      expect(listed(false)).toBe(1);
      expect(listed(true)).toBe(0);
    },
    SLOW
  );
});
