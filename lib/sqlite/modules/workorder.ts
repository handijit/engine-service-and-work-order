import { instantToZonedTime } from "@handijitcom/date";
import { OBJECT_ENTITY } from "@handijitcom/domain-asset";
import {
  APPROVAL_STATUSES,
  COVERAGE_TYPES,
  DEFER_URGENCIES,
  LINE_KINDS,
  WORK_ORDER_TRANSITIONS,
  WORK_ORDER_TYPE,
} from "@handijitcom/domain-work-order";
import type {
  WorkOrder,
  WorkOrderCoverage,
  WorkOrderLine,
  WorkOrderTotal,
  WorkOrderType,
} from "@handijitcom/domain-work-order";
import type {
  RecordServiceRow,
  RecordServiceSave,
} from "@handijitcom/engine-kit";
import {
  SERVICE_REPORT_TEMPLATE,
  serviceError,
  WORK_ORDER,
  WORK_ORDER_TEMPLATE,
  WORK_ORDER_TYPE_RECORD,
} from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import {
  allOf,
  inClause,
  readPage,
  searchClause,
} from "@handijitcom/engine-kit/sqlite";
import { fieldOf, textOf } from "../values";
import { shownCode } from "../object-card";
import { jobAddress } from "../job-address";
import { pastJobs } from "../past-jobs";
import { notFound, SYSTEM_ACTOR } from "../world";
import { formAnswers } from "./intake-data";
import type { PackagePort } from "./packages";
import { netOf } from "./services";
import { viewsOperations } from "./views";
import type {
  ServiceWorld,
  WorkOrderSummary,
  WorkOrderSummaryQuery,
} from "../world";

const id = z.string().min(1);
const version = z.number().int().min(1);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const kurus = z.number().int().min(0);
const ref = z.object({ id, version });

/** A line's fields as the operations take them (section 4.2, Kalem). */
const LINE_FIELDS = {
  product: id.optional(),
  description: z.string().optional(),
  quantity: z.number().int().positive().optional(),
  unitCode: z.string().min(1).optional(),
  unitPrice: z.number().int().min(0).optional(),
  discountRate: z.number().int().min(0).max(10_000).optional(),
  vatRate: z.number().int().min(0).max(10_000).optional(),
  warehouse: id.nullable().optional(),
  unitCost: z.number().int().min(0).nullable().optional(),
  serialNo: z.string().nullable().optional(),
  employee: id.nullable().optional(),
  coverageIncluded: z.boolean().optional(),
  /** "Stoktan düş" (ux/oto-servis.md 1.4): off, the stock never follows the line. */
  deductStock: z.boolean().optional(),
  partClass: z.string().nullable().optional(),
  note: z.string().optional(),
};

/** The list's sortable fields (engine-kit refuses any other) and their columns. */
const SORT_COLUMNS: Readonly<Record<string, string>> = {
  code: "w.code_key",
  opened_on: "w.opened_on",
  status: "w.status",
};

/** A line as the editor and the printout read it. */
type LineView = WorkOrderLine & { readonly stock: unknown };

/**
 * The work order module (`workorder`): domain-work-order's types and orders as records, the
 * flow's transitions (`@handijitcom/workflow`), the lines and their approval, the deferred work,
 * the repeat fault, the free revisit, the coverage, the timeline and the profitability (section
 * 5.2), and the `work-order` printout's data (section 6.4).
 */
