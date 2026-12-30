import { instantToZonedTime } from "@handijitcom/date";
import { OBJECT_ENTITY } from "@handijitcom/domain-asset";
import type { ProductDetail } from "@handijitcom/domain-product";
import { WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";
import type {
  WorkOrder,
  WorkOrderCoverage,
  WorkOrderLine,
  WorkOrderType,
  COVERAGE_TYPES,
} from "@handijitcom/domain-work-order";
import type {
  RecordServiceRow,
  RecordServiceSave,
} from "@handijitcom/engine-kit";
import {
  SERVICE_REPORT_TEMPLATE,
  serviceError,
  withoutVat,
  WORK_ORDER,
  WORK_ORDER_TEMPLATE,
  WORK_ORDER_TYPE_RECORD,
  MODEL_CODE_KIND,
} from "@handijitcom/engine-service-and-work-order";
import { slugify } from "@handijitcom/tr";
import { z } from "zod";

import { CANCEL_MONEY, cancelJob, RESTORE_MONEY } from "../cancel-job";
import { lira } from "../debt";
import { jobMoney } from "../job-money";
import { ACCEPT, operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import {
  allOf,
  inClause,
  readPage,
  searchClause,
} from "@handijitcom/engine-kit/sqlite";
import { fieldOf, textOf } from "../values";
import { jobMeter } from "../job-meter";
import { objectCard, shownCode } from "../object-card";
import { jobAddress } from "../job-address";
import { isOnPaper, labourOf, placeOf } from "../labour";
import { orderAmounts, typedDiscount } from "../order-amount";
import { orderFlow } from "../order-flow";
import { doneWorkSql, finishedJobs } from "../finished-jobs";
import { pastJobs } from "../past-jobs";
import { notFound, SYSTEM_ACTOR } from "../world";
import { formAnswers } from "./intake-data";
import type { PackagePort } from "./packages";
import { jobChangeOperations } from "./job-change";
import { viewsOperations } from "./views";
import type {
  ServiceWorld,
  WorkOrderSummary,
  WorkOrderSummaryQuery,
} from "../world";
import { cardUnitCode, PIECE_CODE } from "../unit-code";

const id = z.string().min(1);
const version = z.number().int().min(1);
const ref = z.object({ id, version });

/**
 * The transitions a user takes by their own name. The work starts at the intake, is over with
 * `workorder.deliver` and waits for its parts by `workorder.partsWaiting.set`.
 */
const USER_TRANSITIONS = [
  "start",
  "resume",
  "reopen",
  "cancel",
  "restore",
] as const;

/** A line's fields as the operations take them (section 4.2, Kalem). */
/** One of something (`Qty4`). */
const ONE = 10_000;

const LINE_FIELDS = {
  product: id.optional(),
  description: z.string().optional(),
  quantity: z.number().int().positive().optional(),
  unitCode: z.string().min(1).optional(),
  unitPrice: z.number().int().min(0).optional(),
  warehouse: id.nullable().optional(),
  unitCost: z.number().int().min(0).nullable().optional(),
  serialNo: z.string().nullable().optional(),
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
 * flow's transitions (`@handijitcom/workflow`), the part and service lines, the job's one labour,
 * the repeat fault, the free revisit, the coverage and the timeline (section
 * 5.2), and the `work-order` printout's data (section 6.4).
 */
const workorderOperations = (world: ServiceWorld): ModuleOps => {
  const past = pastJobs(world);
  const flow = orderFlow(world);
  const labour = labourOf(world);
  const amounts = orderAmounts(world);
  const money = jobMoney(world);
  const meter = jobMeter(world);
  const ending = cancelJob(world, { past, money });
  world.registry.settle.order = (orderId) => {
    amounts.write(orderId);
    world.registry.debts.port?.sync(orderId);
  };
  world.registry.settle.finish = finishedJobs(world).sync;
  const dayOf = (instant: string): string =>
    instantToZonedTime(Date.parse(instant), { timeZone: world.timeZone }).date;
  const { workOrders, workflow, product, stock } = world.services;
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
    form_template: type.formTemplateRef,
    default_duration_min: type.defaultDurationMin,
    coverage_required: type.coverageRequired,
  });
  const getType = (typeId: string): RecordServiceRow | null => {
    const type = workOrders.getType({ id: typeId });
    return type === null ? null : typeRow(type);
  };
  /** A new type's code: its name in plain letters, numbered when the code is another type's. */
  const freeTypeCode = (name: string): string => {
    const taken = new Set(
      db
        .prepare("SELECT code FROM workorder_type WHERE deleted_at IS NULL")
        .all()
        .map((row) => (row as { code: string }).code.toLowerCase())
    );
    const base = slugify(name, { maxLength: 24 }) || "is";
    let code = base;
    for (let count = 2; taken.has(code); count += 1) {
      code = `${base}-${String(count)}`;
    }
    return code;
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
        code: textOf(value("code")) || freeTypeCode(textOf(value("name"))),
        name: textOf(value("name")),
        workshop: value("flow") === "workshop",
        stageSet: "",
        formTemplateRef: value("form_template") as string | null,
        defaultDurationMin: value("default_duration_min") as number | null,
        coverageRequired: value("coverage_required") === true,
      }).id;
    },
    remove: (item) => {
      workOrders.removeType(item);
    },
  });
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
      note: order.note === "" ? null : order.note,
      work_done: order.workDone === "" ? null : order.workDone,
      planned_start: order.plannedStart,
      planned_end: order.plannedEnd,
      coverage_type: coverage.type,
      payer: coverage.payerAccountId,
      cap_amount: coverage.capAmount,
      deductible: coverage.deductible,
      status: order.status,
      opened_on: order.openedOn,
      completed_on: order.completedOn,
      total: amounts.of(order.id).gross,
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
      note: textOf(value("note")),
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
    if (previous === null) {
      const opened = workOrders.createWorkOrder({
        typeId: value("type") as string,
        ...fieldsOf(value),
        coverage: coverageFields(value),
      });
      flow.begin(opened.id);
      return opened.id;
    }
    past.change(previous.id, () => {
      workOrders.updateWorkOrder({
        id: previous.id,
        // A past job's change opens the order first: the version seen is the one it had then.
        version:
          stored === previous.version
            ? requiredOrder(previous.id).version
            : (stored as number),
        typeId: value("type") as string,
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
      world.registry.settle.order?.(previous.id);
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
      const order = workOrders.getWorkOrder({ id: item.id });
      // The day it came is told already: it stays there, cancelled at most.
      if (order !== null && dayOf(order.createdAt) < world.today())
        throw serviceError(
          "WRONG_STATUS",
          world.texts.workOrderPastDay.replace("{code}", order.code),
          { details: { reason: "workOrderPastDay" } }
        );
      workOrders.removeWorkOrder(item);
      // Its lines went with it, and so does its debt (ORTAK §17).
      world.registry.settle.order?.(item.id);
    },
  });

  /**
   * The card's default variant, its name, sale price and VAT (a line from the catalog). A job whose
   * prices are without the VAT ("KDV hariç") takes the card's price without it: the customer pays
   * what the card says either way.
   */
  const cardOf = (productId: string, isVatOnTop = false) => {
    const card =
      product.products.get(productId) ??
      notFound(world, "product", "productNotFound");
    // domain-product keeps a card's default variant first (the catalog's one-variant cards).
    const variant = card.variants[0] as (typeof card.variants)[number];
    return {
      itemType: "product.variant",
      itemId: variant.id,
      description: card.name,
      unitPrice:
        isVatOnTop && variant.salePrice !== null
          ? withoutVat(variant.salePrice, card.vat.sale.rate)
          : variant.salePrice,
      vatRate: card.vat.sale.rate,
      unitCode: cardUnitCode(world, card.baseUnitId),
      stocked: card.trackStock,
    };
  };
  /**
   * The part lines each service line brought: of a part its card has, the first one after it that no
   * later service brought.
   */
  const broughtParts = (
    lines: readonly LineView[]
  ): ReadonlyMap<string, readonly string[]> => {
    const cardId = db.prepare(
      "SELECT product_id AS id FROM product_variant WHERE id = ?"
    );
    const cardOfLine = ({ itemType, itemId }: LineView): string | null =>
      itemType === "product.variant" && itemId !== null
        ? (cardId.get(itemId) as { id: string }).id
        : null;
    const parts = lines
      .filter((line) => line.kind === "part")
      .map((line) => ({ id: line.id, card: cardOfLine(line) }))
      .sort((one, two) => one.id.localeCompare(two.id));
    const taken = new Set<string>();
    return new Map(
      lines
        .filter((line) => line.kind === "service")
        .sort((one, two) => two.id.localeCompare(one.id))
        .map((service) => {
          const card = cardOfLine(service);
          const components =
            card === null
              ? []
              : (product.products.get(card as never) as ProductDetail)
                  .components;
          const brought = components.flatMap(({ productId }) => {
            const part = parts.find(
              (each) =>
                each.card === productId &&
                each.id > service.id &&
                !taken.has(each.id)
            );
            if (part === undefined) return [];
            taken.add(part.id);
            return [part.id];
          });
          return [service.id, brought] as const;
        })
    );
  };
  type LineInput = {
    product?: string | null | undefined;
    description?: string | undefined;
    unitPrice?: number | undefined;
    unitCode?: string | undefined;
    warehouse?: string | null | undefined;
  } & Record<string, unknown>;
  /**
   * A line's fields for the package: a card's defaults under what was given. A new part line of
   * a stocked card naming no warehouse comes out of the main one (`parts`, when it is on), and
   * so does a written part changed to such a card; a card changed to a written part leaves the
   * stock alone.
   */
  const lineFieldsOf = (
    { product: card, warehouse: givenWarehouse, ...given }: LineInput,
    isNewPart = false,
    line?: Pick<LineView, "itemId" | "warehouseId">,
    isVatOnTop = false
  ) => {
    const fromCard =
      card === undefined || card === null ? null : cardOf(card, isVatOnTop);
    const defaultWarehouse = world.registry.stock.defaultWarehouse;
    const warehouse =
      givenWarehouse === undefined &&
      line?.warehouseId == null &&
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
            unitCode: given.unitCode ?? fromCard.unitCode,
            // The same card again (another price): the line keeps the rate it was written with.
            ...(fromCard.itemId === line?.itemId
              ? {}
              : { vatRate: fromCard.vatRate }),
          }),
      ...(card === null
        ? { itemType: null, itemId: null, warehouseId: null }
        : {}),
      ...((card === null && line?.itemId !== null) ||
      (fromCard === null && isNewPart)
        ? { vatRate: world.vatRate() }
        : {}),
      ...(warehouse === undefined ? {} : { warehouseId: warehouse }),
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
  /** Section 4.2: a new line needs its unit price (given, or the card's). */
  const requirePrice = (fields: {
    unitPrice?: number | undefined;
    description?: string | undefined;
  }): void => {
    if (fields.unitPrice !== undefined) return;
    // A line has its name before its price is asked (`requireDescription`, or its card's).
    const message = world.texts.linePriceOf.replace(
      "{line}",
      fields.description as string
    );
    throw serviceError("INVALID", message, {
      fields: [{ field: "unitPrice", message }],
      details: { reason: "required" },
    });
  };

  /** The work orders another module shows (an account's open ones, an object's history). */
  const summaries = ({
    accounts,
    object,
    openOnly = false,
  }: WorkOrderSummaryQuery): readonly WorkOrderSummary[] => {
    const where = allOf([
      { sql: "w.deleted_at IS NULL", params: [] },
      inClause(
        "w.customer_account_id",
        accounts === undefined ? undefined : [...accounts]
      ),
      object === undefined
        ? { sql: "", params: [] }
        : {
            sql: "w.object_type = 'asset.object' AND w.object_id = ?",
            params: [object],
          },
      openOnly
        ? {
            sql: "w.status NOT IN ('completed', 'delivered', 'closed', 'cancelled')",
            params: [],
          }
        : { sql: "", params: [] },
    ]);
    return db
      .prepare(
        `SELECT w.id AS id, w.code AS code, w.status AS status, w.opened_on AS openedOn,
           w.completed_on AS completedOn, w.customer_account_id AS account,
           w.object_id AS object, w.complaint AS complaint, ${doneWorkSql("w")} AS workDone,
           COALESCE(t.gross, 0) AS gross
         FROM workorder_work_order w LEFT JOIN service_work_order_amount t ON t.work_order_id = w.id
         WHERE ${where.sql} ORDER BY w.opened_on DESC, w.code_key DESC LIMIT 200`
      )
      .all(...where.params) as WorkOrderSummary[];
  };

  /** Why a job asks nothing of its customer; null for one somebody else pays. */
  const freeOfCharge = (type: string): string | null =>
    type === "warranty"
      ? world.texts.freeWarranty
      : type === "contract"
        ? world.texts.freeContract
        : type === "free_revisit"
          ? world.texts.freeRevisit
          : null;
  /** The job's own money on its papers; none while nothing was done on it. */
  const paperMoney = (order: WorkOrder, gross: number) => {
    const own = money.of(order);
    const { type } = coverageOf(order.id);
    return {
      own: own.total,
      received: own.received,
      remaining: own.remaining,
      toReturn: own.toReturn,
      // With nothing paid what is left is the total itself, said once.
      isOwed: own.received > 0,
      isShared: own.total > 0 && own.total !== gross,
      note:
        own.total === 0 && order.status !== "cancelled"
          ? freeOfCharge(type)
          : null,
    };
  };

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
    const total = amounts.of(order.id);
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
      object:
        object === null
          ? null
          : { id: object.id, code: object.code, name: object.name },
      // As the screen has them: the parts, the services, the labour. One kept for its staff member
      // alone has nothing to say on paper.
      lines: workOrders
        .listLines({ workOrderId: order.id })
        .filter((line) => isOnPaper(world, line))
        .sort((a, b) => placeOf(a) - placeOf(b))
        .map((line) => ({
          description: line.description,
          quantity: line.quantity,
          unitCode: line.unitCode,
          unitPrice: line.unitPrice,
          net: line.net,
        })),
      totals: {
        before: total.before,
        discount: total.discount,
        discountName: total.discountName,
        letOff: -total.discount,
        net: total.net,
        vat: total.vat,
        gross: total.gross,
      },
      // A paper of today leaves out what is empty; a slip an earlier version kept has no such word.
      skipsEmpty: true,
      hasTexts: [order.complaint, order.finding, order.workDone].some(Boolean),
      // The VAT is written apart only where it comes on top of the prices.
      isVatOnTop: !amounts.isVatIncluded(order.id),
      money: paperMoney(order, total.gross),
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
  /** Writes what was done on the job, at its version now. */
  const setWorkDone = (orderId: string, workDone: string): void => {
    workOrders.updateWorkOrder({
      id: orderId,
      version: requiredOrder(orderId).version,
      workDone,
    });
  };

  const handwritten = operationTable(world, "workorder", {
    "workorder.type.defaults": operation({
      input: z.object({}).optional(),
      // A new work type's flow (İş emirleri › İş türleri): the sector's.
      run: () => ({ flow: world.defaultFlow }),
    }),
    // The work type a new job starts with is the sector's plain one, whatever the last jobs were: an
    // insured or a warranty job is always somebody's own choice. The only type there is, else none.
    "workorder.type.usual": operation({
      input: z.object({ from: z.enum(["intake", "call"]) }),
      run: ({ from }) => {
        const offered = db
          .prepare(
            "SELECT id, code FROM workorder_type WHERE deleted_at IS NULL AND active = 1"
          )
          .all() as { id: string; code: string }[];
        const plain = world.setting(
          from === "intake" ? "intake.workType" : "request.workType"
        );
        return {
          type:
            (
              offered.find(({ code }) => code === plain) ??
              (offered.length === 1 ? offered[0] : undefined)
            )?.id ?? null,
        };
      },
    }),
    "workorder.transition": operation({
      input: z.object({
        id,
        version,
        transition: z.enum(USER_TRANSITIONS),
        /** Why, when the user says it: a job is cancelled or opened again without a word too. */
        reason: z.string().optional(),
        /** What became of the money taken for a cancelled job, or given back of a restored one. */
        money: z.enum([...CANCEL_MONEY, ...RESTORE_MONEY]).optional(),
        accept: ACCEPT,
      }),
      write: true,
      run: ({
        id: subjectId,
        version: seen,
        transition,
        reason,
        money,
        accept,
      }) => {
        const order = requiredOrder(subjectId);
        if (transition === "restore") {
          if (order.status !== "cancelled" || order.version !== seen)
            throw serviceError("CONFLICT", world.texts.workOrderChanged, {
              details: { reason: "workOrderChanged" },
            });
          ending.restore(
            order,
            money === "refunded" || money === "kept" ? undefined : money
          );
        } else {
          const said = reason?.trim() ?? "";
          const move = (): void => {
            workflow.transition(actor(), {
              subjectType: WORK_ORDER_TYPE,
              subjectId,
              transition,
              version: seen,
              ...(said !== ""
                ? { reason: said }
                : transition === "cancel"
                  ? { reason: world.texts.jobCancelReason }
                  : transition === "reopen"
                    ? { reason: world.texts.jobReopenReason }
                    : {}),
            });
          };
          if (transition === "cancel")
            ending.cancel(
              order,
              money === "given" || money === "here" ? undefined : money,
              move,
              accept
            );
          else move();
        }
        syncParts(subjectId);
        const { status, version: now } = requiredOrder(subjectId);
        return { status, version: now };
      },
    }),
    // The job's money as the windows ask of it: taken, left, to be given back; and what was given
    // back as the job was cancelled.
    "workorder.money": operation({
      input: z.object({ workOrder: id }),
      run: ({ workOrder }) => {
        const order = requiredOrder(workOrder);
        return {
          ...money.of(order),
          refunded: ending.refunded(order),
          // What was taken for the job itself, each with its receipt.
          payments: money
            .credits(order)
            .filter(({ isOwn }) => isOwn)
            .map(({ movement, date, amount }) => ({
              id: movement,
              date,
              amount,
            })),
        };
      },
    }),
    // "Para geri ver": what was taken for the job over what it comes to, back out of where it was
    // taken into.
    "workorder.refund": operation({
      input: z.object({
        workOrder: id,
        amount: z.number().int().positive(),
        accept: ACCEPT,
      }),
      write: true,
      run: ({ workOrder, amount, accept }) => {
        const order = requiredOrder(workOrder);
        const { toReturn } = money.of(order);
        if (amount > toReturn) {
          const message = world.texts.refundTooMuch.replace(
            "{amount}",
            lira(toReturn)
          );
          throw serviceError("INVALID", message, {
            fields: [{ field: "amount", message }],
            details: { reason: "refundTooMuch", refundable: toReturn },
          });
        }
        money.refund(order, amount, money.credits(order), accept);
        return money.of(order);
      },
    }),
    // Parça bekliyor: a mark on the job, never a stage of it (engine document section 5.2).
    "workorder.partsWaiting.set": operation({
      input: z.object({ workOrder: id, waiting: z.boolean() }),
      write: true,
      run: ({ workOrder, waiting }) => {
        const { status } = requiredOrder(workOrder);
        if (waiting !== (status === "awaiting_parts"))
          if (waiting) flow.hold(workOrder, "await_parts");
          else flow.step(workOrder, "resume");
        return { waiting };
      },
    }),
    // The amount typed for work of no list, the job's one staff member and what was done.
    "workorder.labour.save": operation({
      input: z.object({
        workOrder: id,
        unitPrice: z.number().int().min(0).optional(),
        name: z.string().trim().max(200).optional(),
        employee: id.nullable().optional(),
        workDone: z.string().optional(),
      }),
      undo: "İşçilik kaydedildi",
      run: ({ workOrder, workDone, ...change }) =>
        past.change(workOrder, () => {
          requiredOrder(workOrder);
          if (workDone !== undefined) setWorkDone(workOrder, workDone);
          return { labour: labour.set(workOrder, change) };
        }),
    }),
    "workorder.labour.names": operation({
      input: z.object({}).optional(),
      run: () => labour.names(),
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
        const card =
          objectId === null ? null : objectCard(world, objectId, orderId);
        const own = meter.of(order);
        const entered = past.of(orderId);
        return {
          customer,
          address: jobAddress(world, {
            locationId: order.locationId,
            originType: order.originType,
            originId: order.originId,
            account: customer.id,
          }),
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
          // The kilometres written on this job; an object without a meter (a phone) has no label.
          meter: own === null ? null : { value: own.value, day: own.day },
          meterLabel: card?.meterLabel ?? null,
          meterUnit: card?.meterUnit ?? null,
        };
      },
    }),
    "workorder.line.list": operation({
      input: z.object({ workOrder: id }),
      run: ({ workOrder }) => {
        const order = requiredOrder(workOrder);
        // A part line names its card too: its name opens the part page (TASARIM §6, engine 8.1).
        const productOf = db.prepare(
          `SELECT p.id AS id, p.tracking AS tracking
             FROM product_variant v JOIN product_product p ON p.id = v.product_id
            WHERE v.id = ?`
        );
        const listed = workOrders.listLines({
          workOrderId: workOrder,
        }) as readonly LineView[];
        const included = packages().included(listed.map((line) => line.id));
        const amount = amounts.of(workOrder);
        const brought = broughtParts(listed);
        return {
          lines: listed.map((line) => {
            // A variant row is never removed, its card only marked.
            const card =
              line.itemType === "product.variant" && line.itemId !== null
                ? (productOf.get(line.itemId) as {
                    id: string;
                    tracking: string;
                  })
                : null;
            return {
              ...line,
              // What its montaj paketi includes of a part line (`Qty4`); null for a line of none.
              included: included.get(line.id) ?? null,
              // The part lines that came with a service, asked about when it is removed.
              brought: brought.get(line.id) ?? [],
              productId: card?.id ?? null,
              isSerial: card?.tracking === "serial",
              // A row its coverage does not take, on a job another pays for.
              isCustomerPaid:
                !line.coverageIncluded && coverageOf(workOrder).type !== "paid",
            };
          }),
          // Where a part can leave from; the kept goods' own store gives none.
          warehouses: stock.warehouses
            .list()
            .filter((row) => row.code !== "EMANET")
            .map((row) => ({ id: row.id as string, name: row.name })),
          // Whether the prices have their VAT in them ("KDV dahil"), and what the job comes to: its
          // lines as they are typed, what the customer is let off, the VAT, the whole.
          isVatIncluded: amounts.isVatIncluded(workOrder),
          // The rate of a row of no card.
          vatRate: world.vatRate(),
          amount,
          // The discount as it was typed: a percent, or what it comes to.
          discount: typedDiscount(
            amounts.discountOf(workOrder),
            amount.discount
          ),
          // What was taken of it, what is left and what is to be given back.
          money: money.of(order),
        };
      },
    }),
    "workorder.line.add": operation({
      input: z.object({
        workOrder: id,
        ...LINE_FIELDS,
        /** A part, or a service written by hand: one of no list. */
        kind: z.enum(["part", "service"]).default("part"),
        quantity: z.number().int().positive(),
      }),
      undo: "Satır eklendi",
      run: ({ workOrder, quantity, kind, ...input }) =>
        past.change(workOrder, () => {
          const fields = lineFieldsOf(
            input,
            true,
            undefined,
            !amounts.isVatIncluded(workOrder)
          );
          requireDescription(fields.description);
          requirePrice(fields);
          const added = workOrders.addLine({
            ...fields,
            workOrderId: workOrder,
            kind,
            quantity,
            unitCode: fields.unitCode ?? PIECE_CODE,
            ...(kind === "service"
              ? { employeeId: labour.employeeOf(workOrder) }
              : {}),
          } as never).id;
          syncParts(workOrder);
          return added;
        }),
    }),
    // ux/oto-servis.md 1.11: a service picked on a job is a line by its own name and price, and each
    // of its parts comes as a line, too (its sale price, the service's quantity, "Stoktan düş"); a
    // part gone since is skipped and named, one short of stock is named. What the card says of the
    // work done joins the job's; its name does not, the line has it.
    "workorder.line.addService": operation({
      input: z.object({
        workOrder: id,
        service: id,
        /** The service's price when the user changed it (`Price4`). */
        price: z.number().int().min(0).optional(),
        /** Its words on this job (a quote's); the card's name unless said. */
        description: z.string().optional(),
        /** How many of it (`Qty4`, one unless said); its parts come for whole ones. */
        quantity: z.number().int().positive().optional(),
      }),
      undo: "Hizmet eklendi",
      run: ({
        workOrder,
        service: serviceId,
        price,
        description,
        quantity = ONE,
      }) =>
        past.change(workOrder, () => {
          const card = product.products.get(serviceId as never);
          if (card === null || card.kind !== "service")
            notFound(world, "service", "serviceNotFound");
          const service = card as NonNullable<typeof card>;
          const order = requiredOrder(workOrder);
          const isModelPrice = service.codes.some(
            ({ kind }) => kind === MODEL_CODE_KIND
          );
          const fields = lineFieldsOf(
            {
              product: serviceId,
              description,
              ...(price === undefined ? {} : { unitPrice: price }),
            },
            true,
            undefined,
            !amounts.isVatIncluded(workOrder)
          );
          const line = workOrders.addLine({
            ...fields,
            workOrderId: workOrder,
            kind: "service",
            quantity,
            unitCode: PIECE_CODE,
            employeeId: labour.employeeOf(workOrder),
            // A model price's quality class (its support period's class).
            partClass: service.qualityClass,
          } as never).id;
          requireDescription(fields.description);
          const words = service.description.trim();
          if (words !== "" && words !== service.name.trim())
            setWorkDone(
              workOrder,
              [order.workDone.trim(), words].filter(Boolean).join("\n")
            );
          const units = quantity / ONE;
          const parts: string[] = [];
          const skipped: string[] = [];
          // A montaj paketi's price includes its parts: they come at no price, kept with what it
          // includes (`packages.ts`).
          const isPackage = packages().isPackage(serviceId);
          const included: { line: string; part: string; included: number }[] =
            [];
          for (const component of Number.isInteger(units)
            ? service.components
            : []) {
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
                      description: `${part.name} ${isModelPrice ? world.texts.priceIncluded : world.texts.packageIncluded}`,
                      unitPrice: 0,
                    }
                  : {}),
              },
              true,
              undefined,
              !amounts.isVatIncluded(workOrder)
            );
            requirePrice(partFields);
            const partLine = workOrders.addLine({
              ...partFields,
              workOrderId: workOrder,
              kind: "part",
              quantity: component.quantity * units,
            } as never).id;
            parts.push(partLine);
            included.push({
              line: partLine,
              part: component.productId,
              included: component.quantity * units,
            });
          }
          if (isPackage)
            packages().added({
              workOrder,
              package: serviceId,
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
          return { line, parts, skipped, short };
        }),
    }),
    // İşi planla's hours (ux/oto-servis.md 1.11): the hours of the services picked on the job.
    "workorder.serviceHours": operation({
      input: z.object({ workOrder: id }),
      run: ({ workOrder }) =>
        (
          db
            .prepare(
              `SELECT SUM(CASE WHEN l.unit_code = 'HUR' THEN l.quantity
                                 ELSE p.work_hours * l.quantity END) / ${String(ONE)}.0 AS hours FROM workorder_line l
                 JOIN product_variant v ON v.id = l.item_id
                 JOIN product_product p ON p.id = v.product_id
                WHERE l.work_order_id = ? AND l.kind = 'service' AND l.deleted_at IS NULL`
            )
            .get(workOrder) as { hours: number | null }
        ).hours,
    }),
    "workorder.line.update": operation({
      input: z.object({
        id,
        version,
        ...LINE_FIELDS,
        /** Null: a part of no card, as it is written. */
        product: id.nullable().optional(),
      }),
      undo: "Satır değiştirildi",
      run: ({ id: lineId, version: seen, ...input }) =>
        past.change(orderOfLine(lineId), () => {
          const listed = workOrders.listLines({
            workOrderId: orderOfLine(lineId),
          }) as readonly LineView[];
          const before = listed.find((line) => line.id === lineId);
          const fields = lineFieldsOf(
            input,
            false,
            before,
            !amounts.isVatIncluded(orderOfLine(lineId))
          );
          if (fields.description !== undefined)
            requireDescription(fields.description);
          const updated = workOrders.updateLine({
            ...fields,
            id: lineId,
            version: seen,
          } as never);
          if (before !== undefined && updated.quantity !== before.quantity)
            packages().scaled(
              broughtParts(listed).get(lineId) ?? [],
              before.quantity,
              updated.quantity
            );
          syncParts(updated.workOrderId);
          return updated.version;
        }),
    }),
    "workorder.line.remove": operation({
      input: ref.extend({
        /** The parts that came with the service go with it. */
        withParts: z.boolean().optional(),
      }),
      undo: "Satır silindi",
      run: ({ withParts = false, ...item }) =>
        past.change(orderOfLine(item.id), () => {
          const orderId = orderOfLine(item.id);
          const listed = workOrders.listLines({
            workOrderId: orderId,
          }) as readonly LineView[];
          const brought = broughtParts(listed).get(item.id) ?? [];
          // A package's price is its parts' too: they go with it.
          const parts =
            withParts || packages().included(brought).size > 0 ? brought : [];
          for (const line of [
            item,
            ...listed.filter(({ id: lineId }) => parts.includes(lineId)),
          ]) {
            // What it went over its package by goes with it.
            packages().removing(line.id);
            workOrders.removeLine({ id: line.id, version: line.version });
          }
          syncParts(orderId);
          // domain-work-order tells no event of a removed line: the debt is set again here.
          world.registry.settle.order?.(orderId);
          return {};
        }),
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
      run: ({ source, ...input }) => {
        const opened = workOrders.createFreeRevisit({
          sourceId: source,
          ...input,
        }).id;
        flow.begin(opened);
        return opened;
      },
    }),
    "workorder.timeline": operation({
      input: z.object({ id }),
      run: ({ id: subjectId }) => {
        const { typeId } = requiredOrder(subjectId);
        const steps = workflow.history(actor(), {
          subjectType: WORK_ORDER_TYPE,
          subjectId,
        });
        // A job brought back goes through its steps again, each at its own moment: told once.
        const isAgain = (row: (typeof steps)[number]): boolean => {
          const back = steps
            .slice(0, steps.indexOf(row))
            .findLast(({ transition }) =>
              ["restore", "restore_open"].includes(transition ?? "")
            );
          return back !== undefined && row.occurredAt < back.occurredAt;
        };
        // The words the engine itself writes for a step taken without a reason say nothing.
        const ownWords: readonly string[] = [
          world.texts.jobCancelReason,
          world.texts.jobReopenReason,
        ];
        // The steps the engine takes itself are not told: a workshop's job is under way as it is
        // opened, a field job is open until it is done, and what ends a job is its handing over.
        const isUnseen = (row: (typeof steps)[number]) =>
          isAgain(row) ||
          row.transition === "complete" ||
          row.transition === "close" ||
          (workOrders.getType({ id: typeId })?.workshop === true
            ? row.toState === "open"
            : row.transition === "start");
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
          startedAt: first("start"),
          completedAt: first("complete"),
          deliveredAt: first("deliver"),
          history: history
            .filter((row) => !isUnseen(row))
            .map((row) => ({
              transition: row.transition,
              from: row.fromState,
              to: row.toState,
              at: row.occurredAt,
              actor: row.actorId,
              reason: ownWords.includes(row.reason) ? null : row.reason,
            })),
        };
      },
    }),
  });

  return {
    ...typeOps,
    ...orderOps,
    ...handwritten,
    ...jobChangeOperations(world),
    ...viewsOperations(world),
  };
};

export { workorderOperations };
