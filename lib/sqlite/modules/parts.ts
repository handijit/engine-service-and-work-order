import { createStore } from "@handijitcom/data/sqlite";
import type { DataTable } from "@handijitcom/data";
import {
  COMMERCIAL_DOCUMENT_TEXTS,
  commercialDocumentPrintData,
  commercialDocumentTemplates,
} from "@handijitcom/domain-commercial-document";
import type { CommercialDocument } from "@handijitcom/domain-commercial-document";
import type { ProductDetail } from "@handijitcom/domain-product";
import { ONE_UNIT } from "@handijitcom/domain-stock";
import type { LineStock } from "@handijitcom/domain-work-order";
import type {
  RecordServiceRow,
  RecordServiceSave,
} from "@handijitcom/engine-kit";
import {
  PART_WAIT,
  PURCHASE_ORDER,
  serviceError,
} from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import {
  DOCUMENT_TYPE,
  documentRecordOps,
  documentRow,
  ensureSeries,
  PURCHASE_DISPATCH_TYPE,
  PURCHASE_ORDER_TYPE,
  requiredDocument,
  STANDS_SQL,
} from "../documents";
import { costOf } from "../cost";
import { createSupplierDebts, nameSupplierRows } from "../supplier-debt";
import { supplierOperations } from "./suppliers";
import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import { allOf, inClause, readPage } from "@handijitcom/engine-kit/sqlite";
import { SERVICE_TABLE } from "../schema";
import { fieldOf } from "../values";
import { notFound } from "../world";
import { partPageOperations } from "./part-page";
import { stockCorrectionOperations } from "./stock-correction";
import type { ServiceWorld } from "../world";
import { cardUnitCode } from "../unit-code";

const id = z.string().min(1);
const version = z.number().int().min(1);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const qty = z.number().int().positive();

/** A product variant's and a warehouse's polymorphic types (a document line's item and store). */
const VARIANT_TYPE = "product.variant";
const WAREHOUSE_TYPE = "stock.warehouse";
/** A work order line's polymorphic type: a purchase order line's origin. */
const LINE_TYPE = "workorder.line";
/** A supplier return's stock movement names the supplier as its source. */
const SUPPLIER_TYPE = "party.account";

/** The states of a wait that still wait (the others ended). */
const WAITING = ["to_order", "ordered", "in_transit"] as const;

type WaitRaw = {
  id: string;
  version: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  work_order_line_id: string;
  supplier_account_id: string | null;
  purchase_document_id: string | null;
  purchase_line_id: string | null;
  status: string;
  wait_reason: string;
  expected_on: string | null;
  arrived_at: string | null;
  resume_state: string;
};

/** A part line waiting for its stock, as "Sipariş edilecek" lists it. */
type ToOrderLine = {
  readonly line: string;
  readonly version: number;
  readonly workOrder: string;
  readonly workOrderCode: string;
  readonly description: string;
  readonly product: string;
  readonly variant: string;
  readonly warehouse: string;
  /** `Qty4` still to come. */
  readonly quantity: number;
  readonly supplier: string | null;
  readonly wait: { readonly id: string; readonly status: string } | null;
};

/**
 * The parts module (`parts`, section 5.2) over domain-stock, domain-commercial-document and
 * domain-work-order: the lines waiting for their parts ("Sipariş edilecek", `service_part_wait`),
 * a purchase order drafted per supplier and issued, the goods receipt (a purchase dispatch whose
 * stock comes in, the waiting lines reserving in their order, a work order waiting for its parts
 * resumed when its last part came), a serial assigned to a line, a serial returned to its
 * supplier and the work orders that used stock that was short (R37). The main warehouse "ANA" and
 * the series `SAS` (purchase order) and `MKB` (goods receipt) are presets made at the first start
 * (engine document section 1.1); Settings changes them.
 */
