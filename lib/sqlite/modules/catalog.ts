import { uniqueKey } from "@handijitcom/data";
import { createStore } from "@handijitcom/data/sqlite";
import { STOCKLESS_KINDS } from "@handijitcom/domain-product";
import { systemUnitId } from "@handijitcom/domain-product/sqlite";
import { ENGINE_KIT_TEXTS } from "@handijitcom/engine-kit";
import type { RecordImportRequest } from "@handijitcom/engine-kit";
import type { ProductDetail } from "@handijitcom/domain-product";
import {
  BRAND,
  FAULT_CODE,
  PRODUCT,
  SERVICE_TERMS,
  serviceError,
} from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { refuseInUse } from "../in-use";
import { partPolicy } from "../part-policy";
import { fieldOf, textOf as text } from "../values";
import type {
  RecordServiceRow,
  RecordServiceSave,
} from "@handijitcom/engine-kit";
import { operation, operationTable } from "../operation";
import { serviceOperations } from "./services";
import type { ModuleOps } from "../operation";
import { costMissing, lowStock } from "../cost";
import {
  allOf,
  inClause,
  readPage,
  searchClause,
} from "@handijitcom/engine-kit/sqlite";
import { SERVICE_TABLE } from "../schema";
import { notFound } from "../world";
import type { ServiceWorld } from "../world";

type Raw = Record<string, unknown> & { id: string; version: number };

const MAX_CAUSES = 50;

/** The causes of a fault code: one a line, blank lines left out. */
const causesOf = (value: unknown, texts: ServiceWorld["texts"]): string => {
  const causes = text(value)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  if (causes.length > MAX_CAUSES)
    throw serviceError("INVALID", texts.causeTooMany, {
      fields: [{ field: "causes", message: texts.causeTooMany }],
      details: { reason: "tooManyCauses" },
    });
  return JSON.stringify(causes);
};

/** Refuses a key another live row of the table holds (section 3.1's live unique indexes). */
const assertFree = (
  db: ServiceWorld["engine"]["context"]["db"],
  {
    table,
    where,
    params,
    field,
    self,
  }: {
    table: string;
    where: string;
    params: readonly (string | null)[];
    field: string;
    self: string | null;
  }
): void => {
  const taken = db
    .prepare(
      `SELECT id FROM ${table} WHERE deleted_at IS NULL AND ${where} AND id IS NOT ?`
    )
    .get(...params, self) as { id: string } | undefined;
  if (taken !== undefined)
    throw serviceError("CONFLICT", ENGINE_KIT_TEXTS.valueTaken, {
      fields: [{ field, message: ENGINE_KIT_TEXTS.valueTaken }],
      details: { reason: "valueTaken" },
    });
};

/** What the stock of a part comes to on the list. */
type StockFigures = {
  readonly id: string;
  readonly quantity: number;
  readonly value: number;
  readonly lastUsed: string;
};

/**
 * The catalog module (`catalog`): domain-product's cards, the brands and fault codes of
 * section 3.1, and `catalog.faultCode.lookup`. The supplier price list import
 * (`catalog.priceList.import`) comes with the import pipeline of `transfer`.
 */