const workorderOperations = (world: ServiceWorld): ModuleOps => {
  const past = pastJobs(world);
  const dayOf = (instant: string): string =>
    instantToZonedTime(Date.parse(instant), { timeZone: world.timeZone }).date;
  const { workOrders, workflow, product } = world.services;
  const db = world.engine.context.db;
  const actor = (): string => world.actor() ?? SYSTEM_ACTOR;

  const typeRow = (type: WorkOrderType): RecordServiceRow => ({
    id: type.id,
    version: type.version,
    updated_at: type.updatedAt,
    deleted_at: null,
    code: type.code,
    name: type.name,
    flow: type.workshop ? "workshop" : "field",
    stage_set: type.stageSet,
    form_template: type.formTemplateRef,
    default_duration_min: type.defaultDurationMin,
    coverage_required: type.coverageRequired,
  });
  const getType = (typeId: string): RecordServiceRow | null => {
    const type = workOrders.getType({ id: typeId });
    return type === null ? null : typeRow(type);
  };
  const typeOps = world.bridge(WORK_ORDER_TYPE_RECORD as never, {
    list: ({ search, filters, offset, limit }) => {
      const page = readPage<{ id: string }>(db, {
        select: "t.id AS id",
        from: "workorder_type t",
        where: allOf([
          { sql: "t.deleted_at IS NULL", params: [] },
          searchClause("t.search", search),
          inClause(
            "CASE t.workshop WHEN 1 THEN 'workshop' ELSE 'field' END",
            filters.flow
          ),
        ]),
        orderBy: "t.code_key, t.id",
        offset,
        limit,
      });
      return {
        rows: page.rows.map((row) => getType(row.id) as RecordServiceRow),
        total: page.total,
      };
    },
    get: getType,
    save: ({ values, version: stored }, previous) => {
      const value = fieldOf(values, previous);
      return workOrders.saveType({
        ...(previous === null
          ? {}
          : { id: previous.id, version: stored as number }),
        code: textOf(value("code")),
        name: textOf(value("name")),
        workshop: value("flow") === "workshop",
        stageSet: textOf(value("stage_set")),
        formTemplateRef: value("form_template") as string | null,
        defaultDurationMin: value("default_duration_min") as number | null,
        coverageRequired: value("coverage_required") === true,
      }).id;
    },
    remove: (item) => {
      workOrders.removeType(item);
    },
  });
  /** An order's derived total: the package keeps one for every order. */
  const totalOf = (orderId: string): WorkOrderTotal =>
    workOrders.getTotal({ workOrderId: orderId }) as WorkOrderTotal;
  /** An order's coverage: every order the engine opens has one (its record requires the type). */
  const coverageOf = (orderId: string): WorkOrderCoverage =>
    workOrders.getCoverage({ workOrderId: orderId }) as WorkOrderCoverage;
  const orderRow = (order: WorkOrder): RecordServiceRow => {
    const coverage = coverageOf(order.id);
    return {
      id: order.id,
      version: order.version,
      created_at: order.createdAt,
      updated_at: order.updatedAt,
      deleted_at: null,
      code: order.code,
      type: order.typeId,
      account: order.customerAccountId,
      location: order.locationId,
      object: order.objectType === OBJECT_ENTITY ? order.objectId : null,
      complaint: order.complaint === "" ? null : order.complaint,
      complaint_category: order.complaintCategory,
      finding: order.finding === "" ? null : order.finding,
      work_done: order.workDone === "" ? null : order.workDone,
      planned_start: order.plannedStart,
      planned_end: order.plannedEnd,
      coverage_type: coverage.type,
      payer: coverage.payerAccountId,
      cap_amount: coverage.capAmount,
      deductible: coverage.deductible,
      status: order.status,
      stage: order.stage,
      opened_on: order.openedOn,
      completed_on: order.completedOn,
      total: totalOf(order.id).gross,
    };
  };
  const getOrder = (orderId: string): RecordServiceRow | null => {
    const order = workOrders.getWorkOrder({ id: orderId });
    return order === null ? null : orderRow(order);
  };
  const requiredOrder = (orderId: string): WorkOrder =>
    workOrders.getWorkOrder({ id: orderId }) ??
    notFound(world, "workOrder", "workOrderNotFound");
  const fieldsOf = (value: (field: string) => unknown) => {
    const object = value("object") as string | null;
    return {
      customerAccountId: value("account") as string,
      locationId: value("location") as string | null,
      objectType: object === null ? null : OBJECT_ENTITY,
      objectId: object,
      complaint: textOf(value("complaint")),
      complaintCategory: value("complaint_category") as string | null,
      finding: textOf(value("finding")),
      workDone: textOf(value("work_done")),
      plannedStart: value("planned_start") as string | null,
      plannedEnd: value("planned_end") as string | null,
    };
  };
  const coverageFields = (value: (field: string) => unknown) => ({
    type: value("coverage_type") as (typeof COVERAGE_TYPES)[number],
    payerAccountId: value("payer") as string | null,
    capAmount: value("cap_amount") as number | null,
    deductible: value("deductible") as number | null,
  });
  const COVERAGE_FIELDS = [
    "coverage_type",
    "payer",
    "cap_amount",
    "deductible",
  ];
  const saveOrder = (
    { values, version: stored }: RecordServiceSave,
    previous: RecordServiceRow | null
  ): string => {
    const value = fieldOf(values, previous);
    if (previous === null)
      return workOrders.createWorkOrder({
        typeId: value("type") as string,
        ...fieldsOf(value),
        coverage: coverageFields(value),
      }).id;
    if (value("type") !== previous.type)
      throw serviceError("INVALID", world.texts.typeFixed, {
        fields: [{ field: "type", message: world.texts.typeFixed }],
        details: { reason: "typeFixed" },
      });
    past.change(previous.id, () => {
      workOrders.updateWorkOrder({
        id: previous.id,
        // A past job's change opens the order first: the version seen is the one it had then.
        version:
          stored === previous.version
            ? requiredOrder(previous.id).version
            : (stored as number),
        ...fieldsOf(value),
      });
    });
    if (COVERAGE_FIELDS.some((field) => Object.hasOwn(values, field))) {
      workOrders.saveCoverage({
        workOrderId: previous.id,
        version: coverageOf(previous.id).version,
        ...coverageFields(value),
      });
      // The payer changed: the order's debts follow it (ORTAK §17).
      world.registry.debts.port?.sync(previous.id);
    }
    return previous.id;
  };
  const orderOps = world.bridge(WORK_ORDER as never, {
    list: ({ search, filters, sort, offset, limit }) => {
      const page = readPage<{ id: string }>(db, {
        select: "w.id AS id",
        from: "workorder_work_order w",
        where: allOf([
          { sql: "w.deleted_at IS NULL", params: [] },
          searchClause("w.search", search),
          inClause("w.status", filters.status),
          inClause("w.type_id", filters.type),
          inClause("w.customer_account_id", filters.account),
        ]),
        orderBy: `${SORT_COLUMNS[sort.field] as string} ${
          sort.direction === "asc" ? "ASC" : "DESC"
        }, w.code_key DESC, w.id`,
        offset,
        limit,
      });
      return {
        rows: page.rows.map((row) => getOrder(row.id) as RecordServiceRow),
        total: page.total,
      };
    },
    get: getOrder,
    save: saveOrder,
    remove: (item) => {
      workOrders.removeWorkOrder(item);
      // Its lines went with it, and so does its debt (ORTAK §17).
      world.registry.debts.port?.sync(item.id);
    },
  });

  /** The card's default variant, its name, sale price and VAT (a line from the catalog). */
  const cardOf = (productId: string) => {
    const card =
      product.products.get(productId) ??
      notFound(world, "product", "productNotFound");
    // domain-product keeps a card's default variant first (the catalog's one-variant cards).
    const variant = card.variants[0] as (typeof card.variants)[number];
    return {
      itemType: "product.variant",
      itemId: variant.id,
      description: card.name,
      unitPrice: variant.salePrice,
      vatRate: card.vatRate,
      stocked: card.trackStock,
    };
  };
  type LineInput = {
    product?: string | undefined;
    description?: string | undefined;
    unitPrice?: number | undefined;
    vatRate?: number | undefined;
    warehouse?: string | null | undefined;
    employee?: string | null | undefined;
  } & Record<string, unknown>;
  /**
   * A line's fields for the package: a card's defaults under what was given. A new part line of
   * a stocked card naming no warehouse comes out of the main one (`parts`, when it is on).
   */
  const lineFieldsOf = (
    { product: card, warehouse: givenWarehouse, employee, ...given }: LineInput,
    isNewPart = false
  ) => {
    const fromCard = card === undefined ? null : cardOf(card);
    const defaultWarehouse = world.registry.stock.defaultWarehouse;
    const warehouse =
      givenWarehouse === undefined &&
      isNewPart &&
      fromCard?.stocked === true &&
      defaultWarehouse !== null
        ? defaultWarehouse()
        : givenWarehouse;
    return {
      ...given,
      ...(fromCard === null
        ? {}
        : {
            itemType: fromCard.itemType,
            itemId: fromCard.itemId,
            description: given.description ?? fromCard.description,
            unitPrice: given.unitPrice ?? fromCard.unitPrice ?? undefined,
            vatRate: given.vatRate ?? fromCard.vatRate,
          }),
      ...(warehouse === undefined ? {} : { warehouseId: warehouse }),
      ...(employee === undefined ? {} : { employeeId: employee }),
    };
  };
  /** Section 4.2: a line needs its description (the package takes it empty). */
  const requireDescription = (description: string | undefined): void => {
    if ((description ?? "").trim() === "")
      throw serviceError("INVALID", world.texts.lineDescription, {
        fields: [
          { field: "description", message: world.texts.lineDescription },
        ],
        details: { reason: "required" },
      });
  };
  /** Section 4.2: a new line needs its unit price and VAT rate (given, or the card's). */
  const requirePrice = (fields: {
    unitPrice?: number | undefined;
    vatRate?: number | undefined;
  }): void => {
    const missing = (["unitPrice", "vatRate"] as const).filter(
      (field) => fields[field] === undefined
    );
    if (missing.length > 0)
      throw serviceError("INVALID", world.texts.linePrice, {
        fields: missing.map((field) => ({
          field,
          message: world.texts.linePrice,
        })),
        details: { reason: "required" },
      });
  };

  /** The work orders another module shows (an account's open ones, an object's history). */
  const summaries = ({
    accounts,
    object,
    openOnly = false,
    since,
  }: WorkOrderSummaryQuery): readonly WorkOrderSummary[] => {
    const where = allOf([
      { sql: "w.deleted_at IS NULL", params: [] },
      inClause(
        "w.customer_account_id",
        accounts === undefined ? undefined : [...accounts]
      ),
      object === undefined
        ? { sql: "", params: [] }
        : { sql: "w.object_id = ?", params: [object] },
      openOnly
        ? {
            sql: "w.status NOT IN ('completed', 'delivered', 'closed', 'cancelled')",
            params: [],
          }
        : { sql: "", params: [] },
      since === undefined
        ? { sql: "", params: [] }
        : {
            sql: "COALESCE(w.completed_on, w.opened_on) >= ?",
            params: [since],
          },
    ]);
    return db
      .prepare(
        `SELECT w.id AS id, w.code AS code, w.status AS status, w.opened_on AS openedOn,
           w.completed_on AS completedOn, w.customer_account_id AS account,
           w.object_id AS object, w.complaint AS complaint, w.work_done AS workDone,
           COALESCE(t.gross, 0) AS gross
         FROM workorder_work_order w LEFT JOIN workorder_total t ON t.work_order_id = w.id
         WHERE ${where.sql} ORDER BY w.opened_on DESC, w.code_key DESC LIMIT 200`
      )
      .all(...where.params) as WorkOrderSummary[];
  };

  /** The parts of an order whose stock went below zero (a warning, R37). */
  const negativeStock = (orderId: string) =>
    [
      ...new Map(
        workOrders
          .listLines({ workOrderId: orderId })
          .filter((line) => line.kind === "part" && line.stock !== null)
          .map((line) => [line.itemId as string, line.description])
      ).entries(),
    ].flatMap(([variantId, description]) => {
      const onHand = world.services.stock.onHand(variantId as never);
      return onHand < 0
        ? [
            {
              reason: "negativeStock",
              message: world.texts.negativeStock
                .replace("{product}", description)
                .replace(
                  "{quantity}",
                  String(onHand / 10_000).replace(".", ",")
                ),
              product: variantId,
              onHand,
            },
          ]
        : [];
    });

  /** The work order's data for its printout and its messages (without the company). */
  const orderData = (orderId: string): Readonly<Record<string, unknown>> => {
    const order = requiredOrder(orderId);
    const type = workOrders.getType({ id: order.typeId }) as WorkOrderType;
    // The engine's orders have their customer (the record requires the account).
    const customer = db
      .prepare(
        `SELECT c.name AS name, NULLIF(c.phone_e164, '') AS phone,
          NULLIF(c.tax_number, '') AS taxNumber
         FROM party_account a JOIN party_contact c ON c.id = a.contact_id WHERE a.id = ?`
      )
      .get(order.customerAccountId) as Record<string, unknown>;
    const object =
      order.objectType === OBJECT_ENTITY && order.objectId !== null
        ? world.services.asset.objects.get(order.objectId)
        : null;
    const total = totalOf(order.id);
    return {
      document: {
        title: world.term("workOrder.document"),
        subtitle: order.code,
      },
      workOrder: {
        code: order.code,
        // The record's word for the printouts ("İş emri no", "Onarım no").
        term: world.term("workOrder"),
        openedOn: order.openedOn,
        type: type.name,
        status: order.status,
        complaint: order.complaint,
        finding: order.finding,
        workDone: order.workDone,
      },
      customer: {
        ...customer,
        address: jobAddress(world, {
          locationId: order.locationId,
          originType: order.originType,
          originId: order.originId,
          account: order.customerAccountId as string,
        }),
      },
      object: object === null ? null : { code: object.code, name: object.name },
      lines: workOrders
        .listLines({ workOrderId: order.id })
        .filter(
          (line) =>
            line.approvalStatus === "not_required" ||
            line.approvalStatus === "approved"
        )
        .map((line) => ({
          description: line.description,
          quantity: line.quantity,
          unitCode: line.unitCode,
          unitPrice: line.unitPrice,
          discountRate: line.discountRate,
          vatRate: line.vatRate,
          net: line.net,
        })),
      totals: { net: total.net, vat: total.vat, gross: total.gross },
    };
  };
  if (world.isModuleOn("workorder")) {
    world.registry.outputs.set("work-order", {
      code: "work-order",
      module: "workorder",
      layouts: { A4: WORK_ORDER_TEMPLATE },
      title: () => world.term("workOrder"),
      data: (orderId, company) => ({
        company,
        ...orderData(orderId),
        // Önceki borcunuz + Bu belge = Toplam borcunuz (ORTAK §17), with `billing` on.
        account: world.registry.debts.port?.orderLine(requiredOrder(orderId)),
      }),
    });
    world.registry.outputs.set("service-report", {
      code: "service-report",
      module: "workorder",
      layouts: { A4: SERVICE_REPORT_TEMPLATE },
      data: (orderId, company) => {
        const base = orderData(orderId);
        return {
          ...base,
          company,
          document: {
            title: "SERVİS RAPORU",
            subtitle: (base.workOrder as { code: string }).code,
          },
          answers: formAnswers(world.services.forms, {
            type: WORK_ORDER_TYPE,
            id: orderId,
          }),
        };
      },
    });
    world.registry.subjects.set(WORK_ORDER_TYPE, orderData);
    world.registry.workOrders.summaries = summaries;
    world.registry.tiles.push({
      id: "workorder.open",
      module: "workorder",
      place: "figure",
      order: 10,
      title: `Açık ${world.term("workOrder.plural").toLocaleLowerCase("tr")}`,
      description: "Teslim edilmemiş işler",
      restricted: "service.workorder.read",
      kind: "value",
      source: `SELECT COUNT(*) AS count FROM workorder_work_order
                WHERE deleted_at IS NULL AND status NOT IN ('delivered', 'closed', 'cancelled')`,
      columns: [
        { key: "count", label: world.term("workOrder"), kind: "integer" },
      ],
      // The open jobs' report (R02: status, stage, waiting days).
      link: "reports/service.r02",
    });
  }

  /** The installation packages' rules (`packages.ts`, registered at every start). */
  const packages = (): PackagePort =>
    world.registry.packages.port as PackagePort;
  /** The waits of an order's part lines follow them (`parts`, when it is on). */
  const syncParts = (orderId: string): void => {
    world.registry.parts.sync?.(orderId);
  };
  /** The order of a line (read before the line changes). */
  const orderOfLine = (lineId: string): string =>
    workOrders.getLine({ id: lineId })?.workOrderId ??
    notFound(world, "id", "lineNotFound");
  /** The part lines of an order that wait for their stock ("Sipariş edilecek"). */
  const shortParts = (orderId: string) =>
    workOrders
      .listLines({ workOrderId: orderId })
      .filter(
        (line) =>
          line.kind === "part" &&
          (line.approvalStatus === "not_required" ||
            line.approvalStatus === "approved") &&
          (line as LineView & { stock: { toOrder: boolean } | null }).stock
            ?.toOrder === true
      );

  const handwritten = operationTable(world, "workorder", {
    "workorder.type.defaults": operation({
      input: z.object({}).optional(),
      // A new work type's flow and stage set (İş emirleri › İş türleri): the sector's.
      run: () => world.typeDefaults,
    }),
    "workorder.transition": operation({
      input: z.object({
        id,
        version,
        transition: z.enum(WORK_ORDER_TRANSITIONS),
        reason: z.string().optional(),
      }),
      write: true,
      run: ({ id: subjectId, version: seen, transition, reason }) => {
        const result = workflow.transition(actor(), {
          subjectType: WORK_ORDER_TYPE,
          subjectId,
          transition,
          version: seen,
          ...(reason === undefined ? {} : { reason }),
        });
        // ux/oto-servis.md 1.7: a part the shop does not hold never moves the order; the
        // start only says so, and the user puts the order into "Parça bekliyor" with its button.
        const short = transition === "start" ? shortParts(subjectId) : [];
        syncParts(subjectId);
        return {
          status: result.state,
          stage: result.stage,
          version: result.version,
          warnings: [
            ...(short.length > 0
              ? [
                  {
                    reason: "awaitingParts",
                    message: world.texts.awaitingParts.replace(
                      "{parts}",
                      short.map((line) => line.description).join(", ")
                    ),
                  },
                ]
              : []),
            ...(transition === "complete" ? negativeStock(subjectId) : []),
          ],
        };
      },
    }),
    "workorder.head": operation({
      input: z.object({ id }),
      run: ({ id: orderId }) => {
        const order = requiredOrder(orderId);
        // The engine's orders have their customer (the record requires the account).
        const customer = db
          .prepare(
            `SELECT a.id AS id, c.name AS name, NULLIF(c.phone_e164, '') AS phone
             FROM party_account a JOIN party_contact c ON c.id = a.contact_id WHERE a.id = ?`
          )
          .get(order.customerAccountId) as {
          id: string;
          name: string;
          phone: string | null;
        };
        const objectId =
          order.objectType === OBJECT_ENTITY ? order.objectId : null;
        const object =
          objectId === null ? null : world.services.asset.objects.get(objectId);
        const vehicle =
          objectId === null || !world.isModuleOn("vehicle")
            ? null
            : world.services.vehicles.byObject(objectId as never);
        const reading =
          objectId === null
            ? null
            : world.services.asset.meters.last(objectId as never);
        const entered = past.of(orderId);
        return {
          customer,
          // A job entered after its day; its parts that left on another day (the shelf was counted
          // since) are said.
          past:
            entered === null
              ? null
              : {
                  receivedOn: entered.received_on,
                  deliveredOn: entered.delivered_on,
                  enteredOn: dayOf(entered.created_at),
                  stockMoved:
                    entered.delivered_on !== null &&
                    db
                      .prepare(
                        `SELECT 1 FROM stock_movement
                          WHERE source_type = ? AND source_id = ? AND date <> ? LIMIT 1`
                      )
                      .get(WORK_ORDER_TYPE, orderId, entered.delivered_on) !==
                      undefined,
                },
          object:
            object === null
              ? null
              : {
                  id: object.id,
                  code: shownCode(world, object.id, object.code),
                  name: object.name,
                },
          vehicle:
            vehicle === null
              ? null
              : {
                  make: vehicle.make,
                  model: vehicle.model,
                  year: vehicle.modelYear,
                },
          meter:
            reading === null
              ? null
              : { value: reading.value, unit: reading.unit, day: reading.day },
        };
      },
    }),
    "workorder.line.list": operation({
      input: z.object({ workOrder: id }),
      run: ({ workOrder }) => {
        requiredOrder(workOrder);
        // A part line names its card too: its name opens the part page (TASARIM §6, engine 8.1).
        const productOf = db.prepare(
          "SELECT product_id AS id FROM product_variant WHERE id = ?"
        );
        const listed = workOrders.listLines({
          workOrderId: workOrder,
        }) as readonly LineView[];
        const included = packages().included(listed.map((line) => line.id));
        return {
          lines: listed.map((line) => ({
            ...line,
            // What its montaj paketi includes of a part line (`Qty4`); null for a line of none.
            included: included.get(line.id) ?? null,
            productId:
              // A variant row is never removed, its card only marked.
              line.itemType === "product.variant" && line.itemId !== null
                ? (productOf.get(line.itemId) as { id: string }).id
                : null,
          })),
          total: workOrders.getTotal({ workOrderId: workOrder }),
        };
      },
    }),
    "workorder.line.add": operation({
      input: z.object({
        workOrder: id,
        kind: z.enum(LINE_KINDS),
        ...LINE_FIELDS,
        quantity: z.number().int().positive(),
        approvalStatus: z.enum(APPROVAL_STATUSES).optional(),
        deferUrgency: z.enum(DEFER_URGENCIES).optional(),
        deferUntil: day.optional(),
      }),
      undo: "Kalem eklendi",
      run: ({ workOrder, kind, quantity, ...input }) =>
        past.change(workOrder, () => {
          const fields = lineFieldsOf(input, kind === "part");
          requireDescription(fields.description);
          requirePrice(fields);
          const added = workOrders.addLine({
            ...fields,
            workOrderId: workOrder,
            kind,
            quantity,
            // Labour is counted in hours: GİB's code of "saat" is HUR (engine document section
            // 3.4); everything else is a piece (C62) unless the line names its unit.
            unitCode: input.unitCode ?? (kind === "labour" ? "HUR" : "C62"),
          } as never).id;
          syncParts(workOrder);
          return added;
        }),
    }),
    // ux/oto-servis.md 1.11: a service picked in Kalem ekle's İşçilik: its labour line (the values
    // the user kept or changed) and one part line per part, as if added by hand (the part's sale
    // price, the service's quantity, "Stoktan düş"); a part gone since is skipped and named, a part
    // short of stock is named; neither changes the order's state (ux/oto-servis.md 1.7).
    "workorder.line.addService": operation({
      input: z.object({
        workOrder: id,
        service: id,
        description: z.string().optional(),
        unitPrice: z.number().int().min(0).optional(),
        vatRate: z.number().int().min(0).max(10_000).optional(),
        employee: id.nullable().optional(),
      }),
      undo: "Hizmet eklendi",
      run: ({ workOrder, service: serviceId, employee, ...given }) =>
        past.change(workOrder, () => {
          const card = product.products.get(serviceId as never);
          if (card === null || card.kind !== "service")
            notFound(world, "service", "serviceNotFound");
          const service = card as NonNullable<typeof card>;
          const gross = (service.variants[0] as { salePrice: number })
            .salePrice;
          const vatRate = given.vatRate ?? service.vatRate;
          const fields = lineFieldsOf({
            product: serviceId,
            description:
              given.description ??
              (service.description.trim() === ""
                ? service.name
                : service.description),
            unitPrice: given.unitPrice ?? netOf(gross, service.vatRate),
            vatRate,
            ...(employee === undefined ? {} : { employee }),
          });
          requireDescription(fields.description);
          const labour = workOrders.addLine({
            ...fields,
            workOrderId: workOrder,
            kind: "labour",
            quantity: 10_000,
            unitCode: "HUR",
            // A model price's quality class stays on its line (the support period's class).
            ...(service.qualityClass === null
              ? {}
              : { partClass: service.qualityClass }),
          } as never).id;
          const parts: string[] = [];
          const skipped: string[] = [];
          // A montaj paketi's price includes its parts: they come at no price, kept with what it
          // includes (`packages.ts`).
          const isPackage = packages().isPackage(serviceId);
          const included: { line: string; part: string; included: number }[] =
            [];
          for (const component of service.components) {
            const part = product.products.get(component.productId);
            if (part === null || part.status !== "active") {
              skipped.push(
                (
                  db
                    .prepare("SELECT name FROM product_product WHERE id = ?")
                    .get(component.productId) as { name: string }
                ).name
              );
              continue;
            }
            const partFields = lineFieldsOf(
              {
                product: component.productId,
                deductStock: true,
                ...(isPackage
                  ? {
                      description: `${part.name} ${world.texts.packageIncluded}`,
                      unitPrice: 0,
                    }
                  : {}),
              },
              true
            );
            requirePrice(partFields);
            const partLine = workOrders.addLine({
              ...partFields,
              workOrderId: workOrder,
              kind: "part",
              quantity: component.quantity,
              unitCode: "C62",
            } as never).id;
            parts.push(partLine);
            included.push({
              line: partLine,
              part: component.productId,
              included: component.quantity,
            });
          }
          if (isPackage)
            packages().added({
              workOrder,
              package: serviceId,
              packageLine: labour,
              parts: included,
            });
          syncParts(workOrder);
          const short = parts.flatMap((lineId) => {
            const line = workOrders.getLine({ id: lineId }) as {
              description: string;
            };
            return workOrders.lineStock({ id: lineId })?.toOrder === true
              ? [line.description]
              : [];
          });
          return { labour, parts, skipped, short };
        }),
    }),
    // İşi planla's hours (ux/oto-servis.md 1.11): the hours of the services its labour lines came
    // from.
    "workorder.serviceHours": operation({
      input: z.object({ workOrder: id }),
      run: ({ workOrder }) =>
        (
          db
            .prepare(
              `SELECT SUM(p.work_hours) AS hours FROM workorder_line l
                 JOIN product_variant v ON v.id = l.item_id
                 JOIN product_product p ON p.id = v.product_id
                WHERE l.work_order_id = ? AND l.deleted_at IS NULL AND l.kind = 'labour'`
            )
            .get(workOrder) as { hours: number | null }
        ).hours,
    }),
    "workorder.line.update": operation({
      input: z.object({
        id,
        version,
        kind: z.enum(LINE_KINDS).optional(),
        ...LINE_FIELDS,
      }),
      undo: "Kalem değiştirildi",
      run: ({ id: lineId, version: seen, ...input }) =>
        past.change(orderOfLine(lineId), () => {
          const fields = lineFieldsOf(input);
          if (fields.description !== undefined)
            requireDescription(fields.description);
          const updated = workOrders.updateLine({
            ...fields,
            id: lineId,
            version: seen,
          } as never);
          syncParts(updated.workOrderId);
          return updated.version;
        }),
    }),
    "workorder.line.remove": operation({
      input: ref,
      undo: "Kalem silindi",
      run: (item) =>
        past.change(orderOfLine(item.id), () => {
          const orderId = orderOfLine(item.id);
          // A package's line takes its parts' lines with it, a part line its surcharge.
          const along = packages().removing(item.id);
          workOrders.removeLine(item);
          // Each is there: a line removed by hand leaves no package's row naming it.
          for (const lineId of along) {
            const { version: current } = workOrders.getLine({
              id: lineId,
            }) as NonNullable<ReturnType<typeof workOrders.getLine>>;
            workOrders.removeLine({ id: lineId, version: current });
          }

          syncParts(orderId);
          // domain-work-order tells no event of a removed line: the debt is set again here.
          world.registry.debts.port?.sync(orderId);
          return { along: along.length };
        }),
    }),
    "workorder.line.setApproval": operation({
      input: z.object({
        lines: z.array(ref).min(1),
        status: z.enum(APPROVAL_STATUSES),
        deferUrgency: z.enum(DEFER_URGENCIES).optional(),
        deferUntil: day.optional(),
      }),
      undo: "Kalem onayı değişti",
      run: ({ lines, ...approval }) =>
        past.change(orderOfLine((lines[0] as { id: string }).id), () => {
          const orders = new Set<string>();
          for (const line of lines)
            orders.add(
              workOrders.setLineApproval({ ...line, ...approval }).workOrderId
            );
          for (const orderId of orders) syncParts(orderId);
          return {};
        }),
    }),
    "workorder.line.defer": operation({
      input: z.object({
        id,
        version,
        urgency: z.enum(DEFER_URGENCIES),
        until: day,
      }),
      undo: "Kalem ertelendi",
      run: ({ urgency, until, ...line }) =>
        past.change(orderOfLine(line.id), () => {
          syncParts(
            workOrders.setLineApproval({
              ...line,
              status: "deferred",
              deferUrgency: urgency,
              deferUntil: until,
            }).workOrderId
          );
          return {};
        }),
    }),
    "workorder.deferred.list": operation({
      input: z.object({
        account: id.optional(),
        object: id.optional(),
        dueBy: day.optional(),
        outcome: z.enum(["open", "moved", "abandoned", "all"]).optional(),
        urgency: z
          .union([z.enum(DEFER_URGENCIES), z.array(z.enum(DEFER_URGENCIES))])
          .optional(),
        offset: z.number().int().min(0).optional(),
        limit: z.number().int().min(1).max(1000).optional(),
      }),
      run: ({ account, object, ...query }) =>
        workOrders.listDeferred({
          ...query,
          ...(account === undefined ? {} : { customerAccountId: account }),
          ...(object === undefined
            ? {}
            : { objectType: OBJECT_ENTITY, objectId: object }),
        }),
    }),
    "workorder.deferred.move": operation({
      input: z.object({ lines: z.array(ref).min(1), to: id }),
      undo: "Ertelenen işler taşındı",
      run: ({ lines, to }) => {
        const from = new Set(lines.map((line) => orderOfLine(line.id)));
        const moved = lines.map(
          (line) => workOrders.moveLine({ ...line, toWorkOrderId: to }).id
        );
        for (const orderId of new Set([...from, to])) syncParts(orderId);
        return moved;
      },
    }),
    "workorder.deferred.abandon": operation({
      input: z.object({ id, version, abandon: z.boolean() }),
      undo: "Ertelenen iş değişti",
      run: ({ abandon, ...line }) => {
        workOrders.setDeferredOutcome({
          ...line,
          outcome: abandon ? "abandoned" : "open",
        });
        return {};
      },
    }),
    "workorder.repeat.find": operation({
      input: z.object({ id }),
      run: (input) => workOrders.findRepeats(input),
    }),
    "workorder.repeat.link": operation({
      input: z.object({ id, version, repeatOf: id.nullable() }),
      undo: "Tekrarlayan arıza bağı değişti",
      run: ({ repeatOf, ...order }) =>
        workOrders.linkRepeat({ ...order, repeatOfId: repeatOf }).version,
    }),
    "workorder.returnJob.confirm": operation({
      input: z.object({ id, version, returnJob: z.boolean() }),
      undo: "Geri dönüş işi onayı değişti",
      run: (input) => workOrders.confirmReturnJob(input).version,
    }),
    "workorder.freeRevisit.create": operation({
      input: z.object({
        source: id,
        note: z.string().optional(),
        reason: z.string().optional(),
      }),
      undo: "Ücretsiz tekrar ziyaret açıldı",
      run: ({ source, ...input }) =>
        workOrders.createFreeRevisit({ sourceId: source, ...input }).id,
    }),
    "workorder.coverage.save": operation({
      input: z.object({
        workOrder: id,
        version: version.optional(),
        type: z.enum(COVERAGE_TYPES),
        payer: id.nullable().optional(),
        cap: kurus.nullable().optional(),
        deductible: kurus.nullable().optional(),
      }),
      undo: "Kapsam kaydedildi",
      run: ({ workOrder, payer, cap, ...coverage }) => {
        const saved = workOrders.saveCoverage({
          ...coverage,
          workOrderId: workOrder,
          ...(payer === undefined ? {} : { payerAccountId: payer }),
          ...(cap === undefined ? {} : { capAmount: cap }),
        }).id;
        world.registry.debts.port?.sync(workOrder);
        return saved;
      },
    }),
    "workorder.timeline": operation({
      input: z.object({ id }),
      run: ({ id: subjectId }) => {
        requiredOrder(subjectId);
        const steps = workflow.history(actor(), {
          subjectType: WORK_ORDER_TYPE,
          subjectId,
        });
        // A past job is opened and delivered again by each of its changes: told once.
        const history = steps.filter(
          (row, index) =>
            row.reason !== world.texts.pastJob ||
            (row.transition !== "reopen" &&
              steps.findIndex((each) => each.transition === row.transition) ===
                index)
        );
        const first = (transition: string): string | null =>
          history.find((row) => row.transition === transition)?.occurredAt ??
          null;
        return {
          openedAt: (history[0] as (typeof history)[number]).occurredAt,
          setOutAt: first("set_out"),
          startedAt: first("start"),
          completedAt: first("complete"),
          deliveredAt: first("deliver"),
          history: history.map((row) => ({
            transition: row.transition,
            from: row.fromState,
            to: row.toState,
            at: row.occurredAt,
            actor: row.actorId,
            reason: row.reason,
          })),
        };
      },
    }),
    "workorder.profitability": operation({
      input: z.object({ workOrders: z.array(id).max(500) }),
      run: ({ workOrders: ids }) =>
        workOrders.profitability({ workOrderIds: ids }),
    }),
  });

  return {
    ...typeOps,
    ...orderOps,
    ...handwritten,
    ...viewsOperations(world),
  };
};

export { workorderOperations };
