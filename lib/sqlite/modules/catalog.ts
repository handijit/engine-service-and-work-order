import { uniqueKey } from "@handijitcom/data";
import { createStore } from "@handijitcom/data/sqlite";
import { systemUnitId } from "@handijitcom/domain-product/sqlite";
import { ENGINE_KIT_TEXTS } from "@handijitcom/engine-kit";
import type { ProductDetail } from "@handijitcom/domain-product";
import {
  BRAND,
  FAULT_CODE,
  PRODUCT,
  serviceError,
} from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { fieldOf, textOf as text } from "../values";
import type {
  RecordServiceRow,
  RecordServiceSave,
} from "@handijitcom/engine-kit";
import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import { allOf, inClause, readPage, searchClause } from "../read";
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

/**
 * The catalog module (`catalog`): domain-product's cards, the brands and fault codes of
 * section 3.1, and `catalog.faultCode.lookup`. The supplier price list import
 * (`catalog.priceList.import`) comes with the import pipeline of `transfer` (M1b).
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
      brand: card.brand === "" ? null : card.brand,
      tracking: card.tracking,
      quality_class: card.qualityClass,
      support_days: card.supportDays,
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
  const saveProduct = (
    { values, version }: RecordServiceSave,
    previous: RecordServiceRow | null
  ): string => {
    const value = fieldOf(values, previous);
    const code = text(value("code"));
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
      });
    // A card is written whole (domain-product): the rest of it goes back as it is.
    const card = product.products.get(previous.id) as ProductDetail;
    return product.products.save({
      id: card.id,
      version: version as number,
      ...fields,
      groupId: card.groupId,
      axisIds: card.axisIds,
      units: card.units.map(
        ({ unitId, factor, isPurchaseDefault, isSaleDefault }) => ({
          unitId,
          factor,
          isPurchaseDefault,
          isSaleDefault,
        })
      ),
      variants: card.variants.map((variant, index) => ({
        id: variant.id,
        version: variant.version,
        key: variant.key,
        sku: variant.sku,
        axisValues: variant.axisValues,
        ...(index === 0
          ? prices
          : {
              salePrice: variant.salePrice,
              purchasePrice: variant.purchasePrice,
            }),
      })),
      barcodes: card.barcodes.map(
        ({ code: barcode, variantKey, unitId, kind, supplierId }) => ({
          code: barcode,
          variantKey,
          unitId,
          kind,
          supplierId,
        })
      ),
      codes: card.codes,
    });
  };
  const productOps = world.bridge(PRODUCT, {
    list: ({ search, filters, offset, limit }) => {
      const kinds = Array.isArray(filters.kind)
        ? (filters.kind as string[])
        : [];
      const page = product.products.list({
        ...(search === "" ? {} : { query: search }),
        ...(kinds.length === 1 ? { kind: kinds[0] as never } : {}),
        offset,
        limit,
      });
      return {
        rows: page.rows.map((row) => getProduct(row.id) as RecordServiceRow),
        total: page.total,
      };
    },
    get: getProduct,
    save: saveProduct,
    remove: ({ id, version }) => {
      if (getProduct(id)?.version !== version)
        throw serviceError("CONFLICT", world.texts.staleVersion, {
          details: { reason: "versionConflict" },
        });
      product.products.remove([id]);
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

  return { ...productOps, ...brandOps, ...faultOps, ...handwritten };
};

export { catalogOperations };