const catalogOperations = (world: ServiceWorld): ModuleOps => {
  const { product } = world.services;
  const db = world.engine.context.db;
  const data = world.engine.context.data;

  const unitSymbol = (unitId: string): string =>
    (
      db
        .prepare("SELECT symbol FROM product_unit WHERE id = ?")
        .get(unitId) as {
        symbol: string;
      }
    ).symbol;
  const isCostMissing = db.prepare(
    `SELECT ${costMissing("p")} AS missing FROM product_product p WHERE p.id = ?`
  );
  // What a page of the parts list says of the stock (ux/oto-servis.md 1): what the real warehouses
  // hold of each, what that cost, and the last day one was given to a job or sold.
  const lastOut = (kind: string): string =>
    `(SELECT m.date FROM stock_movement m
       WHERE m.kind = '${kind}' AND m.direction = -1 AND m.variant_id = v.id
         AND m.deleted_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM stock_movement back WHERE back.reverses_id = m.id)
       ORDER BY m.date DESC LIMIT 1)`;
  const stockOfPage = db.prepare(
    `SELECT id, SUM(quantity) AS quantity,
        -- Quantities and costs in ten-thousandths; the value in kuruş.
        CAST(ROUND(SUM(quantity * cost) / 1000000.0) AS INTEGER) AS value,
        MAX(COALESCE(last_issue, ''), COALESCE(last_sale, '')) AS lastUsed
      FROM (SELECT v.product_id AS id, COALESCE(c.avg_cost, 0) AS cost,
          COALESCE((SELECT SUM(s.quantity) FROM stock_summary s
            JOIN stock_warehouse w ON w.id = s.warehouse_id
            WHERE s.variant_id = v.id AND w.kind <> 'virtual'), 0) AS quantity,
          ${lastOut("issue")} AS last_issue, ${lastOut("sale")} AS last_sale
        FROM product_variant v LEFT JOIN stock_item_cost c ON c.variant_id = v.id
        WHERE v.product_id IN (SELECT value FROM json_each(?)))
      GROUP BY id`
  );
  // The parts' own warehouse; without stock (`parts` off) a card has no level to keep.
  const { policyOf, savePolicy, shelfNamed, shelfOf } = partPolicy(
    world.services,
    () => world.registry.stock.defaultWarehouse?.() as string
  );
  const onHand = db.prepare(
    `SELECT MAX(0, COALESCE(SUM(s.quantity), 0)) AS quantity FROM stock_summary s
       JOIN stock_warehouse w ON w.id = s.warehouse_id AND w.kind <> 'virtual'
      WHERE s.variant_id = ?`
  );
  const keepsLevel = (card: ProductDetail): boolean =>
    card.trackStock && world.registry.stock.defaultWarehouse !== null;
  const variantOf = (card: ProductDetail): string =>
    (card.variants[0] as { id: string }).id;
  const productRow = (card: ProductDetail): RecordServiceRow => {
    const variant = card.variants[0];
    return {
      id: card.id,
      version: card.version,
      created_at: card.createdAt,
      updated_at: card.updatedAt,
      deleted_at: null,
      code: card.code,
      name: card.name,
      kind: card.kind,
      unit: unitSymbol(card.baseUnitId),
      sale_price: variant?.salePrice ?? null,
      purchase_price: variant?.purchasePrice ?? null,
      vat_rate: card.vatRate,
      exemption: card.exemptionCode,
      vat: card.vat,
      brand: card.brand === "" ? null : card.brand,
      tracking: card.tracking,
      quality_class: card.qualityClass,
      support_days: card.supportDays,
      // The part page's codes (ux/oto-servis.md 1.3): the first barcode, OEM and equivalent no.
      barcode: card.barcodes[0]?.code ?? null,
      oem_code: card.codes.find((each) => each.kind === "oem")?.code ?? null,
      equivalent_code:
        card.codes.find((each) => each.kind === "equivalent")?.code ?? null,
      ...(keepsLevel(card)
        ? {
            min_stock: policyOf(variantOf(card))?.minQty ?? null,
            shelf: shelfOf(variantOf(card))?.code ?? null,
            supplier: policyOf(variantOf(card))?.supplierId ?? null,
          }
        : { min_stock: null, shelf: null, supplier: null }),
      // A tracked part's stock is entered with its serials, never as a number.
      opening_stock:
        keepsLevel(card) && card.tracking === "none"
          ? (onHand.get(variantOf(card)) as { quantity: number }).quantity
          : null,
      cost_missing:
        (isCostMissing.get(card.id) as { missing: number }).missing === 1,
    };
  };
  const getProduct = (id: string): RecordServiceRow | null => {
    const card = product.products.get(id);
    return card === null ? null : productRow(card);
  };
  // A part's label (`label`, section 6.4): its name, its code and its first bar code.
  if (world.isModuleOn("catalog"))
    world.registry.labels.set("part", (productId) => {
      const card =
        product.products.get(productId) ??
        notFound(world, "record", "productNotFound");
      return {
        title: card.name,
        text: card.brand,
        meta: card.code,
        code: card.barcodes[0]?.code ?? card.code,
      };
    });
  /**
   * The card's barcodes with the form's in front: a changed one replaces the first, an emptied
   * one removes it, the same one keeps the card's as they are.
   */
  const barcodesOf = (
    card: Pick<ProductDetail, "barcodes">,
    variantKey: string,
    given: unknown
  ) => {
    const kept = card.barcodes.map(
      ({ code: barcode, variantKey, unitId, kind, supplierId }) => ({
        code: barcode,
        variantKey,
        unitId,
        kind,
        supplierId,
      })
    );
    const code = text(given).trim();
    if (code === (kept[0]?.code ?? "")) return kept;
    const rest = kept.slice(1);
    return code === ""
      ? rest
      : [
          {
            code,
            variantKey,
            unitId: null,
            kind: "manufacturer" as const,
            supplierId: null,
          },
          ...rest,
        ];
  };
  /** The card's codes with the form's OEM and equivalent no as the first of their kind. */
  const codesOf = (
    card: Pick<ProductDetail, "codes">,
    value: (field: string) => unknown
  ): ProductDetail["codes"] =>
    (
      [
        ["oem", "oem_code"],
        ["equivalent", "equivalent_code"],
      ] as const
    ).reduce<ProductDetail["codes"]>((codes, [kind, field]) => {
      const code = text(value(field)).trim();
      const mine = codes.filter((each) => each.kind === kind);
      if (code === (mine[0]?.code ?? "")) return codes;
      // The others kept, the old first of the kind replaced.
      const rest = codes.filter(
        (each) => each.kind !== kind || each !== mine[0]
      );
      return code === ""
        ? rest
        : [{ kind, code, note: "", accountId: null }, ...rest];
    }, card.codes);
  /** The next free stock code: P-000124 after the highest P- number in the file. */
  const nextStockCode = (): string => {
    const row = db
      .prepare(
        `SELECT MAX(CAST(SUBSTR(code, 3) AS INTEGER)) AS last FROM product_product
          WHERE code GLOB 'P-[0-9]*'`
      )
      .get() as { last: number | null };
    return `P-${String((row.last ?? 0) + 1).padStart(6, "0")}`;
  };
  const saveCard = (
    { values, version }: RecordServiceSave,
    previous: RecordServiceRow | null
  ): string => {
    const value = fieldOf(values, previous);
    // ux/oto-servis.md 1.3: the stock code is made here (P-000124) and never changes; the
    // screens offer no kind (a new card is a part, the record's default).
    const code =
      previous === null
        ? text(value("code")).trim() || nextStockCode()
        : text(previous.code);
    const prices = {
      salePrice: (value("sale_price") ?? null) as never,
      purchasePrice: (value("purchase_price") ?? null) as never,
    };
    const fields = {
      code,
      name: text(value("name")),
      kind: value("kind") as never,
      baseUnitId: systemUnitId(text(value("unit"))),
      vatRate: value("vat_rate") as never,
      exemptionCode:
        value("vat_rate") === 0
          ? ((value("exemption") ?? null) as string | null)
          : null,
      brand: text(value("brand")),
      tracking: value("tracking") as never,
      qualityClass: (value("quality_class") ?? null) as string | null,
      supportDays: (value("support_days") ?? null) as number | null,
    };
    if (previous === null)
      return product.products.save({
        id: null,
        ...fields,
        variants: [{ id: null, key: "default", sku: code, ...prices }],
        barcodes: barcodesOf({ barcodes: [] }, "default", value("barcode")),
        codes: codesOf({ codes: [] }, value),
      });
    // A card is written whole (domain-product): the rest of it goes back as it is.
    const card = product.products.get(previous.id) as ProductDetail;
    const { trackStock, ...rest } = card;
    return product.products.save({
      ...rest,
      version: version as number,
      ...fields,
      // A card that changes its kind takes the new kind's own (a service keeps no stock).
      ...(card.kind === fields.kind ? { trackStock } : {}),
      units: card.units.map(
        ({ unitId, factor, isPurchaseDefault, isSaleDefault }) => ({
          unitId,
          factor,
          isPurchaseDefault,
          isSaleDefault,
        })
      ),
      variants: card.variants.map((variant, index) => ({
        ...variant,
        ...(index === 0 ? prices : {}),
      })),
      barcodes: barcodesOf(
        card,
        (card.variants[0] as { key: string }).key,
        value("barcode")
      ),
      codes: codesOf(card, value),
    });
  };
  const saveProduct = (
    change: RecordServiceSave,
    previous: RecordServiceRow | null
  ): string => {
    const id = saveCard(change, previous);
    const value = fieldOf(change.values, previous);
    const card = product.products.get(id) as ProductDetail;
    const isOther = (field: string): boolean =>
      (value(field) ?? null) !== (previous?.[field] ?? null);
    if (
      keepsLevel(card) &&
      ["min_stock", "shelf", "supplier"].some((field) => isOther(field))
    ) {
      const shelf = ((value("shelf") ?? "") as string).trim();
      savePolicy(variantOf(card), {
        minQty: (value("min_stock") ?? null) as number | null,
        supplierId: (value("supplier") ?? null) as string | null,
        ...(isOther("shelf")
          ? { defaultLocationId: shelf === "" ? null : shelfNamed(shelf) }
          : {}),
      });
    }
    const opening = (value("opening_stock") ?? 0) as number;
    if (previous === null && opening > 0)
      world.registry.parts.enter?.({ product: id, quantity: opening });
    return id;
  };
  const productOps = world.bridge(PRODUCT, {
    list: ({ search, filters, offset, limit }) => {
      // domain-product filters by one kind; the engine's filters name their cards.
      const missing = filters["cost-missing"];
      const low = filters["low-stock"];
      const where = allOf([
        { sql: "p.deleted_at IS NULL", params: [] },
        inClause("p.kind", filters.kind),
        {
          sql:
            typeof missing === "boolean"
              ? `${costMissing("p")} = ${missing ? "1" : "0"}`
              : "",
          params: [],
        },
        {
          sql:
            typeof low === "boolean"
              ? `${lowStock("p")} = ${low ? "1" : "0"}`
              : "",
          params: [],
        },
      ]);
      const ids = db
        .prepare(`SELECT p.id AS id FROM product_product p WHERE ${where.sql}`)
        .all(...where.params) as { id: string }[];
      const page = product.products.list({
        ...(search === "" ? {} : { query: search }),
        ids: ids.map((row) => row.id) as never,
        offset,
        limit,
      });
      const stock = new Map(
        (
          stockOfPage.all(
            JSON.stringify(page.rows.map((row) => row.id))
          ) as unknown as StockFigures[]
        ).map((figures) => [figures.id, figures])
      );
      return {
        rows: page.rows.map((row) => {
          const card = getProduct(row.id) as RecordServiceRow;
          const keepsNone = (STOCKLESS_KINDS as readonly unknown[]).includes(
            card.kind
          );
          const figures = stock.get(row.id) as StockFigures;
          return {
            ...card,
            on_hand: keepsNone ? null : figures.quantity,
            stock_value: keepsNone ? null : figures.value,
            last_used: figures.lastUsed || null,
          };
        }),
        total: page.total,
      };
    },
    get: getProduct,
    save: saveProduct,
    remove: ({ id, version }) => {
      const card = product.products.get(id);
      if (card?.version !== version)
        throw serviceError("CONFLICT", world.texts.staleVersion, {
          details: { reason: "versionConflict" },
        });
      refuseInUse(world, "part", [id, ...card.variants.map((each) => each.id)]);
      const [refused] = product.products.remove([id]).skipped;
      if (refused !== undefined)
        throw serviceError("CONFLICT", refused.reason, {
          details: { reason: "productInUse" },
        });
    },
  });

  const brands = createStore<Raw>(data, SERVICE_TABLE.service_brand);
  const brandRow = (raw: Raw): RecordServiceRow => ({
    id: raw.id,
    version: raw.version,
    created_at: raw.created_at,
    updated_at: raw.updated_at,
    deleted_at: null,
    name: raw.name,
    warranty_months: raw.warranty_months,
    visit_fee_text: raw.visit_fee_text === "" ? null : raw.visit_fee_text,
    account: raw.account_id,
    active: raw.active === 1,
  });
  const getBrand = (id: string): RecordServiceRow | null => {
    const raw = brands.get(id);
    return raw === undefined ? null : brandRow(raw);
  };
  // A file exported while the kind was always "Parça" reads back in a program with its own word.
  const ownWords = (input: unknown): unknown => {
    const request = input as RecordImportRequest;
    const { kind } = request.mapping;
    return {
      ...request,
      rows: request.rows.map((row) =>
        row.map((cell, at) =>
          at === kind && cell === SERVICE_TERMS.part ? "stock" : cell
        )
      ),
    };
  };
  const importOps = Object.fromEntries(
    ["import-preview", "import-commit"].map((step) => {
      const channel = `catalog.product:${step}`;
      const run = productOps[channel] as (input: unknown) => unknown;
      return [channel, (input: unknown) => run(ownWords(input))];
    })
  );

  const brandOps = world.bridge(BRAND, {
    list: ({ search, filters, offset, limit }) => {
      const page = readPage<Raw>(db, {
        select: "*",
        from: "service_brand",
        where: allOf([
          { sql: "deleted_at IS NULL", params: [] },
          searchClause("search", search),
          typeof filters.active === "boolean"
            ? { sql: "active = ?", params: [filters.active ? 1 : 0] }
            : { sql: "", params: [] },
        ]),
        orderBy: "name_key, id",
        offset,
        limit,
      });
      return { rows: page.rows.map(brandRow), total: page.total };
    },
    get: getBrand,
    save: ({ values, version }, previous) => {
      const columns: Record<string, unknown> = {};
      if (Object.hasOwn(values, "name")) {
        columns.name = text(values.name);
        columns.name_key = uniqueKey(text(values.name));
        assertFree(db, {
          table: "service_brand",
          where: "name_key = ?",
          params: [columns.name_key as string],
          field: "name",
          self: previous?.id ?? null,
        });
      }
      if (Object.hasOwn(values, "warranty_months"))
        columns.warranty_months = values.warranty_months;
      if (Object.hasOwn(values, "visit_fee_text"))
        columns.visit_fee_text = text(values.visit_fee_text);
      if (Object.hasOwn(values, "account"))
        columns.account_id = values.account ?? null;
      if (Object.hasOwn(values, "active"))
        columns.active = values.active === true;
      return previous === null
        ? brands.insert({
            claim_columns_json: "[]",
            portal_fields_json: "[]",
            ...columns,
          }).id
        : brands.update(previous.id, version as number, columns).id;
    },
    remove: ({ id, version }) => {
      brands.remove(id, version);
    },
    restore: ({ id, version }) => brandRow(brands.restore(id, version)),
  });

  const faultCodes = createStore<Raw>(data, SERVICE_TABLE.service_fault_code);
  const faultRow = (raw: Raw): RecordServiceRow => ({
    id: raw.id,
    version: raw.version,
    created_at: raw.created_at,
    updated_at: raw.updated_at,
    deleted_at: null,
    brand: raw.brand_id,
    object_type_code: raw.object_type_code === "" ? null : raw.object_type_code,
    code: raw.code,
    description: raw.description,
    causes:
      (JSON.parse(raw.causes_json as string) as string[]).join("\n") || null,
  });
  const getFault = (id: string): RecordServiceRow | null => {
    const raw = faultCodes.get(id);
    return raw === undefined ? null : faultRow(raw);
  };
  const faultOps = world.bridge(FAULT_CODE, {
    list: ({ search, filters, offset, limit }) => {
      const page = readPage<Raw>(db, {
        select: "*",
        from: "service_fault_code",
        where: allOf([
          { sql: "deleted_at IS NULL", params: [] },
          searchClause("search", search),
          inClause("brand_id", filters.brand),
        ]),
        orderBy: "code_key, id",
        offset,
        limit,
      });
      return { rows: page.rows.map(faultRow), total: page.total };
    },
    get: getFault,
    save: ({ values, version }, previous) => {
      const columns: Record<string, unknown> = {};
      if (Object.hasOwn(values, "brand")) columns.brand_id = values.brand;
      if (Object.hasOwn(values, "object_type_code"))
        columns.object_type_code = text(values.object_type_code);
      if (Object.hasOwn(values, "code")) {
        columns.code = text(values.code);
        columns.code_key = uniqueKey(text(values.code));
      }
      if (Object.hasOwn(values, "description"))
        columns.description = text(values.description);
      if (Object.hasOwn(values, "causes"))
        columns.causes_json = causesOf(values.causes, world.texts);
      const value = fieldOf(values, previous);
      assertFree(db, {
        table: "service_fault_code",
        where:
          "coalesce(brand_id, '') = coalesce(?, '') AND object_type_code = ? AND code_key = ?",
        params: [
          (value("brand") ?? null) as string | null,
          text(value("object_type_code")),
          uniqueKey(text(value("code"))),
        ],
        field: "code",
        self: previous?.id ?? null,
      });
      return previous === null
        ? faultCodes.insert(columns).id
        : faultCodes.update(previous.id, version as number, columns).id;
    },
    remove: ({ id, version }) => {
      faultCodes.remove(id, version);
    },
    restore: ({ id, version }) => faultRow(faultCodes.restore(id, version)),
  });

  const handwritten = operationTable(world, "catalog", {
    ...serviceOperations(world),
    "catalog.faultCode.lookup": operation({
      input: z.object({
        brand: z.string().min(1).nullable().optional(),
        code: z.string().trim().min(1),
      }),
      run: ({ brand, code }) =>
        (
          db
            .prepare(
              `SELECT * FROM service_fault_code WHERE deleted_at IS NULL AND code_key = ?
                 AND (brand_id IS ? OR brand_id IS NULL)
               ORDER BY brand_id IS NULL, object_type_code, id`
            )
            .all(uniqueKey(code), brand ?? null) as Raw[]
        ).map((raw) => {
          const row = faultRow(raw);
          return {
            id: row.id,
            brand: row.brand,
            code: row.code,
            description: row.description,
            causes: JSON.parse(raw.causes_json as string) as string[],
          };
        }),
    }),
  });

  return {
    ...productOps,
    ...importOps,
    ...brandOps,
    ...faultOps,
    ...handwritten,
  };
};

export { catalogOperations };
