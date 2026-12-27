import { partLabelDocument, shelfLabelDocument } from "@handijitcom/barcode";
import type { ProductDetail } from "@handijitcom/domain-product";
import { serviceError } from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { STANDS_SQL } from "../documents";
import { costMissing, costOf } from "../cost";
import { labelFonts, shelfWords } from "../label-fonts";
import { operation } from "../operation";
import { CORRECTION_SOURCE } from "../stock-kinds";
import type { OperationSpec } from "../operation";
import { readPage } from "@handijitcom/engine-kit/sqlite";
import { notFound } from "../world";
import type { ServiceWorld } from "../world";

const id = z.string().min(1);
const qty = z.number().int().positive();

/** A stock movement's source a part page links (the document of the row). */
type MovementDocument =
  | { readonly view: "work-order"; readonly id: string; readonly label: string }
  | {
      readonly view: "purchase-order";
      readonly id: string;
      readonly label: string;
      readonly tab: string;
    }
  | { readonly view: "customer"; readonly id: string; readonly label: string };

type MovementRaw = {
  id: string;
  date: string;
  kind: string;
  direction: number;
  quantity: number;
  warehouse: string;
  shelf: string;
  note: string | null;
  sourceType: string | null;
  sourceId: string | null;
  isReversal: number;
  isTakenBack: number;
  workOrderId: string | null;
  workOrderCode: string | null;
  dispatchType: string | null;
  dispatchNumber: string | null;
  orderId: string | null;
  orderNumber: string | null;
  supplier: string | null;
};

/** What the part page reads of a card besides its stock (domain-product). */
type PartHead = {
  readonly card: ProductDetail;
  readonly variantId: string;
};

/**
 * The part page (ux/oto-servis.md 1.3, engine 8.1): a part's card, its stock (domain-stock: on
 * hand, reserved, on order, available, per shelf), its movements with their documents, its
 * stock settings (the shelf is a `stock_location` of the main warehouse, the critical level and
 * the supplier its item policy), a stock entry, and its part and shelf labels laid out by
 * `@handijitcom/barcode` (the engine keeps no copy of either; the page prints the document
 * through app-kit's document channel).
 */