const partsOperations = (world: ServiceWorld): ModuleOps => {
  const { stock, workOrders, documents, product } = world.services;
  const db = world.engine.context.db;
  const suppliers = createSupplierDebts(world);
  nameSupplierRows(world);
  const waits = createStore<WaitRaw>(
    world.engine.context.data,
    SERVICE_TABLE.service_part_wait
  );

  const mainWarehouse = (): string =>
    // The goods kept for customers have their own warehouse (`safekeeping`), never the main.
    (
      stock.warehouses.list().find((row) => row.code !== "EMANET") ??
      (stock.warehouses.get(
        stock.warehouses.save({ id: null, code: "ANA", name: "Ana depo" })
      ) as NonNullable<ReturnType<typeof stock.warehouses.get>>)
    ).id;
  if (world.isModuleOn("parts")) {
    world.registry.tiles.push({
      id: "parts.waiting",
      module: "parts",
      place: "figure",
      order: 40,
      title: world.term("part.waiters"),
      description: "Sipariş edilecek ya da yolda olanlar",
      restricted: "service.parts.read",
      kind: "value",
      source: `SELECT COUNT(*) AS count FROM service_part_wait
                WHERE deleted_at IS NULL AND status IN ('to_order', 'ordered', 'in_transit')`,
      columns: [{ key: "count", label: "Kalem", kind: "integer" }],
      link: "parts-waiting",
    });
    mainWarehouse();
    ensureSeries(world, {
      prefix: "SAS",
      name: "Tedarikçi siparişi",
      type: PURCHASE_ORDER_TYPE,
    });
    ensureSeries(world, {
      prefix: "MKB",
      name: "Mal kabul",
      type: PURCHASE_DISPATCH_TYPE,
    });
    world.registry.stock.defaultWarehouse = mainWarehouse;
  }

  /** A variant's card (the engine's cards have one variant each). */
  const cardOfVariant = (variantId: string): ProductDetail => {
    const row = db
      .prepare("SELECT product_id AS id FROM product_variant WHERE id = ?")
      .get(variantId) as { id: string };
    return product.products.get(row.id) as ProductDetail;
  };
  /** The card an order's line names; one deleted since is named by it all the same. */
  const orderedCard = (variantId: string) =>
    db
      .prepare(
        `SELECT p.id AS id, p.tracking AS tracking FROM product_variant v
           JOIN product_product p ON p.id = v.product_id WHERE v.id = ?`
      )
      .get(variantId) as { id: string; tracking: ProductDetail["tracking"] };
  const requiredLine = (lineId: string) =>
    workOrders.getLine({ id: lineId }) ??
    notFound(world, "line", "lineNotFound");
  /** A stocked part line: its card's variant and its warehouse, "Stoktan düş" on. */
  const stockedLine = (lineId: string) => {
    const line = requiredLine(lineId);
    if (
      line.kind !== "part" ||
      line.itemType !== VARIANT_TYPE ||
      line.itemId === null ||
      line.warehouseId === null ||
      !line.deductStock
    )
      throw serviceError("WRONG_STATUS", world.texts.lineNotStocked, {
        fields: [{ field: "line", message: world.texts.lineNotStocked }],
        details: { reason: "lineNotStocked" },
      });
    return {
      ...line,
      itemId: line.itemId,
      warehouseId: line.warehouseId,
    };
  };
  const waitOf = (lineId: string): WaitRaw | undefined =>
    waits.list({ where: "work_order_line_id = ?", params: [lineId] })[0];
  const changed = (wait: WaitRaw): WaitRaw => {
    world.emit({ type: "parts.wait.changed", id: wait.id });
    return wait;
  };

  // --- The wait record (`parts.wait`) --------------------------------------------------------
  const waitRow = (wait: WaitRaw): RecordServiceRow => {
    const line = workOrders.getLine({ id: wait.work_order_line_id });
    return {
      id: wait.id,
      version: wait.version,
      created_at: wait.created_at,
      updated_at: wait.updated_at,
      deleted_at: wait.deleted_at,
      line: wait.work_order_line_id,
      work_order: line?.workOrderId ?? null,
      description: line?.description ?? null,
      supplier: wait.supplier_account_id,
      status: wait.status,
      wait_reason: wait.wait_reason === "" ? null : wait.wait_reason,
      expected_on: wait.expected_on,
      purchase_order: wait.purchase_document_id,
      arrived_at: wait.arrived_at,
    };
  };
  type WaitPatch = {
    supplier: string | null;
    status?: string | undefined;
    reason?: string | null | undefined;
    expectedOn?: string | null | undefined;
  };
  /** A line's wait opened (to order) or changed; event `parts.wait.changed`. */
  const updateWait = (
    lineId: string,
    stored: number | undefined,
    patch: WaitPatch
  ): WaitRaw => {
    const line = stockedLine(lineId);
    const columns = {
      supplier_account_id: patch.supplier,
      ...(patch.status === undefined ? {} : { status: patch.status }),
      ...(patch.reason === undefined
        ? {}
        : { wait_reason: patch.reason ?? "" }),
      ...(patch.expectedOn === undefined
        ? {}
        : { expected_on: patch.expectedOn }),
      ...(patch.status === "arrived"
        ? { arrived_at: world.engine.context.now() }
        : {}),
    };
    const wait = waitOf(line.id);
    if (wait === undefined)
      return changed(
        waits.insert({
          work_order_line_id: line.id,
          status: "to_order",
          ...columns,
        })
      );
    return changed(waits.update(wait.id, stored as number, columns));
  };
  const waitOps = world.bridge(PART_WAIT as never, {
    list: ({ filters, offset, limit }) => {
      const page = readPage<WaitRaw>(db, {
        select: "p.*",
        from: "service_part_wait p",
        where: allOf([
          { sql: "p.deleted_at IS NULL", params: [] },
          inClause("p.status", filters.status),
          inClause("p.supplier_account_id", filters.supplier),
        ]),
        orderBy: "p.expected_on IS NULL, p.expected_on, p.created_at, p.id",
        offset,
        limit,
      });
      return { rows: page.rows.map(waitRow), total: page.total };
    },
    get: (waitId) => {
      const wait = waits.get(waitId);
      return wait === undefined ? null : waitRow(wait);
    },
    save: (
      { values, version: stored }: RecordServiceSave,
      previous: RecordServiceRow | null
    ) => {
      if (previous === null)
        throw serviceError("INVALID", world.texts.waitFromLine, {
          details: { reason: "waitFromLine" },
        });
      const value = fieldOf(values, previous);
      return updateWait(previous.line as string, stored as number, {
        supplier: value("supplier") as string | null,
        status: value("status") as string,
        reason: value("wait_reason") as string | null,
        expectedOn: value("expected_on") as string | null,
      }).id;
    },
    remove: ({ id: waitId, version: stored }) => {
      waits.remove(waitId, stored);
    },
    restore: ({ id: waitId, version: stored }) =>
      waitRow(waits.restore(waitId, stored)),
  });

  // --- Purchase orders (`parts.purchase-order`) ----------------------------------------------
  const orderRow = documentRow((document) => ({
    delivery_date: document.deliveryDate,
  }));
  const orderOps = documentRecordOps(world, {
    definition: PURCHASE_ORDER as never,
    type: PURCHASE_ORDER_TYPE,
    row: orderRow,
    header: (value) => ({
      date: value("date"),
      deliveryDate: value("delivery_date"),
      note: value("note"),
    }),
  });
  const requiredOrder = (orderId: string): CommercialDocument =>
    requiredDocument(world, orderId, PURCHASE_ORDER_TYPE, {
      message: world.texts.notPurchaseOrder,
      reason: "notPurchaseOrder",
      missing: ["order", "orderNotFound"],
    });

  /** GİB's unit code as a printed page writes it (`C62` → "adet"); another code as it is. */
  const unitName = (unitCode: string): string =>
    COMMERCIAL_DOCUMENT_TEXTS.print.units[unitCode] ?? unitCode;
  /** The purchase order's data for its printout and its Excel file (without the company). */
  const orderLines = (order: CommercialDocument) =>
    order.lines.map((line) => [
      line.position,
      line.itemCode as string,
      line.description,
      line.quantity / 10_000,
      // The unit as the printed order writes it ("adet"), a code of its own as it is.
      unitName(line.unitCode as string),
      line.unitPrice / 10_000,
      line.vatRate / 100,
      line.baseAmount / 100,
    ]);
  if (world.isModuleOn("parts"))
    world.registry.outputs.set("purchase-order", {
      code: "purchase-order",
      module: "parts",
      layouts: {
        A4: {
          ...commercialDocumentTemplates().offer,
          name: "Tedarikçi siparişi",
        },
      },
      data: (orderId, company) =>
        commercialDocumentPrintData(requiredOrder(orderId), { company }),
      excel: (orderId) => {
        const order = requiredOrder(orderId);
        const table: DataTable = {
          name: "Sipariş",
          columns: [
            { header: "Sıra", kind: "integer" },
            { header: "Kod" },
            { header: "Açıklama", width: 40 },
            { header: "Miktar", kind: "number" },
            { header: "Birim" },
            { header: "Birim fiyat", kind: "number" },
            { header: "KDV %", kind: "number" },
            { header: "Tutar", kind: "money" },
          ],
          rows: orderLines(order),
        };
        return {
          tables: [table],
        };
      },
    });

  /** Whether a wait still to order is on a live draft of a purchase order. */
  const isDrafted = (wait: WaitRaw): boolean => {
    if (wait.purchase_document_id === null) return false;
    const order = documents.get(wait.purchase_document_id as never);
    return order !== null && order.status === "draft";
  };

  /** What a warehouse holds of a part that no job has reserved; never below zero. */
  const freeOf = (variant: string, warehouse: string): number =>
    (
      db
        .prepare(
          `SELECT MAX(0, COALESCE(SUM(quantity - reserved), 0)) AS free FROM stock_summary
           WHERE variant_id = ? AND warehouse_id = ?`
        )
        .get(variant, warehouse) as { free: number }
    ).free;

  /**
   * The lines that wait for stock: counted part lines of orders not locked that hold none (of
   * one work order, or of all).
   */
  const toOrderLines = (
    orderId: string | null = null,
    { drafted = false }: { readonly drafted?: boolean } = {}
  ): ToOrderLine[] => {
    const rows = db
      .prepare(
        `SELECT l.id AS id, w.code AS code FROM workorder_line l
         JOIN workorder_work_order w ON w.id = l.work_order_id
         WHERE l.deleted_at IS NULL AND w.deleted_at IS NULL AND l.kind = 'part'
           AND l.item_type = ? AND l.item_id IS NOT NULL AND l.warehouse_id IS NOT NULL
           AND l.deduct_stock = 1
           AND w.status NOT IN ('completed', 'delivered', 'closed', 'cancelled')
           AND (? IS NULL OR w.id = ?)
         ORDER BY l.created_at, l.id`
      )
      .all(VARIANT_TYPE, orderId, orderId) as { id: string; code: string }[];
    // What is free on the shelf goes to the lines in their order: only the rest is ordered.
    const free = new Map<string, number>();
    return rows.flatMap(({ id: lineId, code }) => {
      // Every line the query reads is a stocked part line: it has its stock.
      const lineStock = workOrders.lineStock({ id: lineId }) as LineStock;
      if (!lineStock.toOrder) return [];
      const line = stockedLine(lineId);
      const needed = line.quantity - lineStock.issued;
      const place = `${line.itemId} ${line.warehouseId}`;
      const onShelf = free.get(place) ?? freeOf(line.itemId, line.warehouseId);
      const taken = Math.min(needed, onShelf);
      free.set(place, onShelf - taken);
      const wait = waitOf(lineId);
      // A wait that went on, or one already on a purchase order's draft, is not
      // offered again.
      if (
        wait !== undefined &&
        (wait.status !== "to_order" || (!drafted && isDrafted(wait)))
      )
        return [];
      const policy = stock.policies.get(
        line.itemId as never,
        line.warehouseId as never
      );
      return [
        {
          line: line.id,
          version: line.version,
          workOrder: line.workOrderId,
          workOrderCode: code,
          description: line.description,
          product: cardOfVariant(line.itemId).id,
          variant: line.itemId,
          warehouse: line.warehouseId,
          // A line the shelf covers by now is still ordered whole, as it was asked for.
          quantity: needed - taken || needed,
          supplier: wait?.supplier_account_id ?? policy?.supplierId ?? null,
          wait:
            wait === undefined ? null : { id: wait.id, status: wait.status },
        },
      ];
    });
  };

  /**
   * A work order's waits follow its lines (section 5.2 `workorder.line.add`: a part without its
   * stock is "Sipariş edilecek"): a line waiting for stock without a wait opens one to order; a
   * wait still to order whose line holds its stock now arrived, one whose line no longer waits
   * (removed, its order locked) is cancelled. The list, the dashboard's
   * figure and "Sipariş edilecek" count the same lines.
   */
  const syncWaits = (orderId: string): void => {
    const waiting = new Set(
      toOrderLines(orderId, { drafted: true }).map((line) => line.line)
    );
    for (const lineId of waiting)
      if (waitOf(lineId) === undefined)
        changed(
          waits.insert({ work_order_line_id: lineId, status: "to_order" })
        );
    const open = db
      .prepare(
        `SELECT p.id AS id FROM service_part_wait p
         JOIN workorder_line l ON l.id = p.work_order_line_id
         WHERE p.deleted_at IS NULL AND p.status = 'to_order' AND l.work_order_id = ?`
      )
      .all(orderId) as { id: string }[];
    for (const { id: waitId } of open) {
      const wait = waits.get(waitId) as WaitRaw;
      if (waiting.has(wait.work_order_line_id)) continue;
      // Its line holds its stock now: arrived; else (removed, issued short) no wait.
      const stock = workOrders.lineStock({ id: wait.work_order_line_id });
      const held = stock?.toOrder === false && stock.reserved > 0;
      changed(
        waits.update(
          wait.id,
          wait.version,
          held
            ? { status: "arrived", arrived_at: world.engine.context.now() }
            : { status: "cancelled" }
        )
      );
    }
  };
  if (world.isModuleOn("parts")) world.registry.parts.sync = syncWaits;

  /** The waits whose lines hold their stock now: arrived. */
  const arriveReserved = (): string[] =>
    (
      db
        .prepare(
          `SELECT id FROM service_part_wait WHERE deleted_at IS NULL
           AND status IN (${WAITING.map(() => "?").join(", ")})`
        )
        .all(...WAITING) as { id: string }[]
    )
      .map(({ id: waitId }) => waits.get(waitId) as WaitRaw)
      .filter(
        (wait) =>
          workOrders.lineStock({ id: wait.work_order_line_id })?.toOrder ===
          false
      )
      .map(
        (wait) =>
          changed(
            waits.update(wait.id, wait.version, {
              status: "arrived",
              arrived_at: world.engine.context.now(),
            })
          ).id
      );

  const DRAFT_INPUT = z.object({
    items: z
      .array(
        z.object({
          supplier: id,
          line: id.optional(),
          product: id.optional(),
          quantity: qty.optional(),
          warehouse: id.optional(),
          unitPrice: z.number().int().min(0).optional(),
        })
      )
      .min(1),
    deliveryDate: day.optional(),
  });
  const ISSUE_INPUT = z.object({ id, version });
  const RECEIVE_INPUT = z.object({
    order: id,
    lines: z
      .array(
        z.object({
          line: id,
          quantity: qty,
          /** What one costs without VAT (`Price4`), when the paper says other than the order. */
          unitPrice: z.number().int().min(0).optional(),
          serials: z.array(z.string().trim().min(1)).optional(),
          lot: z.string().trim().min(1).optional(),
          expiresOn: day.optional(),
        })
      )
      .min(1),
    supplierDocument: z.string().optional(),
  });
  const draftOrders = ({
    items,
    deliveryDate,
  }: z.output<typeof DRAFT_INPUT>): string[] => {
    // As the list offers them: less what the shelf already has.
    const offered = new Map(
      toOrderLines().map((line) => [line.line, line.quantity])
    );
    const planned = items.map((item, index) => {
      const field = `items.${String(index)}`;
      if ((item.line === undefined) === (item.product === undefined))
        throw serviceError("INVALID", world.texts.orderItem, {
          fields: [{ field, message: world.texts.orderItem }],
          details: { reason: "orderItem" },
        });
      const line = item.line === undefined ? null : stockedLine(item.line);
      const card =
        line === null
          ? (product.products.get(item.product as string) ??
            notFound(world, `${field}.product`, "productNotFound"))
          : cardOfVariant(line.itemId);
      const variant = card.variants[0] as (typeof card.variants)[number];
      const quantity =
        item.quantity ??
        (line === null
          ? undefined
          : (offered.get(line.id) ??
            line.quantity -
              (workOrders.lineStock({ id: line.id }) as LineStock).issued));
      if (quantity === undefined || quantity <= 0)
        throw serviceError("INVALID", world.texts.orderQuantity, {
          fields: [
            {
              field: `${field}.quantity`,
              message: world.texts.orderQuantity,
            },
          ],
          details: { reason: "required" },
        });
      return {
        supplier: item.supplier,
        line,
        input: {
          item: { type: VARIANT_TYPE, id: variant.id },
          itemCode: card.code,
          description: line?.description ?? card.name,
          quantity,
          unitCode: line?.unitCode ?? cardUnitCode(world, card.baseUnitId),
          unitPrice: item.unitPrice ?? variant.purchasePrice ?? 0,
          vatRate: card.vat.purchase.rate as never,
          tracksStock: true,
          warehouse: {
            type: WAREHOUSE_TYPE,
            id: line?.warehouseId ?? item.warehouse ?? mainWarehouse(),
          },
          origin: line === null ? null : { type: LINE_TYPE, id: line.id },
        },
      };
    });
    const suppliers = [...new Set(planned.map((item) => item.supplier))];
    return suppliers.map((supplier) => {
      const mine = planned.filter((item) => item.supplier === supplier);
      const order = documents.createDraft({
        type: PURCHASE_ORDER_TYPE,
        date: world.today(),
        accountId: supplier,
        ...(deliveryDate === undefined ? {} : { deliveryDate }),
        lines: mine.map((item) => item.input) as never,
      });
      mine.forEach((item, index) => {
        if (item.line === null) return;
        const wait = updateWait(item.line.id, waitOf(item.line.id)?.version, {
          // Still to order until the order is issued: only its draft is made.
          supplier,
          ...(deliveryDate === undefined ? {} : { expectedOn: deliveryDate }),
        });
        waits.update(wait.id, wait.version, {
          purchase_document_id: order.id,
          purchase_line_id: (order.lines[index] as { id: string }).id,
        });
      });
      return order.id;
    });
  };
  const issueOrder = ({
    id: orderId,
    version: seen,
  }: z.output<typeof ISSUE_INPUT>) => {
    requiredOrder(orderId);
    const order = documents.finalize(orderId, seen);
    // Its lines' waits are ordered now, no longer only drafted.
    for (const wait of waits.list({
      where: "purchase_document_id = ? AND status = 'to_order'",
      params: [order.id],
    }))
      changed(waits.update(wait.id, wait.version, { status: "ordered" }));
    return { id: order.id, number: order.number };
  };
  /** What came of an order: its goods receipt, the stock, what is owed for it and the lines that waited. */
  const receive = ({
    order: orderId,
    lines,
    supplierDocument,
  }: z.output<typeof RECEIVE_INPUT>) => {
    const order = requiredOrder(orderId);
    if (order.status !== "final")
      throw serviceError("WRONG_STATUS", world.texts.orderNotFinal, {
        details: { reason: "orderNotFinal" },
      });
    const received = lines.map((given, index) => {
      const field = `lines.${String(index)}`;
      const source = order.lines.find((line) => line.id === given.line);
      if (source === undefined || source.item === null)
        throw serviceError("INVALID", world.texts.receiveLine, {
          fields: [
            { field: `${field}.line`, message: world.texts.receiveLine },
          ],
          details: { reason: "receiveLine" },
        });
      const card = cardOfVariant(source.item.id);
      const serials = given.serials ?? [];
      if (
        card.tracking === "serial" &&
        serials.length * ONE_UNIT !== given.quantity
      )
        throw serviceError("INVALID", world.texts.serialCount, {
          fields: [
            { field: `${field}.serials`, message: world.texts.serialCount },
          ],
          details: { reason: "serialCount" },
        });
      if (card.tracking === "lot" && given.lot === undefined)
        throw serviceError("INVALID", world.texts.lotRequired, {
          fields: [{ field: `${field}.lot`, message: world.texts.lotRequired }],
          details: { reason: "lotRequired" },
        });
      return { given, source, card };
    });
    const draft = documents.createDraft({
      type: PURCHASE_DISPATCH_TYPE,
      date: world.today(),
      accountId: order.accountId,
      ...(supplierDocument === undefined
        ? {}
        : { externalRef: supplierDocument }),
      lines: received.map(({ given, source }) => ({
        item: source.item,
        itemCode: source.itemCode,
        description: source.description,
        quantity: given.quantity,
        unitCode: source.unitCode,
        unitPrice: given.unitPrice ?? source.unitPrice,
        vatRate: source.vatRate,
        tracksStock: true,
        warehouse: source.warehouse,
        sourceLineId: source.id,
        ...(given.serials === undefined
          ? {}
          : { serialNumbers: given.serials }),
        ...(given.lot === undefined ? {} : { lotCode: given.lot }),
      })) as never,
    });
    const dispatch = documents.finalize(draft.id, draft.version);
    // The package moves no stock (its `stock: "in"` is the engine's to post): a receipt
    // movement per line, per serial for a serial-tracked part, at the order's unit price.
    const movements = received.flatMap(
      ({ given, source, card }, index): Record<string, unknown>[] => {
        const line = dispatch.lines[index] as (typeof dispatch.lines)[number];
        const variantId = (source.item as { id: string }).id;
        const warehouseId = (source.warehouse as { id: string }).id;
        // An order line of a part without a purchase price says 0: no cost is known.
        const unitCost = costOf(line.unitPrice);
        const base = {
          variantId,
          warehouseId,
          // The goods go onto the part's shelf (its stock settings, 8.1).
          locationId: stock.policies.defaultLocation(
            variantId as never,
            warehouseId as never
          ),
          direction: 1 as const,
          kind: "receipt",
          unitCost,
          sourceLineId: line.id,
          date: dispatch.date,
        };
        if (card.tracking === "serial")
          return (given.serials as string[]).map((serialNo) => ({
            ...base,
            quantity: ONE_UNIT,
            serialId: stock.serials.register({
              variantId: variantId as never,
              serialNo,
              ...(unitCost === null ? {} : { unitCost: unitCost as never }),
            }),
          }));
        return [
          {
            ...base,
            quantity: given.quantity,
            ...(given.lot === undefined
              ? {}
              : {
                  lotId: stock.lots.getOrCreate({
                    productId: card.id as never,
                    lotNo: given.lot,
                    ...(unitCost === null
                      ? {}
                      : { unitCost: unitCost as never }),
                    expiresOn: given.expiresOn ?? null,
                  }),
                }),
          },
        ];
      }
    );
    stock.post(
      { type: DOCUMENT_TYPE, id: dispatch.id } as never,
      movements as never
    );
    suppliers.goods({
      id: dispatch.id,
      account: order.accountId as string,
      date: dispatch.date,
      number: dispatch.number as string,
      amount: dispatch.totals.payable,
      paper: supplierDocument ?? "",
    });
    // The lines waiting for these goods reserve in the order they were added (S07).
    const reserved = [
      ...new Set(
        received.map(
          ({ source }) =>
            `${(source.item as { id: string }).id}|${(source.warehouse as { id: string }).id}`
        )
      ),
    ].reduce((count, key) => {
      const [itemId, warehouseId] = key.split("|") as [string, string];
      return count + workOrders.retryReservations({ itemId, warehouseId });
    }, 0);
    return {
      receipt: { id: dispatch.id, number: dispatch.number },
      reserved,
      arrived: arriveReserved(),
      // ux/oto-servis.md 1.7: the order stays in "Parça bekliyor" until the user says "Parça
      // geldi, devam".
      resumed: [],
    };
  };

  const handwritten = operationTable(world, "parts", {
    ...partPageOperations(world, mainWarehouse),
    ...stockCorrectionOperations(world, mainWarehouse),
    "parts.toOrder.list": operation({
      input: z.object({}).optional(),
      run: () => {
        const groups = new Map<string | null, ToOrderLine[]>();
        for (const line of toOrderLines())
          groups.set(line.supplier, [
            ...(groups.get(line.supplier) ?? []),
            line,
          ]);
        return [...groups.entries()].map(([supplier, lines]) => ({
          supplier,
          name:
            supplier === null
              ? null
              : (
                  world.services.party.accounts.get(supplier) as {
                    name: string;
                  }
                ).name,
          lines,
        }));
      },
    }),
    "parts.purchaseOrder.draft": operation({
      input: DRAFT_INPUT,
      undo: "Sipariş taslağı hazırlandı",
      run: draftOrders,
    }),
    "parts.purchaseOrder.lines": operation({
      input: z.object({ id }),
      run: ({ id: orderId }) => {
        const order = requiredOrder(orderId);
        // What came of each line: its receipts' quantities (live purchase dispatches).
        const received = db.prepare(
          `SELECT COALESCE(SUM(l.quantity), 0) AS quantity FROM commercialdocument_line l
           JOIN commercialdocument_document d ON d.id = l.document_id
           WHERE l.source_line_id = ? AND l.deleted_at IS NULL AND ${STANDS_SQL}`
        );
        return {
          id: order.id,
          version: order.version,
          number: order.number,
          status: order.status,
          // Its goods receipts (Mal kabul), each with what it brought in.
          receipts: db
            .prepare(
              `SELECT d.id AS id, d.number AS number, d.date AS date,
                 d.external_ref AS supplierDocument, SUM(l.quantity) AS quantity
               FROM commercialdocument_document d
               JOIN commercialdocument_line l ON l.document_id = d.id
               JOIN commercialdocument_line ol ON ol.id = l.source_line_id
               WHERE ol.document_id = ? AND ol.deleted_at IS NULL AND l.deleted_at IS NULL
                 AND ${STANDS_SQL}
               GROUP BY d.id, d.number, d.date, d.external_ref
               ORDER BY d.date, d.number`
            )
            .all(order.id),
          lines: order.lines.map((line) => {
            // Every line of an order the engine drafts names its part's variant.
            const card = orderedCard((line.item as { id: string }).id);
            return {
              id: line.id,
              position: line.position,
              code: line.itemCode,
              description: line.description,
              product: card.id,
              quantity: line.quantity,
              unitPrice: line.unitPrice,
              vatRate: line.vatRate,
              received: (received.get(line.id) as { quantity: number })
                .quantity,
              tracking: card.tracking,
            };
          }),
        };
      },
    }),
    "parts.purchaseOrder.issue": operation({
      input: ISSUE_INPUT,
      write: true,
      run: issueOrder,
    }),
    "parts.receive": operation({
      input: RECEIVE_INPUT,
      write: true,
      run: receive,
    }),
    "parts.receiveUnordered": operation({
      input: z.object({
        supplier: id,
        lines: z
          .array(
            z.object({
              product: id,
              quantity: qty,
              /** What one costs without VAT (`Price4`); left out, its card's purchase price. */
              unitPrice: z.number().int().min(0).optional(),
              serials: z.array(z.string().trim().min(1)).optional(),
              lot: z.string().trim().min(1).optional(),
            })
          )
          .min(1),
        supplierDocument: z.string().optional(),
      }),
      write: true,
      // Its order is written, given and received at once: the goods are kept as any others are.
      run: ({ supplier, lines, supplierDocument }) => {
        const [draft] = draftOrders({
          items: lines.map(({ product: card, quantity, unitPrice }) => ({
            supplier,
            product: card,
            quantity,
            ...(unitPrice === undefined ? {} : { unitPrice }),
          })),
        }) as [string];
        issueOrder({ id: draft, version: requiredOrder(draft).version });
        const order = requiredOrder(draft);
        return receive({
          order: order.id,
          lines: lines.map(({ quantity, serials, lot }, index) => ({
            line: (order.lines[index] as { id: string }).id,
            quantity,
            ...(serials === undefined ? {} : { serials }),
            ...(lot === undefined ? {} : { lot }),
          })),
          ...(supplierDocument === undefined ? {} : { supplierDocument }),
        });
      },
    }),
    "parts.serial.assign": operation({
      input: z.object({
        line: id,
        version,
        serialNo: z.string().trim().min(1).nullable(),
      }),
      undo: "Seri no atandı",
      run: ({ line: lineId, version: seen, serialNo }) => {
        const line = stockedLine(lineId);
        const serial =
          serialNo === null
            ? null
            : (stock.serials.findInStock(
                line.itemId as never,
                line.warehouseId as never,
                serialNo
              ) ??
              (() => {
                throw serviceError("NOT_FOUND", world.texts.serialNotInStock, {
                  fields: [
                    {
                      field: "serialNo",
                      message: world.texts.serialNotInStock,
                    },
                  ],
                  details: { reason: "serialNotInStock" },
                });
              })());
        const assigned = workOrders.assignLineSerial({
          id: line.id,
          version: seen,
          serialId: serial?.id ?? null,
        });
        return workOrders.updateLine({
          id: line.id,
          version: assigned.version,
          serialNo,
        }).version;
      },
    }),
    "parts.supplierReturn": operation({
      input: z.object({
        product: id,
        serialNo: z.string().trim().min(1),
        supplier: id,
        reason: z.string(),
        workOrder: id.optional(),
      }),
      write: true,
      run: ({ product: productId, serialNo, supplier, reason, workOrder }) => {
        if (reason.trim() === "")
          throw serviceError("INVALID", world.texts.returnReason, {
            fields: [{ field: "reason", message: world.texts.returnReason }],
            details: { reason: "required" },
          });
        const card =
          product.products.get(productId) ??
          notFound(world, "product", "productNotFound");
        const variant = card.variants[0] as { id: string };
        const serial = stock.serials.find(variant.id as never, serialNo);
        if (
          serial === null ||
          serial.status !== "in_stock" ||
          serial.warehouseId === null
        )
          throw serviceError("WRONG_STATUS", world.texts.serialNotInStock, {
            fields: [
              { field: "serialNo", message: world.texts.serialNotInStock },
            ],
            details: { reason: "serialNotInStock" },
          });
        const order =
          workOrder === undefined
            ? null
            : (workOrders.getWorkOrder({ id: workOrder }) ??
              notFound(world, "workOrder", "workOrderNotFound"));
        const reasonId =
          stock.reasons
            .list("return")
            .find((known) => known.name === reason.trim())?.id ??
          stock.reasons.save({
            id: null,
            scope: "return",
            name: reason.trim(),
          });
        const [movement] = stock.post(
          { type: SUPPLIER_TYPE, id: supplier } as never,
          [
            {
              variantId: serial.variantId,
              warehouseId: serial.warehouseId,
              locationId: serial.locationId,
              lotId: serial.lotId,
              serialId: serial.id,
              direction: -1,
              quantity: ONE_UNIT,
              kind: "purchase_return",
              reasonId,
              note: order?.code ?? "",
            },
          ] as never
        );
        suppliers.returned(movement as string, serial.id, supplier);
        return movement as string;
      },
    }),
    ...supplierOperations(world, suppliers),
  });

  return { ...waitOps, ...orderOps, ...handwritten };
};

export { partsOperations };
