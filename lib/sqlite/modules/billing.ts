import { formatLira } from "@handijitcom/tr";
import {
  commercialDocumentPrintData,
  commercialDocumentTemplates,
} from "@handijitcom/domain-commercial-document";
import type {
  CommercialDocument,
  LineInput,
  Series,
} from "@handijitcom/domain-commercial-document";
import {
  receiptPrintData,
  sessionPrintData,
  TREASURY_RECORD_TYPES,
  treasuryTemplates,
} from "@handijitcom/domain-treasury";
import type {
  Account as Till,
  TreasuryAccountId,
} from "@handijitcom/domain-treasury";
import { isCounted, WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";
import type {
  WorkOrder,
  WorkOrderCoverage,
} from "@handijitcom/domain-work-order";
import type {
  RecordServiceRow,
  RecordServiceSave,
} from "@handijitcom/engine-kit";
import {
  DOCUMENT_SERIES,
  INVOICE,
  serviceError,
  TILL,
} from "@handijitcom/engine-service-and-work-order";
import { defineReport } from "@handijitcom/report";
import type { FilterValues } from "@handijitcom/report";
import {
  reportPrintData,
  reportTemplate,
  toReportDocument,
} from "@handijitcom/report/print";
import { readReport } from "@handijitcom/report/sqlite";
import { toReportTables } from "@handijitcom/report";
import { z } from "zod";

import {
  DOCUMENT_TYPE,
  documentRecordOps,
  documentRow,
  ensureSeries,
  requiredDocument,
} from "../documents";
import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import { splitPayers } from "../payer-split";
import type { DraftPlan, PlanLine } from "../payer-split";
import { fieldOf, textOf } from "../values";
import { shownCode } from "../object-card";
import { localized, OBJECT, OBJECT_CODE, reportWords } from "./reports";
import { notFound } from "../world";
import type { ServiceWorld } from "../world";

const id = z.string().min(1);
const version = z.number().int().min(1);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const kurus = z.number().int().min(0);

/** The invoice type of domain-commercial-document the module issues. */
const SALES_INVOICE = "sales_invoice";
/** A work order line's polymorphic type: an invoice line's origin. */
const LINE_TYPE = "workorder.line";
/** The work order states an invoice is made in (owner's decision, 13 Dec 2026). */
const INVOICED_STATES = ["completed", "delivered", "closed"] as const;

/** The payment methods a collection takes (section 5.2: nakit, kart, havale). */
const COLLECT_METHODS = ["cash", "card", "wire_transfer"] as const;

/** The till money goes to or from when none is named: the first active one, made once. */
const defaultTill = (world: ServiceWorld): TreasuryAccountId => {
  const { treasury } = world.services;
  return (
    treasury.listAccounts({ kind: "cash" })[0] ??
    treasury.createAccount({ kind: "cash", name: "Kasa" })
  ).id;
};

/** A till by its id (default the first active one), else `NOT_FOUND` on `till`. */
const tillAccount = (
  world: ServiceWorld,
  till: string | undefined
): TreasuryAccountId => {
  if (till === undefined) return defaultTill(world);
  const account = world.services.treasury
    .listAccounts({ kind: "cash", includeInactive: true })
    .find((known) => known.id === till);
  if (account === undefined)
    throw serviceError("NOT_FOUND", world.texts.tillUnknown, {
      fields: [{ field: "till", message: world.texts.tillUnknown }],
      details: { reason: "tillNotFound" },
    });
  return account.id;
};

/**
 * The account money goes to or comes out of by how it is paid (billing's and personnel's one
 * helper): cash is the till's, always in its open session (one is opened at what the till holds
 * when none is: cash moved while it was closed would be counted again as a difference at the
 * next count); a card is the POS's and a transfer the single "Banka" account's, each made once,
 * never the till's cash. The program does not know what the bank holds (it sees only the
 * transfers it books), so the bank may go below zero: a staff salary paid by transfer is not
 * refused for a balance the program cannot see.
 */
const moneyAccount = (
  world: ServiceWorld,
  method: (typeof COLLECT_METHODS)[number],
  till?: string
): TreasuryAccountId => {
  const { treasury } = world.services;
  if (method === "cash") {
    const account = tillAccount(world, till);
    if (treasury.currentSession(account) === null)
      treasury.openSession({ accountId: account, date: world.today() });
    return account;
  }
  if (method === "card")
    return (
      treasury.listAccounts({ kind: "pos" })[0] ??
      treasury.createAccount({ kind: "pos", name: world.texts.posAccount })
    ).id;
  const bank =
    treasury.listAccounts({ kind: "bank" })[0] ??
    treasury.createAccount({
      kind: "bank",
      name: world.texts.bankAccount,
      allowNegative: true,
    });
  return (
    bank.allowNegative
      ? bank
      : treasury.updateAccount(bank.id, bank.version, { allowNegative: true })
  ).id;
};

/** An amount in kuruş as the screens and documents write it ("1.388,00 TL", audit N24). */
const tl = (kurus: number): string =>
  `${formatLira(kurus as never, { symbol: false })} TL`;

/** A day as the printouts write it (`12.11.2026`). */
const dayText = (value: string): string => value.split("-").reverse().join(".");

/**
 * Filo dönem raporu (`period-report`, section 6.4): an account's completed work orders of a
 * period, as the payer (a fleet's parent, an insurer) or as the customer (a company), one row a
 * work order by its vehicle: `report`'s definition, printed with its layout and written to Excel.
 */
const PERIOD_REPORT = defineReport({
  id: "service.period-report",
  title: "Dönem servis dökümü",
  source: (values: FilterValues) => ({
    sql: `SELECT w.id AS id, COALESCE(service_object_code(o.id, o.code), '') AS object_code, COALESCE(o.name, '') AS object_name,
        w.code AS code, w.completed_on AS completed_on, t.name AS type_name,
        w.work_done AS work_done, tot.labour_net AS labour_net, tot.part_net AS part_net,
        tot.net AS net, tot.vat AS vat, tot.gross AS gross
      FROM workorder_work_order w
      JOIN workorder_type t ON t.id = w.type_id
      JOIN workorder_total tot ON tot.work_order_id = w.id
      LEFT JOIN workorder_coverage c ON c.work_order_id = w.id AND c.deleted_at IS NULL
      LEFT JOIN asset_object o ON o.id = w.object_id
      WHERE w.deleted_at IS NULL AND w.status IN ('completed', 'delivered', 'closed')
        AND (w.customer_account_id = ? OR c.payer_account_id = ?)
        AND w.completed_on BETWEEN ? AND ?`,
    params: [
      values.account as string,
      values.account as string,
      values.from as string,
      values.to as string,
    ],
  }),
  rowKey: "id",
  columns: [
    { key: "object_code", label: OBJECT_CODE, kind: "code", sort: true },
    { key: "object_name", label: OBJECT, kind: "text" },
    { key: "code", label: "İş emri", kind: "code", sort: true },
    { key: "completed_on", label: "Tamamlanma", kind: "date", sort: true },
    { key: "type_name", label: "Tür", kind: "text" },
    { key: "work_done", label: "Yapılan işlem", kind: "text", width: 40 },
    { key: "labour_net", label: "İşçilik", kind: "money", total: "sum" },
    { key: "part_net", label: "Parça", kind: "money", total: "sum" },
    { key: "net", label: "Matrah", kind: "money", total: "sum" },
    { key: "vat", label: "KDV", kind: "money", total: "sum" },
    { key: "gross", label: "Toplam", kind: "money", total: "sum" },
  ],
  filters: [
    { key: "account", label: "Hesap", type: "text" },
    { key: "from", label: "İlk gün", type: "date" },
    { key: "to", label: "Son gün", type: "date" },
  ],
  sort: { key: "object_code", direction: "asc" },
});

/**
 * The billing module (`billing`, section 5.2): the invoices of a work order split by its
 * coverage (the payer split, K-1), a fleet's or a company's period invoice, the issue
 * (domain-commercial-document's `finalize`, posted to domain-party's ledger), collections and
 * deposits (domain-treasury's movements posted to the same ledger, allocated to an invoice), the
 * till's cash session and its close, the day end; the series and tills of Settings; the
 * `invoice`, `receipt`, `period-report` and `cash-close` printouts.
 *
 * Owner's decision (13 Dec 2026): the invoice series' prefix `SFT` and the till "Kasa" are
 * presets made at the first start; Settings edits them.
 */
const billingOperations = (world: ServiceWorld): ModuleOps => {
  const { documents, treasury, workOrders, party } = world.services;
  // The period report names the object in the sector's words ("Plaka", "Araç"; audit E25).
  const periodReportOf = (): typeof PERIOD_REPORT =>
    localized(PERIOD_REPORT, reportWords(world));
  const db = world.engine.context.db;

  if (world.isModuleOn("billing"))
    ensureSeries(world, {
      prefix: "SFT",
      name: "Satış faturası",
      type: SALES_INVOICE,
    });
  if (world.isModuleOn("billing")) defaultTill(world);
  const tillOf = (till: string | undefined): TreasuryAccountId =>
    tillAccount(world, till);
  const accountFor = (
    method: (typeof COLLECT_METHODS)[number],
    till: string | undefined
  ): TreasuryAccountId => moneyAccount(world, method, till);

  const requiredInvoice = (invoiceId: string): CommercialDocument =>
    requiredDocument(world, invoiceId, SALES_INVOICE, {
      message: world.texts.notInvoice,
      reason: "notInvoice",
      missing: ["invoice", "invoiceNotFound"],
    });
  const requiredOrder = (orderId: string): WorkOrder =>
    workOrders.getWorkOrder({ id: orderId }) ??
    notFound(world, "workOrder", "workOrderNotFound");

  // --- Records: invoices, series, tills --------------------------------------------------------
  const invoiceOps = documentRecordOps(world, {
    definition: INVOICE as never,
    type: SALES_INVOICE,
    origin: WORK_ORDER_TYPE,
    row: documentRow((invoice) => ({
      due_date: invoice.dueDate,
      work_order:
        invoice.origin?.type === WORK_ORDER_TYPE ? invoice.origin.id : null,
      open_amount: invoice.openAmount,
    })),
    header: (value) => ({
      date: value("date"),
      dueDate: value("due_date"),
      note: value("note"),
    }),
  });

  const seriesRow = (series: Series): RecordServiceRow => ({
    id: series.id,
    version: series.version,
    deleted_at: null,
    prefix: series.prefix,
    name: series.name,
    document_type: series.documentType,
    is_default: series.isDefault,
    is_active: series.isActive,
  });
  const allSeries = (): Series[] =>
    ["sales_invoice", "purchase_order", "purchase_dispatch"].flatMap((type) =>
      documents.series.list({ documentType: type })
    );
  const seriesOps = world.bridge(DOCUMENT_SERIES as never, {
    list: ({ offset, limit }) => {
      const rows = allSeries().map(seriesRow);
      return { rows: rows.slice(offset, offset + limit), total: rows.length };
    },
    get: (seriesId) => {
      const series = documents.series.get(seriesId);
      return series === null ? null : seriesRow(series);
    },
    save: (
      { values, version: stored }: RecordServiceSave,
      previous: RecordServiceRow | null
    ) => {
      const value = fieldOf(values, previous);
      const fields = {
        prefix: textOf(value("prefix")),
        name: textOf(value("name")),
        isDefault: value("is_default") === true,
        isActive: value("is_active") !== false,
      };
      if (previous === null)
        return documents.series.create({
          ...fields,
          documentType: textOf(value("document_type")),
        }).id;
      if (value("document_type") !== previous.document_type)
        throw serviceError("INVALID", world.texts.seriesTypeFixed, {
          fields: [
            {
              field: "document_type",
              message: world.texts.seriesTypeFixed,
            },
          ],
          details: { reason: "seriesTypeFixed" },
        });
      return documents.series.update(previous.id, stored as number, fields).id;
    },
    remove: ({ id: seriesId, version: stored }) => {
      documents.series.remove(seriesId, stored);
    },
  });

  const tillRow = (till: Till): RecordServiceRow => ({
    id: till.id,
    version: till.version,
    created_at: till.createdAt,
    updated_at: till.updatedAt,
    deleted_at: null,
    name: till.name,
    code: till.code,
    is_active: till.isActive,
    balance: till.balance,
  });
  const tills = (): Till[] =>
    treasury.listAccounts({ kind: "cash", includeInactive: true });
  const tillOps = world.bridge(TILL as never, {
    list: ({ search, offset, limit }) => {
      const words = search.toLocaleLowerCase("tr");
      const rows = tills()
        .filter((till) => till.name.toLocaleLowerCase("tr").includes(words))
        .map(tillRow);
      return { rows: rows.slice(offset, offset + limit), total: rows.length };
    },
    get: (tillId) => {
      const till = tills().find((known) => known.id === tillId);
      return till === undefined ? null : tillRow(till);
    },
    save: (
      { values, version: stored }: RecordServiceSave,
      previous: RecordServiceRow | null
    ) => {
      const value = fieldOf(values, previous);
      const fields = {
        name: textOf(value("name")),
        code: (value("code") ?? null) as string | null,
      };
      if (previous === null)
        return treasury.createAccount({ kind: "cash", ...fields }).id;
      const changed = treasury.updateAccount(
        previous.id as TreasuryAccountId,
        stored as number,
        fields
      );
      const active = value("is_active") !== false;
      return active === changed.isActive
        ? changed.id
        : treasury.setAccountActive(changed.id, changed.version, active).id;
    },
    // A till keeps its history: it is made passive, never removed (domain-treasury).
    remove: ({ id: tillId, version: stored }) => {
      treasury.setAccountActive(tillId as TreasuryAccountId, stored, false);
    },
  });

  // --- Printouts -------------------------------------------------------------------------------
  const receiptTemplates = treasuryTemplates();
  const reportOf = (
    account: string,
    params: Readonly<Record<string, unknown>>
  ) => {
    const values = {
      account,
      from: params.from,
      to: params.to,
    } as FilterValues;
    return {
      values,
      reading: readReport(
        db,
        PERIOD_REPORT,
        { filters: values },
        {
          timeZone: world.timeZone,
        }
      ),
    };
  };
  if (world.isModuleOn("billing")) {
    world.registry.tiles.push({
      id: "billing.collected",
      module: "billing",
      place: "figure",
      order: 20,
      title: "Bugünkü tahsilat",
      restricted: "service.billing.read",
      kind: "value",
      source: (values) => ({
        sql: `SELECT COALESCE(SUM(amount), 0) AS amount FROM treasury_movement
               WHERE deleted_at IS NULL AND kind = 'collection' AND reversed_by IS NULL
                 AND reversal_of IS NULL AND date = ?`,
        params: [values.today as string],
      }),
      columns: [{ key: "amount", label: "Tutar", kind: "money" }],
      link: "cash-close",
    });
    world.registry.outputs.set("receipt", {
      code: "receipt",
      module: "billing",
      layouts: {
        "A5-landscape": receiptTemplates.receipt,
        "receipt-80": receiptTemplates.receiptRoll,
      },
      data: (movementId, company) => {
        const printed = receiptPrintData(
          treasury.receiptData(movementId as never),
          { company }
        );
        // The receipt names what it was paid for and who signs it (audit E30).
        const reference = receiptReference(movementId);
        return {
          ...printed,
          documentRef: reference ?? printed.documentRef,
          firstSign: world.texts.receiptPayer,
          secondSign: world.texts.receiptCollector,
        };
      },
    });
    world.registry.outputs.set("invoice", {
      code: "invoice",
      module: "billing",
      layouts: { A4: commercialDocumentTemplates().invoice },
      data: (invoiceId, company) =>
        commercialDocumentPrintData(requiredInvoice(invoiceId), { company }),
    });
    world.registry.outputs.set("cash-close", {
      code: "cash-close",
      module: "billing",
      layouts: {
        A4: receiptTemplates.closing,
        "receipt-80": receiptTemplates.closingRoll,
      },
      data: (sessionId, company) =>
        sessionPrintData(treasury.sessionSummary(sessionId as never), {
          company,
        }),
    });
    world.registry.outputs.set("period-report", {
      code: "period-report",
      module: "billing",
      layouts: { "A4-landscape": reportTemplate() },
      data: (account, company, params) => {
        const { values, reading } = reportOf(account, params);
        return reportPrintData(
          toReportDocument(periodReportOf(), {
            rows: [...reading.pages()].flat(),
            total: reading.total,
            totals: reading.totals,
            filters: { values },
            company,
            printedAt: world.engine.context.now(),
          })
        );
      },
      excel: (account, params) => {
        const { reading } = reportOf(account, params);
        return {
          fileName: `donem-dokumu-${String(params.from)}-${String(params.to)}.xlsx`,
          tables: toReportTables(periodReportOf(), reading, {
            format: "xlsx",
            timeZone: world.timeZone,
          }),
        };
      },
    });
  }

  /**
   * What a collection or a deposit was taken for, as its receipt names it: the invoice's number,
   * its work order and the object ("SFT… · İş emri IE000041 · 34 ABC 123"); null for one that
   * names neither.
   */
  const receiptReference = (movementId: string): string | null => {
    const movement = treasury.getMovement(movementId as never);
    const invoice =
      movement.sourceType === DOCUMENT_TYPE
        ? requiredInvoice(movement.sourceId as string)
        : null;
    const orderId =
      movement.sourceType === WORK_ORDER_TYPE
        ? movement.sourceId
        : invoice?.origin?.type === WORK_ORDER_TYPE
          ? invoice.origin.id
          : null;
    const order =
      orderId === null ? null : workOrders.getWorkOrder({ id: orderId });
    const parts = [
      invoice?.number ?? null,
      order === null ? null : `${world.term("workOrder")} ${order.code}`,
      order === null || order.objectId === null
        ? null
        : shownCode(
            world,
            order.objectId,
            (
              world.services.asset.objects.get(order.objectId) as {
                code: string;
              }
            ).code
          ),
    ].filter((part): part is string => part !== null);
    return parts.length === 0 ? null : parts.join(" · ");
  };

  // --- The payer split -------------------------------------------------------------------------
  /** A work order line's card on the invoice: the item and its code (a part's, a service's). */
  const itemOf = (
    lineId: string
  ): { item?: { type: string; id: string }; itemCode?: string } => {
    const card = db
      .prepare(
        `SELECT l.item_id AS id, p.code AS code FROM workorder_line l
         JOIN product_variant v ON v.id = l.item_id AND l.item_type = 'product.variant'
         JOIN product_product p ON p.id = v.product_id WHERE l.id = ?`
      )
      .get(lineId) as { id: string; code: string } | undefined;
    return card === undefined
      ? {}
      : { item: { type: "product.variant", id: card.id }, itemCode: card.code };
  };
  /** The invoice's note: the work order and its object ("İş emri IE000041 · Araç: 34 ABC 123"). */
  const orderNote = (order: WorkOrder): string => {
    const object =
      order.objectId === null
        ? null
        : // An order names a live object (its record's reference).
          (world.services.asset.objects.get(order.objectId) as NonNullable<
            ReturnType<typeof world.services.asset.objects.get>
          >);
    return [
      `${world.term("workOrder")} ${order.code}`,
      object === null
        ? null
        : `${world.term("object")}: ${shownCode(world, object.id, object.code)}${
            object.name === "" || object.name === object.code
              ? ""
              : ` (${object.name})`
          }`,
    ]
      .filter((part): part is string => part !== null)
      .join(" · ");
  };
  /** A planned line as an invoice line; a share's description names the order. */
  const invoiceLine = (order: WorkOrder, line: PlanLine): LineInput =>
    line.kind === "line"
      ? {
          ...itemOf(line.line.id),
          description: line.line.description,
          quantity: line.line.quantity as never,
          unitCode: line.line.unitCode,
          unitPrice: line.line.unitPrice as never,
          discountRates:
            line.line.discountRate === 0
              ? []
              : [line.line.discountRate as never],
          vatRate: line.line.vatRate as never,
          origin: { type: LINE_TYPE, id: line.line.id },
        }
      : {
          description: (line.share === "covered"
            ? world.texts.coveredLines
            : line.share === "deductible"
              ? world.texts.deductibleRest
              : world.texts.capRest
          ).replace("{code}", order.code),
          quantity: 10_000 as never,
          unitCode: "C62",
          // One unit at the share: Price4 is the kuruş amount × 100.
          unitPrice: (line.amount * 100) as never,
          vatRate: line.vatRate as never,
          origin: { type: WORK_ORDER_TYPE, id: order.id },
        };
  /** The drafts of a work order by its coverage, each with the account it is issued to. */
  const plansOf = (
    order: WorkOrder
  ): { account: string; plan: DraftPlan }[] => {
    // Every order the engine opens has its coverage (its record requires the type).
    const coverage = workOrders.getCoverage({
      workOrderId: order.id,
    }) as WorkOrderCoverage;
    const lines = workOrders
      .listLines({ workOrderId: order.id })
      .filter((line) => isCounted(line.approvalStatus));
    return splitPayers(coverage, lines).map((plan) => ({
      account:
        plan.payer === "payer"
          ? (coverage.payerAccountId as string)
          : (order.customerAccountId as string),
      plan,
    }));
  };
  /** Whether the account has a live invoice of the order already. */
  const isInvoiced = (orderId: string, account: string): boolean =>
    documents
      .list({
        types: [SALES_INVOICE],
        origin: { type: WORK_ORDER_TYPE, id: orderId },
        accountId: account,
      })
      .rows.some(
        (invoice) =>
          invoice.status !== "cancelled" && invoice.status !== "rejected"
      );

  // --- Deposits --------------------------------------------------------------------------------
  /** A deposit (`down_payment`) with what is left of it to apply. */
  const depositOf = (movementId: string) => {
    const movement = treasury.getMovement(movementId as never);
    if (movement.kind !== "down_payment")
      throw serviceError("WRONG_STATUS", world.texts.notDeposit, {
        details: { reason: "notDeposit" },
      });
    const posting = party.ledger.findBySource(
      TREASURY_RECORD_TYPES.movement,
      movement.id
    );
    // A deposit always posts to its account's ledger (domain-treasury's `down_payment`).
    return {
      movement,
      posting,
      open: (posting as { openAmount: number }).openAmount,
    };
  };

  const handwritten = operationTable(world, "billing", {
    "billing.invoice.fromWorkOrder": operation({
      input: z.object({ workOrder: id }),
      undo: "Fatura taslağı hazırlandı",
      run: ({ workOrder: orderId }) => {
        const order = requiredOrder(orderId);
        // Owner's decision (13 Dec 2026): only a completed (delivered, closed) work order is
        // invoiced, its lines no longer changing; a deposit is taken before (`billing.deposit`).
        if (!(INVOICED_STATES as readonly string[]).includes(order.status))
          throw serviceError("WRONG_STATUS", world.texts.invoiceNotCompleted, {
            details: { reason: "notCompleted" },
          });
        const plans = plansOf(order);
        const open = plans.filter(
          ({ account }) => !isInvoiced(order.id, account)
        );
        // A fleet's part already on its period invoice leaves the owner's draft only.
        if (open.length === 0 && plans.length > 0)
          throw serviceError("CONFLICT", world.texts.invoiceExists, {
            details: { reason: "invoiceExists" },
          });
        return open.map(
          ({ account, plan }) =>
            documents.createDraft({
              type: SALES_INVOICE,
              date: world.today(),
              accountId: account,
              origin: { type: WORK_ORDER_TYPE, id: order.id },
              note: orderNote(order),
              lines: plan.lines.map((line) => invoiceLine(order, line)),
            }).id
        );
      },
    }),
    "billing.invoice.periodic": operation({
      input: z.object({ account: id, from: day, to: day }),
      undo: "Dönem faturası taslağı hazırlandı",
      run: ({ account, from, to }) => {
        if (from > to)
          throw serviceError("INVALID", world.texts.periodDays, {
            fields: [{ field: "to", message: world.texts.periodDays }],
            details: { reason: "periodDays" },
          });
        if (party.accounts.get(account) === null)
          notFound(world, "account", "accountNotFound");
        const orders = db
          .prepare(
            `SELECT DISTINCT w.id AS id FROM workorder_work_order w
             LEFT JOIN workorder_coverage c ON c.work_order_id = w.id AND c.deleted_at IS NULL
             WHERE w.deleted_at IS NULL AND w.status IN ('completed', 'delivered', 'closed')
               AND (w.customer_account_id = ? OR c.payer_account_id = ?)
               AND w.completed_on BETWEEN ? AND ?
             ORDER BY w.completed_on, w.code_key`
          )
          .all(account, account, from, to) as { id: string }[];
        // Each order's lines owed by this account, carried with the order as their origin.
        const lines = orders.flatMap(({ id: orderId }) => {
          const order = requiredOrder(orderId);
          if (isInvoiced(order.id, account)) return [];
          return plansOf(order)
            .filter((plan) => plan.account === account)
            .flatMap(({ plan }) =>
              plan.lines.map((line) => {
                const printed = invoiceLine(order, line);
                return {
                  ...printed,
                  description:
                    line.kind === "line"
                      ? `${order.code} · ${printed.description as string}`
                      : printed.description,
                  origin: { type: WORK_ORDER_TYPE, id: order.id },
                };
              })
            );
        });
        if (lines.length === 0) return [];
        return [
          documents.createDraft({
            type: SALES_INVOICE,
            date: world.today(),
            accountId: account,
            note: world.texts.periodNote
              .replace("{from}", dayText(from))
              .replace("{to}", dayText(to)),
            lines,
          }).id,
        ];
      },
    }),
    "billing.invoice.issue": operation({
      input: z.object({
        invoices: z.array(z.object({ id, version })).min(1),
      }),
      write: true,
      run: ({ invoices }) =>
        invoices.map((draft) => {
          requiredInvoice(draft.id);
          const invoice = documents.finalize(draft.id, draft.version);
          return {
            id: invoice.id,
            number: invoice.number,
            payable: invoice.totals.payable,
          };
        }),
    }),
    "billing.payment.collect": operation({
      input: z.object({
        account: id.optional(),
        invoice: id.optional(),
        amount: z.number().int().positive(),
        method: z.enum(COLLECT_METHODS),
        till: id.optional(),
        description: z.string().optional(),
      }),
      write: true,
      run: ({
        account,
        invoice: invoiceId,
        amount,
        method,
        till,
        description,
      }) => {
        const invoice =
          invoiceId === undefined ? null : requiredInvoice(invoiceId);
        const accountId = invoice?.accountId ?? account;
        if (accountId === undefined || accountId === null)
          throw serviceError("INVALID", world.texts.collectAccount, {
            fields: [{ field: "account", message: world.texts.collectAccount }],
            details: { reason: "accountRequired" },
          });
        const movement = treasury.recordMovement({
          accountId: accountFor(method, till),
          kind: "collection",
          amount: amount as never,
          date: world.today(),
          method,
          partyAccountId: accountId as never,
          ...(invoice === null
            ? {}
            : { sourceType: DOCUMENT_TYPE, sourceId: invoice.id }),
          ...(description === undefined ? {} : { description }),
        });
        // domain-treasury posted the collection to the account's ledger in this transaction.
        const posted = party.ledger.findBySource(
          TREASURY_RECORD_TYPES.movement,
          movement.id
        ) as NonNullable<ReturnType<typeof party.ledger.findBySource>>;
        // The collection closes the invoice's open item first; without one, the oldest ones.
        const invoiceMovement = invoice?.movementId ?? null;
        if (invoiceMovement === null)
          party.ledger.autoAllocate(accountId as never, {
            movementId: posted.id,
          });
        else party.ledger.allocate(invoiceMovement as never, posted.id);
        return { id: movement.id, number: movement.number };
      },
    }),
    "billing.deposit.take": operation({
      input: z.object({
        workOrder: id,
        amount: z.number().int().positive(),
        method: z.enum(COLLECT_METHODS),
        till: id.optional(),
        description: z.string().optional(),
      }),
      write: true,
      run: ({ workOrder: orderId, amount, method, till, description }) => {
        const order = requiredOrder(orderId);
        if (order.status === "cancelled")
          throw serviceError("WRONG_STATUS", world.texts.depositWorkOrder, {
            details: { reason: "cancelled" },
          });
        // A down payment: the cash comes in, the customer's ledger is credited, unallocated
        // until the invoice comes (`billing.deposit.apply`); its receipt is the deposit's.
        const movement = treasury.recordMovement({
          accountId: accountFor(method, till),
          kind: "down_payment",
          amount: amount as never,
          date: world.today(),
          method,
          partyAccountId: order.customerAccountId as never,
          sourceType: WORK_ORDER_TYPE,
          sourceId: order.id,
          ...(description === undefined ? {} : { description }),
        });
        return { id: movement.id, number: movement.number };
      },
    }),
    "billing.deposit.apply": operation({
      input: z.object({
        deposit: id,
        invoice: id,
        amount: z.number().int().positive().optional(),
      }),
      write: true,
      run: ({ deposit, invoice: invoiceId, amount }) => {
        const invoice = requiredInvoice(invoiceId);
        const { posting } = depositOf(deposit);
        if (invoice.movementId === null)
          throw serviceError("WRONG_STATUS", world.texts.notInvoice, {
            details: { reason: "notFinal" },
          });
        const allocation = party.ledger.allocate(
          invoice.movementId as never,
          (posting as { id: string }).id as never,
          amount as never
        );
        return { amount: allocation.amount };
      },
    }),
    "billing.deposit.list": operation({
      input: z.object({ workOrder: id.optional(), account: id.optional() }),
      run: ({ workOrder, account }) =>
        (
          db
            .prepare(
              `SELECT id FROM treasury_movement
               WHERE deleted_at IS NULL AND kind = 'down_payment' AND reversed_by IS NULL
                 AND (? IS NULL OR (source_type = ? AND source_id = ?))
                 AND (? IS NULL OR party_account_id = ?)
               ORDER BY date, created_at, id`
            )
            .all(
              workOrder ?? null,
              WORK_ORDER_TYPE,
              workOrder ?? null,
              account ?? null,
              account ?? null
            ) as { id: string }[]
        ).map(({ id: movementId }) => {
          const { movement, open } = depositOf(movementId);
          return {
            id: movement.id,
            number: movement.number,
            date: movement.date,
            amount: movement.amount,
            open,
            workOrder: movement.sourceId,
          };
        }),
    }),
    "billing.cashSession.open": operation({
      input: z.object({
        till: id.optional(),
        openingCount: kurus.optional(),
        note: z.string().trim().min(1).optional(),
      }),
      write: true,
      run: ({ till, openingCount, note }) => {
        const accountId = tillOf(till);
        // A count other than what the till holds is a difference: it needs its reason, kept in
        // the journal beside domain-treasury's difference line.
        const balance = (
          treasury
            .listAccounts({ kind: "cash", includeInactive: true })
            .find((account) => account.id === accountId) as { balance: number }
        ).balance;
        const isDifferent =
          openingCount !== undefined && openingCount !== balance;
        if (isDifferent && note === undefined) {
          const message = world.texts.openingDifference
            .replace("{balance}", tl(balance))
            .replace("{count}", tl(openingCount));
          throw serviceError("INVALID", message, {
            fields: [{ field: "note", message }],
            details: { reason: "openingDifference", balance },
          });
        }
        const session = treasury.openSession({
          accountId,
          date: world.today(),
          openingCount: (openingCount ?? balance) as never,
        });
        if (isDifferent)
          world.engine.context.data.journal.event({
            type: "service.billing.opening_difference",
            table: "treasury_session",
            rowId: session.id,
            data: { balance, openingCount },
            reason: note as string,
          });
        return session;
      },
    }),
    "billing.cashSession.current": operation({
      input: z.object({ till: id.optional() }),
      run: ({ till }) => {
        const session = treasury.currentSession(tillOf(till));
        return session === null ? null : treasury.sessionSummary(session.id);
      },
    }),
    "billing.cashSession.close": operation({
      input: z.object({
        session: id,
        counted: kurus.optional(),
        breakdown: z
          .array(z.object({ value: kurus, count: z.number().int().min(0) }))
          .optional(),
        note: z.string().nullable().optional(),
        handoverTill: id.optional(),
      }),
      write: true,
      run: ({ session, counted, breakdown, note, handoverTill }) =>
        treasury.closeSession({
          sessionId: session as never,
          date: world.today(),
          ...(counted === undefined ? {} : { counted: counted as never }),
          ...(breakdown === undefined ? {} : { breakdown: breakdown as never }),
          ...(note === undefined ? {} : { note }),
          ...(handoverTill === undefined
            ? {}
            : { handover: { accountId: tillOf(handoverTill) } }),
        }),
    }),
    "billing.dayEnd": operation({
      input: z.object({
        date: day.optional(),
        tills: z.array(id).optional(),
      }),
      run: ({ date, tills: accounts }) =>
        treasury.daySummary({
          date: date ?? world.today(),
          ...(accounts === undefined
            ? {}
            : { accountIds: accounts.map(tillOf) }),
        }),
    }),
    // The money of the tills and the bank, newest first: collections and deposits in, the staff's
    // payments and the business's staff expenses out (Personel), reversals beside their lines.
    "billing.movements": operation({
      input: z
        .object({
          from: day.optional(),
          to: day.optional(),
          offset: z.number().int().min(0).optional(),
          limit: z.number().int().min(1).max(500).optional(),
        })
        .optional(),
      run: (input) => {
        const from = input?.from ?? null;
        const to = input?.to ?? null;
        const where = `m.deleted_at IS NULL AND a.kind IN ('cash', 'bank')
          AND (? IS NULL OR m.date >= ?) AND (? IS NULL OR m.date <= ?)`;
        const params = [from, from, to, to];
        const total = (
          db
            .prepare(
              `SELECT COUNT(*) AS n FROM treasury_movement m
                 JOIN treasury_account a ON a.id = m.account_id WHERE ${where}`
            )
            .get(...params) as { n: number }
        ).n;
        const rows = db
          .prepare(
            `SELECT m.id AS id, m.date AS date, a.name AS account, a.kind AS accountKind,
               m.kind AS kind, m.amount AS amount, m.method AS method,
               COALESCE(m.party_name, '') AS party, COALESCE(m.description, '') AS description,
               COALESCE(m.category, '') AS category, m.reversal_of IS NOT NULL AS isReversal,
               m.reversed_by IS NOT NULL AS isReversed
             FROM treasury_movement m JOIN treasury_account a ON a.id = m.account_id
             WHERE ${where}
             ORDER BY m.date DESC, m.created_at DESC, m.id DESC LIMIT ? OFFSET ?`
          )
          .all(...params, input?.limit ?? 300, input?.offset ?? 0) as {
          isReversal: number;
          isReversed: number;
        }[];
        return {
          rows: rows.map((row) => ({
            ...row,
            isReversal: row.isReversal === 1,
            isReversed: row.isReversed === 1,
          })),
          total,
        };
      },
    }),
  });

  return { ...invoiceOps, ...seriesOps, ...tillOps, ...handwritten };
};

export { billingOperations, COLLECT_METHODS, moneyAccount, PERIOD_REPORT };
