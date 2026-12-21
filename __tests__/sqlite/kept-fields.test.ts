import { createDataContext } from "@handijitcom/data/sqlite";
import { createDynamicFormService } from "@handijitcom/domain-dynamic-form/sqlite";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { partCard } from "../support/parts";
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

/** What a product's row holds beside its form's fields. */
const HIDDEN =
  "status, description, shelf_life_days, issue_rule, weight_g, vat_inclusive, track_stock";
const hidden = (id: string): object =>
  world.read<object>(
    `SELECT ${HIDDEN} FROM product_product WHERE id = ?`,
    id
  )[0] as object;

describe("a form keeps the fields it does not show", () => {
  it(
    "a part's card",
    () => {
      const card = partCard(world, "P1");
      const db = writer(world);
      db.prepare(
        `UPDATE product_product SET status = 'passive', description = 'açıklama',
           shelf_life_days = 30, issue_rule = 'fifo', weight_g = 500, vat_inclusive = 1,
           track_stock = 0 WHERE id = ?`
      ).run(card.id);
      db.close();
      const before = hidden(card.id);
      save(world, "catalog.product", {
        id: card.id,
        version: card.version,
        name: "Balata ön",
      });
      expect(hidden(card.id)).toEqual(before);
      expect(before).toMatchObject({ status: "passive", track_stock: 0 });
      // A card that becomes a service keeps no stock.
      const goods = partCard(world, "P2");
      expect(
        save(world, "catalog.product", {
          id: goods.id,
          version: goods.version,
          kind: "service",
        })
      ).toMatchObject({ kind: "service", cost_missing: false });
    },
    SLOW
  );

  it(
    "a service's card; an emptied field is still cleared",
    () => {
      const part = partCard(world, "P1");
      const id = valueOf<string>(
        world.call("catalog.service.save", {
          name: "Ekran değişimi",
          price: 10_000_000,
          vatRate: 2000,
          workType: "ONR",
          workHours: 2,
          description: "Ekran sökülür",
          model: "iPhone 13",
          qualityClass: "original",
          supportDays: 90,
          parts: [{ product: part.id, quantity: 10_000 }],
        })
      );
      const get = () =>
        valueOf<Record<string, unknown>>(
          world.call("catalog.service.get", { id })
        );
      const before = get();
      const change = (patch: object) =>
        valueOf(
          world.call("catalog.service.save", {
            id,
            version: get().version,
            name: "Ekran değişimi",
            price: 12_000_000,
            vatRate: 2000,
            ...patch,
          })
        );
      change({});
      expect(get()).toEqual({
        ...before,
        version: expect.any(Number),
        price: 12_000_000,
      });
      change({
        workType: null,
        workHours: null,
        description: "",
        model: null,
        qualityClass: null,
        supportDays: null,
        parts: [],
      });
      expect(get()).toMatchObject({
        workType: null,
        workHours: null,
        description: "",
        model: null,
        qualityClass: null,
        supportDays: null,
        parts: [],
      });
      // A service that had none keeps none.
      change({});
      expect(get()).toMatchObject({ model: null, supportDays: null });
    },
    SLOW
  );

  it(
    "a form template's description, state and target",
    () => {
      const db = writer(world);
      const { id } = createDynamicFormService(
        createDataContext(db)
      ).templates.save({
        id: null,
        code: "KABUL",
        name: "Kabul",
        kind: "intake",
        targetType: "workorder.work_order",
        description: "Girişte doldurulur",
        status: "passive",
        fields: [{ kind: "yes_no", code: "ok", label: "Tamam mı?" }],
      });
      db.close();
      const read = () =>
        world.read(
          "SELECT description, status, target_type FROM dynamicform_template WHERE id = ?",
          id
        );
      const before = read();
      expect(before).toMatchObject([{ status: "passive" }]);
      save(world, "forms.template", {
        id,
        version: rowOf(world.call("forms.template:get", id)).version,
        name: "Kabul formu",
      });
      expect(read()).toEqual(before);
    },
    SLOW
  );
});

describe("a refused removal says so", () => {
  it(
    "a part with stock movements and a service in use stay",
    () => {
      const card = partCard(world, "P1");
      valueOf(
        world.call("parts.stock.enter", { product: card.id, quantity: 10_000 })
      );
      expect(
        refusalOf(
          world.call("catalog.product:remove", {
            id: card.id,
            version: card.version,
          })
        )
      ).toMatchObject({ code: "CONFLICT", reason: "productInUse" });
      expect(rowOf(world.call("catalog.product:get", card.id)).code).toBe("P1");
      // The same card as an older file may hold it: a service with stock movements.
      const db = writer(world);
      db.prepare(
        "UPDATE product_product SET kind = 'service' WHERE id = ?"
      ).run(card.id);
      db.close();
      expect(
        refusalOf(
          world.call("catalog.service.remove", {
            id: card.id,
            version: card.version,
          })
        )
      ).toMatchObject({ code: "CONFLICT", reason: "productInUse" });
    },
    SLOW
  );
});