const partPageOperations = (
  world: ServiceWorld,
  mainWarehouse: () => string
): Record<string, OperationSpec> => {
  const { product, stock } = world.services;
  const db = world.engine.context.db;

  const headOf = (productId: string): PartHead => {
    const card =
      product.products.get(productId) ??
      notFound(world, "product", "productNotFound");
    return {
      card,
      // The engine's cards have one variant each.
      variantId: (card.variants[0] as { id: string }).id,
    };
  };
  const stocked = (productId: string): PartHead => {
    const head = headOf(productId);
    if (!head.card.trackStock)
      throw serviceError("WRONG_STATUS", world.texts.partNotStocked, {
        details: { reason: "partNotStocked" },
      });
    return head;
  };
  const policyOf = (variantId: string) =>
    stock.policies.get(variantId as never, mainWarehouse() as never);
  /** The part's policy in the main warehouse changed in the given parts, the others kept. */
  const savePolicy = (
    variantId: string,
    patch: {
      readonly minQty?: number | null;
      readonly supplierId?: string | null;
      readonly defaultLocationId: string | null;
    }
  ): void => {
    const policy = policyOf(variantId);
    stock.policies.save({
      variantId: variantId as never,
      warehouseId: mainWarehouse() as never,
      minQty: (patch.minQty === undefined
        ? (policy?.minQty ?? null)
        : patch.minQty) as never,
      maxQty: policy?.maxQty ?? null,
      orderMultiple: policy?.orderMultiple ?? null,
      leadDays: policy?.leadDays ?? null,
      supplierId: (patch.supplierId === undefined
        ? (policy?.supplierId ?? null)
        : patch.supplierId) as never,
      defaultLocationId: patch.defaultLocationId as never,
    });
  };
  /** A shelf of the main warehouse by its code, made when it is new. */
  const shelfNamed = (code: string): string => {
    const warehouseId = mainWarehouse();
    const found = stock.locations
      .list(warehouseId as never)
      .find((location) => location.code === code);
    return (
      found?.id ??
      stock.locations.save({
        id: null,
        warehouseId: warehouseId as never,
        code,
      })
    );
  };
  const shelfOf = (variantId: string) => {
    const locationId = policyOf(variantId)?.defaultLocationId ?? null;
    return locationId === null
      ? null
      : {
          id: locationId,
          // A shelf a policy names is never removed (domain-stock clears the policy first).
          code: (stock.locations.get(locationId) as { code: string }).code,
        };
  };
  /** What is ordered from suppliers and not yet received (issued purchase orders). */
  const onOrderOf = (variantId: string): number =>
    (
      db
        .prepare(
          `SELECT COALESCE(SUM(MAX(l.quantity - COALESCE((
             SELECT SUM(r.quantity) FROM commercialdocument_line r
             JOIN commercialdocument_document d ON d.id = r.document_id
             WHERE r.source_line_id = l.id AND r.deleted_at IS NULL AND ${STANDS_SQL}
           ), 0), 0)), 0) AS quantity
           FROM commercialdocument_line l
           JOIN commercialdocument_document d ON d.id = l.document_id
           WHERE d.type = 'purchase_order' AND ${STANDS_SQL}
             AND l.deleted_at IS NULL AND l.item_type = 'product.variant' AND l.item_id = ?`
        )
        .get(variantId) as { quantity: number }
    ).quantity;
  /** The parts whose shelf is this one, or that lie on it: a whole shelf's labels. */
  const partsOnShelf = (locationId: string): string[] =>
    (
      db
        .prepare(
          `SELECT DISTINCT v.product_id AS id, p.name AS name FROM product_variant v
           JOIN product_product p ON p.id = v.product_id
           WHERE p.deleted_at IS NULL AND v.id IN (
             SELECT variant_id FROM stock_item_policy
               WHERE default_location_id = ? AND deleted_at IS NULL
             UNION SELECT variant_id FROM stock_balance
               WHERE location_key = ? AND quantity <> 0)
           ORDER BY p.name, p.id`
        )
        .all(locationId, locationId) as { id: string }[]
    ).map((row) => row.id);
  const codeCount = (card: ProductDetail, kind: string): string[] =>
    card.codes.filter((code) => code.kind === kind).map((code) => code.code);
  /** A label document, its encoder's refusal of a code said in the user's words. */
  const labelled = (
    title: string,
    render: () => { html: string; widthMm: number; heightMm: number }
  ) => {
    try {
      return { title, ...render() };
    } catch {
      throw serviceError("INVALID", world.texts.labelCode, {
        details: { reason: "labelCode" },
      });
    }
  };

  return {
    "parts.part.view": operation({
      input: z.object({ product: id }),
      run: ({ product: productId }) => {
        const { card, variantId } = headOf(productId);
        const variant = card.variants[0] as (typeof card.variants)[number];
        const policy = policyOf(variantId);
        const supplier =
          policy?.supplierId == null
            ? null
            : world.services.party.accounts.get(policy.supplierId);
        // On hand per shelf of the real warehouses (a reservation holds a warehouse's stock,
        // not a shelf's); the totals are the warehouses' summaries.
        const locations = db
          .prepare(
            `SELECT w.id AS warehouseId, w.name AS warehouse, l.id AS locationId,
               COALESCE(l.code, '') AS shelf, SUM(b.quantity) AS onHand
             FROM stock_balance b JOIN stock_warehouse w ON w.id = b.warehouse_id
             LEFT JOIN stock_location l ON l.id = b.location_key
             WHERE b.variant_id = ? AND b.quantity <> 0 AND w.kind <> 'virtual'
             GROUP BY w.id, l.id ORDER BY w.name, shelf`
          )
          .all(variantId) as {
          warehouseId: string;
          warehouse: string;
          locationId: string | null;
          shelf: string;
          onHand: number;
        }[];
        const { onHand, reserved } = db
          .prepare(
            `SELECT COALESCE(SUM(s.quantity), 0) AS onHand,
               COALESCE(SUM(s.reserved), 0) AS reserved
             FROM stock_summary s JOIN stock_warehouse w ON w.id = s.warehouse_id
             WHERE s.variant_id = ? AND w.kind <> 'virtual'`
          )
          .get(variantId) as { onHand: number; reserved: number };
        const shelf = shelfOf(variantId);
        const critical = policy?.minQty ?? null;
        // With nothing on hand its own shelf is there all the same: its quantity is typed on it.
        if (card.trackStock && locations.length === 0)
          locations.push({
            warehouseId: mainWarehouse(),
            warehouse: (
              stock.warehouses.get(mainWarehouse() as never) as { name: string }
            ).name,
            locationId: shelf?.id ?? null,
            shelf: shelf?.code ?? "",
            onHand: 0,
          });
        return {
          id: card.id,
          version: card.version,
          code: card.code,
          name: card.name,
          brand: card.brand === "" ? null : card.brand,
          kind: card.kind,
          unit: (
            db
              .prepare("SELECT symbol FROM product_unit WHERE id = ?")
              .get(card.baseUnitId) as { symbol: string }
          ).symbol,
          tracksStock: card.trackStock,
          tracking: card.tracking,
          salePrice: variant.salePrice,
          purchasePrice: variant.purchasePrice,
          costMissing:
            (
              db
                .prepare(
                  `SELECT ${costMissing("p")} AS missing FROM product_product p WHERE p.id = ?`
                )
                .get(card.id) as { missing: number }
            ).missing === 1,
          /** What it sells with: its own rate, its group's or the company's (`vatText`). */
          vat: card.vat.sale,
          barcode: card.barcodes[0]?.code ?? null,
          oem: codeCount(card, "oem"),
          equivalent: codeCount(card, "equivalent"),
          // Its quality class and its own support days (`catalog.qualityClasses`).
          qualityClass: card.qualityClass,
          supportDays: card.supportDays,
          shelf,
          shelfParts: shelf === null ? 0 : partsOnShelf(shelf.id).length,
          critical,
          supplier:
            supplier === null ? null : { id: supplier.id, name: supplier.name },
          stock: {
            onHand,
            reserved,
            onOrder: onOrderOf(variantId),
            available: onHand - reserved,
          },
          belowCritical: critical !== null && onHand < critical,
          locations,
        };
      },
    }),
    "parts.part.movements": operation({
      input: z.object({
        product: id,
        offset: z.number().int().min(0).default(0),
        limit: z.number().int().min(1).max(1000).default(200),
      }),
      run: ({ product: productId, offset, limit }) => {
        const { variantId } = headOf(productId);
        const page = readPage<MovementRaw>(db, {
          select: `m.id AS id, m.date AS date, m.kind AS kind, m.direction AS direction,
            m.quantity AS quantity, COALESCE(w.name, '') AS warehouse,
            COALESCE(loc.code, '') AS shelf, COALESCE(cn.note, m.note) AS note,
            m.source_type AS sourceType, m.source_id AS sourceId,
            m.reverses_id IS NOT NULL AS isReversal,
            EXISTS (SELECT 1 FROM stock_movement r WHERE r.reverses_id = m.id) AS isTakenBack,
            COALESCE(o.id, lo.id) AS workOrderId, COALESCE(o.code, lo.code) AS workOrderCode,
            d.type AS dispatchType, d.number AS dispatchNumber,
            od.id AS orderId, od.number AS orderNumber, a.name AS supplier`,
          from: `stock_movement m
            LEFT JOIN stock_warehouse w ON w.id = m.warehouse_id
            LEFT JOIN stock_location loc ON loc.id = m.location_id
            LEFT JOIN workorder_work_order o ON o.id = m.source_id
            LEFT JOIN workorder_line wl ON wl.id = m.source_id
            LEFT JOIN workorder_work_order lo ON lo.id = wl.work_order_id
            LEFT JOIN commercialdocument_document d ON d.id = m.source_id
            LEFT JOIN commercialdocument_line dl ON dl.id = m.source_line_id
            LEFT JOIN commercialdocument_line ol ON ol.id = dl.source_line_id
            LEFT JOIN commercialdocument_document od ON od.id = ol.document_id
            LEFT JOIN service_stock_correction_note cn ON cn.correction_id = m.source_id
              AND cn.deleted_at IS NULL AND m.reverses_id IS NULL
            LEFT JOIN party_account a ON a.id = m.source_id`,
          where: {
            sql: "m.deleted_at IS NULL AND m.variant_id = ?",
            params: [variantId],
          },
          orderBy: "m.date DESC, m.occurred_at DESC, m.id",
          offset,
          limit,
        });
        const documentOf = (row: MovementRaw): MovementDocument | null => {
          if (row.workOrderId !== null)
            return {
              view: "work-order",
              id: row.workOrderId,
              label: row.workOrderCode as string,
            };
          // A goods receipt opens its order on the receipts' tab ("Mal kabul").
          if (row.orderId !== null)
            return {
              view: "purchase-order",
              id: row.orderId,
              tab: "receipts",
              // A receipt is final, so numbered.
              label: `Mal kabul ${row.dispatchNumber as string}`,
            };
          // A supplier return names its supplier (`parts.supplierReturn`).
          if (row.supplier !== null)
            return {
              view: "customer",
              id: row.sourceId as string,
              label: row.supplier,
            };
          return null;
        };
        return {
          total: page.total,
          rows: page.rows.map((row) => ({
            id: row.id,
            date: row.date,
            kind: row.kind,
            direction: row.direction,
            quantity: row.quantity,
            warehouse: row.warehouse,
            shelf: row.shelf === "" ? null : row.shelf,
            note: row.note === "" ? null : row.note,
            isReversal: row.isReversal === 1,
            /** A stock correction that still stands: its note is written, and it is taken back. */
            isCorrection:
              row.sourceType === CORRECTION_SOURCE &&
              row.isReversal === 0 &&
              row.isTakenBack === 0,
            document: documentOf(row),
          })),
        };
      },
    }),
    // Stok ayarları: the shelf (made when new), the critical level and the supplier of the part
    // in the main warehouse (domain-stock's item policy).
    "parts.part.settings": operation({
      input: z.object({
        product: id,
        shelf: z.string().trim().max(40).nullable(),
        critical: z.number().int().min(0).nullable(),
        supplier: id.nullable(),
      }),
      write: true,
      run: ({ product: productId, shelf, critical, supplier }) => {
        const { variantId } = stocked(productId);
        if (
          supplier !== null &&
          world.services.party.accounts.get(supplier) === null
        )
          notFound(world, "supplier", "accountNotFound");
        savePolicy(variantId, {
          minQty: critical,
          supplierId: supplier,
          defaultLocationId:
            shelf === null || shelf === "" ? null : shelfNamed(shelf),
        });
        return { product: productId };
      },
    }),
    // Stok girişi: stock that came outside an order (bought at the counter)
    // onto the part's shelf at its purchase price; a new shelf becomes its shelf.
    "parts.stock.enter": operation({
      input: z.object({
        product: id,
        quantity: qty,
        shelf: z.string().trim().max(40).optional(),
        note: z.string().trim().max(200).optional(),
      }),
      write: true,
      run: ({ product: productId, quantity, shelf, note }) => {
        const { card, variantId } = stocked(productId);
        if (card.tracking !== "none")
          throw serviceError("WRONG_STATUS", world.texts.partTracked, {
            details: { reason: "partTracked" },
          });
        const warehouseId = mainWarehouse();
        const policy = policyOf(variantId);
        const locationId =
          shelf === undefined || shelf === ""
            ? (policy?.defaultLocationId ?? null)
            : shelfNamed(shelf);
        if (locationId !== null && (policy?.defaultLocationId ?? null) === null)
          savePolicy(variantId, { defaultLocationId: locationId });
        const [movement] = stock.post(null, [
          {
            variantId: variantId as never,
            warehouseId: warehouseId as never,
            locationId: locationId as never,
            direction: 1,
            quantity: quantity as never,
            kind: "opening",
            // Without a purchase price the stock comes in at the average, which stays.
            unitCost: costOf(
              (card.variants[0] as { purchasePrice: number | null })
                .purchasePrice
            ) as never,
            isManual: true,
            ...(note === undefined || note === "" ? {} : { note }),
          },
        ]);
        // A line waiting for this part reserves it now (S07).
        world.services.workOrders.retryReservations({
          itemId: variantId,
          warehouseId,
        });
        return { movement };
      },
    }),
    // Parça etiketi and Raf etiketi: the barcode package's documents, filled here.
    "parts.label.render": operation({
      input: z.discriminatedUnion("label", [
        z.object({
          label: z.literal("part"),
          product: id,
          count: z.number().int().min(1).max(500).default(1),
        }),
        z.object({
          label: z.literal("shelf"),
          product: id,
        }),
      ]),
      run: (input) => {
        const { card, variantId } = headOf(input.product);
        const shelf = shelfOf(variantId);
        const fontCss = labelFonts(world.stylesheet);
        // The approved designs (ux/oto-servis.md 1.10): the part label 50×30, the shelf 100×50.
        if (input.label === "part")
          return labelled("Parça etiketi", () =>
            partLabelDocument(
              {
                name: card.name,
                brand: card.brand,
                oemNo:
                  card.codes.find((each) => each.kind === "oem")?.code ?? null,
                stockCode: card.code,
                shelf: shelf?.code ?? null,
              },
              { count: input.count, fontCss }
            )
          );
        if (shelf === null)
          throw serviceError("WRONG_STATUS", world.texts.shelfMissing, {
            details: { reason: "shelfMissing" },
          });
        const onShelf = partsOnShelf(shelf.id);
        const groups = db
          .prepare(
            `SELECT g.name AS name, COUNT(*) AS n FROM product_product p
               JOIN product_group g ON g.id = p.group_id
              WHERE p.id IN (${onShelf.map(() => "?").join(", ")})
              GROUP BY g.name ORDER BY n DESC, g.name LIMIT 1`
          )
          .all(...onShelf) as { name: string }[];
        return labelled("Raf etiketi", () =>
          shelfLabelDocument(
            [
              {
                shelf: shelf.code,
                description: shelfWords(shelf.code),
                group: groups[0]?.name ?? null,
                partCount: onShelf.length,
                code: shelf.code,
              },
            ],
            { fontCss }
          )
        );
      },
    }),
  };
};

export { partPageOperations };
