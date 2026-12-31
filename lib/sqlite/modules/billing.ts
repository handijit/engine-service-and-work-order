import { newId } from "@handijitcom/data";
import { createStore } from "@handijitcom/data/sqlite";
import { findsText } from "@handijitcom/engine-service-and-work-order";
import { addDays } from "@handijitcom/date";
import { formatLira } from "@handijitcom/tr";
import {
  breakdownRows,
  commercialDocumentLiveData,
  commercialDocumentPaper,
  commercialDocumentPrintData,
  commercialDocumentTemplates,
  documentRecordLines,
  untaxedLines,
} from "@handijitcom/domain-commercial-document";
import type {
  CommercialDocument,
  LineInput,
  Series,
} from "@handijitcom/domain-commercial-document";
import {
  receiptLiveData,
  receiptPrintData,
  sessionPrintData,
  treasuryTemplates,
} from "@handijitcom/domain-treasury";
import type {
  Account as Till,
  TreasuryAccountId,
} from "@handijitcom/domain-treasury";
import { WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";
import type {
  WorkOrder,
  WorkOrderCoverage,
} from "@handijitcom/domain-work-order";
import type {
  RecordServiceRow,
  RecordServiceSave,
} from "@handijitcom/engine-kit";
import {
  ACCOUNT_STATEMENT_TEMPLATE,
  SUPPLIER_STATEMENT_TEMPLATE,
  DOCUMENT_SERIES,
  INVOICE,
  PROFORMA_TEMPLATE,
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
import { searchClause } from "@handijitcom/engine-kit/sqlite";
import { toReportTables } from "@handijitcom/report";
import { z } from "zod";

import { OBJECT_NAME_SQL } from "../object-name";
import {
  COLLECTED_SQL,
  documentRecordOps,
  documentRow,
  ensureSeries,
  requiredDocument,
  searchedDocuments,
  spacedPlate,
  STANDS_SQL,
} from "../documents";
import { createDebts, SALES_INVOICE } from "../debt";
import { doneWorkSql } from "../finished-jobs";
import { jobMoney, openTill } from "../job-money";
import { namedAccount } from "../named-account";
import {
  ACCEPT,
  EXEMPTION,
  operation,
  operationTable,
  RECIPIENTS,
} from "../operation";
import { SERVICE_TABLE } from "../schema";
import type { ModuleOps } from "../operation";
import type { PackagePort } from "./packages";
import { isOnPaper, placeOf } from "../labour";
import { discountRatesOf, orderAmounts } from "../order-amount";
import { splitPayers } from "../payer-split";
import type { DraftPlan, PlanLine } from "../payer-split";
import { fieldOf, textOf } from "../values";
import { shownCode } from "../object-card";
import { accountFigures } from "../party-figures";
import {
  eInvoiceOperations,
  ensureEFaturaSeries,
  numberLikeItsCustomer,
} from "./e-invoice";
import {
  localized,
  OBJECT,
  OBJECT_CODE,
  PART,
  reportWords,
  WORK_ORDER,
} from "./reports";
import { notFound } from "../world";
import type { InvoiceRecipient, ServiceWorld } from "../world";
import { pastJobs } from "../past-jobs";

const id = z.string().min(1);
const version = z.number().int().min(1);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** What a list of papers and its totals are asked with. */
const DAYS_ASKED = {
  search: z.string().max(100).optional(),
  from: day.optional(),
  to: day.optional(),
};
const kurus = z.number().int().min(0);
/** Only the till's movements, the bank's or the card machine's. */
const TILL_KIND = z.enum(["cash", "bank", "pos"]).optional();

/** A work order line's polymorphic type: an invoice line's origin. */
const LINE_TYPE = "workorder.line";
/** The work order states an invoice is made in (engine document section 5.2 billing). */
const INVOICED_STATES = ["completed", "delivered", "closed"] as const;

/**
 * domain-commercial-document's proforma (ux/oto-servis.md 1.2): an offer of the work order's
 * lines; it posts no debt (`unpostedTypes`).
 */
const PROFORMA = "proforma";

/** How long a proforma is valid from its day (days). */
const PROFORMA_VALID_DAYS = 15;

/** A work order's states a proforma is not printed in: the work is over or given up. */
const NO_PROFORMA_STATES = ["cancelled", "closed"] as const;

/** A line as a proforma compares it with the work order's line it was made of. */
const lineKey = (line: {
  readonly description?: string | undefined;
  readonly quantity?: number | undefined;
  readonly unitPrice?: number | undefined;
  readonly discountRates?: readonly number[] | undefined;
  readonly vatRate?: number | undefined;
}): string =>
  // A planned line names every one of these (`invoiceLine`), as a document line does.
  [
    line.description,
    line.quantity,
    line.unitPrice,
    (line.discountRates as readonly number[]).join(","),
    line.vatRate,
  ].join("|");

/** The payment methods a collection takes (section 5.2: nakit, kart, havale). */
const COLLECT_METHODS = ["cash", "card", "wire_transfer"] as const;

/** An issued invoice with money open, as `debts.invoiceOpen` reads it. */
type UnpaidInvoice = {
  readonly id: string;
  readonly accountId: string | null;
  readonly status: string;
  readonly payable: number;
  readonly date: string;
  /** 1 when the job's two payers became one account. */
  readonly isInParts: number;
};

/** The movements that are a customer's payment: a collection and a deposit. */
const PAYMENT_KINDS = ["collection", "down_payment"] as const;

/** Money in or out written by hand (Para girişi, Para çıkışı), taken back where it is listed. */
const TILL_ENTRY = "service.till_entry";

/**
 * The till money goes to or from when none is named: the oldest active one, made once. The list
 * comes by name, so its first would change with a new till's name while the day is open; an id
 * starts with the time it was made (UUID v7).
 */
const defaultTill = (world: ServiceWorld): TreasuryAccountId => {
  const { treasury } = world.services;
  return (
    treasury
      .listAccounts({ kind: "cash" })
      .toSorted((a, b) => (a.id < b.id ? -1 : 1))[0] ??
    treasury.createAccount({ kind: "cash", name: "Kasa" })
  ).id;
};

/** A till by its id (default the oldest active one), else `NOT_FOUND` on `till`. */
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
    openTill(world, account);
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

/** An amount in kuruş as the screens and documents write it ("1.388,00 TL"). */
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
  title: "Servis dökümü",
  source: (values: FilterValues) => ({
    // By the day each job ended; one opened again goes back out on the day it was.
    sql: `SELECT f.id AS id, COALESCE(service_object_code(o.id, o.code), '') AS object_code, ${OBJECT_NAME_SQL} AS object_name,
        w.code AS code, f.day AS completed_on, t.name AS type_name,
        ${doneWorkSql("w")} AS work_done, f.labour_net AS labour_net, f.part_net AS part_net,
        f.net AS net, f.vat AS vat, f.gross AS gross
      FROM service_job_finish f JOIN workorder_work_order w ON w.id = f.work_order_id
      JOIN workorder_type t ON t.id = f.type_id
      LEFT JOIN asset_object o ON o.id = w.object_id
      WHERE f.deleted_at IS NULL AND w.deleted_at IS NULL
        AND (f.account_id = ? OR f.payer_account_id = ?)
        AND f.day BETWEEN ? AND ?`,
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
    { key: "code", label: WORK_ORDER, kind: "code", sort: true },
    { key: "completed_on", label: "Tamamlanma", kind: "date", sort: true },
    { key: "type_name", label: "Tür", kind: "text" },
    { key: "work_done", label: "Yapılan işler", kind: "text", width: 40 },
    {
      key: "labour_net",
      label: "Hizmet ve işçilik",
      kind: "money",
      total: "sum",
    },
    { key: "part_net", label: PART, kind: "money", total: "sum" },
    { key: "net", label: "KDV hariç", kind: "money", total: "sum" },
    { key: "vat", label: "KDV", kind: "money", total: "sum" },
    { key: "gross", label: "Toplam", kind: "money", total: "sum" },
  ],
  filters: [
    { key: "account", label: "Müşteri", type: "text" },
    { key: "from", label: "İlk gün", type: "date" },
    { key: "to", label: "Son gün", type: "date" },
  ],
  sort: { key: "object_code", direction: "asc" },
});

/**
 * The billing module (`billing`, section 5.2): the customer account (ORTAK §17: a work
 * order's debt per payer on domain-party's ledger, `../debt`), the invoices of a work order split
 * by its coverage (the payer split), a fleet's or a company's period invoice, the issue
 * (domain-commercial-document's `finalize`; the invoice posts no debt, it is the work's
 * document), collections (domain-party's `collect` through domain-treasury, the oldest debt
 * first) and deposits, the till's cash session and its close, the day end; the series and tills
 * of Settings; the `invoice`, `receipt`, `period-report`, `account-statement` and `cash-close`
 * printouts.
 *
 * The invoice series' prefix `SFT` and the till "Kasa" are presets made at the first start;
 * Settings edits them.
 */
const billingOperations = (world: ServiceWorld): ModuleOps => {
  const past = pastJobs(world);
  const amounts = orderAmounts(world);
  const { documents, treasury, workOrders, party } = world.services;
  // The period report names the object in the sector's words ("Plaka", "Araç").
  const periodReportOf = (): typeof PERIOD_REPORT =>
    localized(PERIOD_REPORT, reportWords(world));
  const db = world.engine.context.db;

  if (world.isModuleOn("billing"))
    ensureSeries(world, {
      prefix: "SFT",
      name: "Satış faturası",
      type: SALES_INVOICE,
    });
  // A registered e-Fatura user's invoices are numbered from their own series (ORTAK §13).
  if (world.isModuleOn("billing")) ensureEFaturaSeries(world);
  if (world.isModuleOn("billing"))
    ensureSeries(world, {
      prefix: "PRF",
      name: "Proforma fatura",
      type: PROFORMA,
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
  /** A live customer account's name and phone, else `NOT_FOUND` on `account`. */
  const customerOf = (
    accountId: string
  ): { name: string; phone: string | null } => {
    const account =
      party.accounts.get(accountId as never) ??
      notFound(world, "account", "accountNotFound");
    const card = party.contacts.get(account.contactId) as {
      name: string;
      phoneE164: string;
    };
    return {
      name: card.name,
      phone: card.phoneE164 === "" ? null : card.phoneE164,
    };
  };

  // --- Records: invoices, series, tills --------------------------------------------------------
  const jobObject = db.prepare(
    `SELECT o.id AS id, service_object_code(o.id, o.code) AS code
       FROM workorder_work_order w JOIN asset_object o ON o.id = w.object_id WHERE w.id = ?`
  );
  /** The vehicle or the device of a job, as a document's row names it. */
  const objectOf = (jobId: string | null) => {
    const found = jobObject.get(jobId) as
      { id: string; code: string } | undefined;
    return { object: found?.code ?? "", objectId: found?.id ?? null };
  };
  const invoiceRow = documentRow((invoice) => ({
    ...objectOf(
      invoice.origin?.type === WORK_ORDER_TYPE ? invoice.origin.id : null
    ),
    due_date: invoice.dueDate,
    e_document_number: invoice.eDocumentNumber,
    e_document_uuid: invoice.eDocumentUuid,
    work_order:
      invoice.origin?.type === WORK_ORDER_TYPE ? invoice.origin.id : null,
    payer: debts.payerOf(invoice),
    // ORTAK §17: the invoice posts no debt; what is unpaid of it is its work orders' open debt.
    open_amount: debts.invoiceOpen({
      id: invoice.id,
      accountId: invoice.accountId,
      status: invoice.status,
      payable: invoice.totals.payable,
    }),
  }));
  const invoiceOps = documentRecordOps(world, {
    definition: INVOICE as never,
    type: SALES_INVOICE,
    origin: WORK_ORDER_TYPE,
    row: invoiceRow,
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
      const rows = tills()
        .filter((till) => findsText([till.name], search))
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
    // A side left open is the customer's first job or today: the paper says the days it covers.
    const first = db
      .prepare(
        `SELECT MIN(day) AS day FROM service_job_finish
          WHERE deleted_at IS NULL AND (account_id = ?1 OR payer_account_id = ?1)`
      )
      .get(account) as { day: string | null };
    const to = params.to ?? world.today();
    const values = {
      account,
      from: params.from ?? first.day ?? to,
      to,
    } as unknown as FilterValues;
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
        sql: `SELECT COALESCE(SUM(m.amount), 0) AS amount FROM treasury_movement m
               WHERE ${COLLECTED_SQL} AND m.date = ?`,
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
        const { partyAccountId } = treasury.getMovement(movementId as never);
        const printed = receiptPrintData(
          treasury.receiptData(movementId as never),
          {
            company,
            purpose: receiptPurpose(movementId),
            // A receipt is of a customer's money: what came from no one has none.
            partyPhone: namedAccount(world, partyAccountId as string).phone,
          }
        );
        // The receipt names who signs it.
        return {
          ...printed,
          firstSign: world.texts.receiptPayer,
          secondSign: world.texts.receiptCollector,
        };
      },
      frozen: () => true,
      live: (movementId) =>
        receiptLiveData(treasury.receiptData(movementId as never)),
    });
    world.registry.outputs.set("invoice", {
      code: "invoice",
      module: "billing",
      // The invoice says its own work alone: what else the customer owes is on the statement.
      layouts: { A4: commercialDocumentTemplates().invoice },
      data: (invoiceId, company) => {
        const invoice = requiredInvoice(invoiceId);
        // Its job stands in "Ne için" as the invoice wrote it: the paper stays the same when the
        // job or its vehicle is deleted, or the plate changes.
        const written = jobInNote(invoice.note);
        const order = written === null ? jobOf(invoice) : null;
        return commercialDocumentPrintData(
          written === null ? invoice : { ...invoice, note: written.rest },
          {
            company,
            purpose:
              written?.purpose ?? (order === null ? "" : purposeOf(order)),
          }
        );
      },
      frozen: (invoiceId) =>
        commercialDocumentPaper(requiredInvoice(invoiceId)),
      live: (invoiceId) =>
        commercialDocumentLiveData(requiredInvoice(invoiceId)),
    });
    world.registry.outputs.set("proforma", {
      code: "proforma",
      module: "billing",
      layouts: { A4: PROFORMA_TEMPLATE },
      data: (proformaId, company) => {
        const proforma = requiredDocument(world, proformaId, PROFORMA, {
          message: world.texts.notProforma,
          reason: "notProforma",
          missing: ["proforma", "proformaNotFound"],
        });
        // The engine makes a proforma of a work order only (`billing.proforma.fromWorkOrder`).
        const order = requiredOrder((proforma.origin as { id: string }).id);
        const object =
          order.objectId === null
            ? null
            : (world.services.asset.objects.get(order.objectId) as {
                id: string;
                code: string;
              });
        return {
          ...commercialDocumentPrintData(proforma, { company }),
          workOrder: { code: order.code, term: world.term("workOrder") },
          object: object === null ? null : { id: object.id, code: object.code },
          skipsEmpty: true,
        };
      },
    });
    world.registry.outputs.set("account-statement", {
      code: "account-statement",
      module: "billing",
      layouts: { A4: ACCOUNT_STATEMENT_TEMPLATE },
      data: (accountId, company, params) => ({
        company,
        ...debts.statementData(accountId, customerOf(accountId), params),
      }),
      excel: (accountId, params) => {
        customerOf(accountId);
        return debts.statementTable(accountId, params);
      },
    });
    world.registry.outputs.set("supplier-statement", {
      code: "supplier-statement",
      module: "parts",
      layouts: { A4: SUPPLIER_STATEMENT_TEMPLATE },
      data: (accountId, company, params) => ({
        company,
        ...debts.supplierData(accountId, customerOf(accountId), params),
      }),
      excel: (accountId, params) => debts.supplierTable(accountId, params),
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
      frozen: (sessionId) =>
        treasury.sessionSummary(sessionId as never).session.status === "closed",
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
            // The paper names the customer; its id is nobody's to read.
            filters: {
              values: { ...values, account: customerOf(account).name },
            },
            company,
            printedAt: world.engine.context.now(),
          })
        );
      },
      excel: (account, params) => {
        const { reading } = reportOf(account, params);
        return {
          tables: toReportTables(periodReportOf(), reading, {
            format: "xlsx",
            timeZone: world.timeZone,
          }),
        };
      },
    });
  }

  /**
   * What is left to be paid where a payment is taken: of the job, else of the customer in all. Null
   * for a job without a price yet: what is taken for it is a deposit.
   */
  const leftOn = (
    account: string,
    order: WorkOrder | null,
    ownFirst: boolean
  ): number | null => {
    const job = order === null ? null : jobs.of(order);
    if (job?.total === 0) return null;
    return ownFirst && job !== null
      ? job.remaining
      : Math.max(0, debts.state(account).balance);
  };

  /**
   * What a collection or a deposit was taken for, as its receipt names it: the invoice's number,
   * its work order and the object ("SFT… · İş emri IE000041 · 34 ABC 123"); null for one that
   * names neither (a collection on the customer's account).
   */
  const paidFor = (
    invoice: CommercialDocument | null,
    order: WorkOrder | null
  ): string | null => {
    const of = order ?? (invoice === null ? null : jobOf(invoice));
    const parts = [
      invoice?.number ?? null,
      of === null ? null : `${world.term("workOrder")} ${of.code}`,
      of === null || of.objectId === null
        ? null
        : shownCode(
            world,
            of.objectId,
            (
              world.services.asset.objects.get(of.objectId) as {
                code: string;
              }
            ).code
          ),
      // Money taken today for a job of a past day says that day.
      of === null || past.of(of.id) === null
        ? null
        : world.texts.pastWorkDay.replace(
            "{date}",
            dayText(of.completedOn ?? of.openedOn)
          ),
    ].filter((part): part is string => part !== null);
    return parts.length === 0 ? null : parts.join(" · ");
  };
  /** A deposit's receipt names its work order; a collection says it in its description. */
  const receiptPurpose = (movementId: string): string => {
    const movement = treasury.getMovement(movementId as never);
    return movement.kind === "down_payment"
      ? (paidFor(null, requiredOrder(movement.sourceId as string)) as string)
      : "";
  };
  /** The work order an invoice was made of. */
  const jobOf = ({ origin }: CommercialDocument): WorkOrder | null =>
    origin?.type === WORK_ORDER_TYPE
      ? workOrders.getWorkOrder({ id: origin.id })
      : null;
  /** What an invoice is for ("34 ABC 123 · IE000041"): its work order's object and number. */
  const purposeOf = ({ code, objectId }: WorkOrder): string => {
    const object =
      objectId === null
        ? ""
        : (world.services.asset.objects.get(objectId) as { code: string }).code;
    return object === ""
      ? code
      : `${shownCode(world, objectId as string, object)} · ${code}`;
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
          discountRates: discountRatesOf(line.line) as never,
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
          discountRates: [],
          vatRate: line.vatRate as never,
          origin: { type: WORK_ORDER_TYPE, id: order.id },
        };
  /**
   * The planned line on the invoice itself, or on what is about to be one: at 0 % its card's (or
   * its group's) reason goes with it.
   */
  const issuedLine = (order: WorkOrder, line: PlanLine): LineInput => {
    const made = invoiceLine(order, line);
    if ((made.vatRate as number) !== 0 || (made.item ?? null) === null)
      return made;
    const { products, variants } = world.services.product;
    const variant = variants.get((made.item as { id: string }).id as never);
    // A card removed since the work was done says nothing any more.
    const card = variant === null ? null : products.get(variant.productId);
    return { ...made, exemptionCode: card?.vat.sale.exemptionCode ?? null };
  };
  /** The drafts of a work order by its coverage, each with the account it is issued to. */
  const plansOf = (
    order: WorkOrder
  ): { account: string; plan: DraftPlan }[] => {
    // Every order the engine opens has its coverage (its record requires the type), its
    // customer, and a payer where its coverage has one (domain-work-order's PAYER_REQUIRED).
    const coverage = workOrders.getCoverage({
      workOrderId: order.id,
    }) as WorkOrderCoverage;
    const listed = workOrders.listLines({ workOrderId: order.id });
    const inPackage = (world.registry.packages.port as PackagePort).included(
      listed.map(({ id: lineId }) => lineId)
    );
    const lines = listed
      // A part whose price is in its package's has no line of its own on the invoice.
      .filter(
        (line) => !(inPackage.has(line.id) && (line.unitPrice as number) === 0)
      )
      // A labour kept for its staff member alone is no work to charge.
      .filter((line) => isOnPaper(world, line));
    const places = new Map(lines.map((line) => [line.id, placeOf(line)]));
    const rank = (line: PlanLine): number =>
      line.kind === "line" ? (places.get(line.line.id) as number) : 0;
    return splitPayers(coverage, lines).map((plan) => ({
      account:
        plan.payer === "payer"
          ? (coverage.payerAccountId as string)
          : (order.customerAccountId as string),
      // As the work order's own printout has them: the parts, the services, the labour.
      plan: {
        ...plan,
        lines: plan.lines.toSorted((a, b) => rank(a) - rank(b)),
      },
    }));
  };
  const jobs = jobMoney(world);
  const debts = createDebts(world, {
    plansOf,
    invoiceLine,
    isVatIncluded: amounts.isVatIncluded,
    discountOf: amounts.discountOf,
  });
  if (world.isModuleOn("billing")) {
    world.registry.debts.port = debts;
  }
  const { invoicesOf, partOf } = debts;
  /**
   * The parts of an order without a live invoice, whoever that is made out to. Two parts of one
   * account (its payers were merged) are told apart, each invoiced once.
   */
  const uninvoiced = (order: WorkOrder): ReturnType<typeof plansOf> => {
    const live = invoicesOf(order.id);
    const plans = plansOf(order);
    return plans.filter(({ account, plan }) => {
      const own = live.filter((invoice) => debts.payerOf(invoice) === account);
      const isShared =
        plans.filter((other) => other.account === account).length > 1;
      return !own.some(
        ({ id: invoice }) =>
          !isShared || (partOf(order, invoice) ?? plan.payer) === plan.payer
      );
    });
  };
  const payers = createStore<{
    id: string;
    version: number;
    document_id: string;
    account_id: string;
  }>(world.engine.context.data, SERVICE_TABLE.service_invoice_payer);

  world.registry.invoices.has = (orderId) => invoicesOf(orderId).length > 0;

  /** A finished work order's invoice drafts by its payers, those it has not been invoiced to. */
  const draftInvoices = (
    orderId: string,
    recipients: readonly InvoiceRecipient[] = []
  ): string[] => {
    const order = requiredOrder(orderId);
    // Its lines no longer change; a deposit is taken before (`billing.deposit`).
    if (!(INVOICED_STATES as readonly string[]).includes(order.status))
      throw serviceError("WRONG_STATUS", world.texts.invoiceNotCompleted, {
        details: { reason: "notCompleted" },
      });
    const plans = plansOf(order);
    const open = uninvoiced(order);
    // A fleet's part already on its period invoice leaves the owner's draft only.
    if (open.length === 0 && plans.length > 0)
      throw serviceError("CONFLICT", world.texts.invoiceExists, {
        details: { reason: "invoiceExists" },
      });
    // The shares changed after one of them was invoiced: together they would pass the job.
    const payable = (parts: typeof plans): number =>
      parts.reduce((sum, { plan }) => sum + debts.payableOf(order, plan), 0);
    const issued = invoicesOf(order.id).reduce(
      (sum, { totals }) => sum + totals.payable,
      0
    );
    if (issued > 0 && issued + payable(open) > payable(plans))
      throw serviceError("CONFLICT", world.texts.invoiceOverJob, {
        details: { reason: "invoiceOverJob" },
      });
    return open.map(({ account: payer, plan }) => {
      const account =
        recipients.find((asked) => asked.payer === payer)?.account ?? payer;
      const isOther = account !== payer;
      if (isOther) customerOf(account);
      const draft = documents.createDraft({
        type: SALES_INVOICE,
        date: world.today(),
        accountId: account,
        origin: { type: WORK_ORDER_TYPE, id: order.id },
        note: isOther
          ? `${orderNote(order)} · ${world.texts.invoicePayer.replace("{name}", customerOf(payer).name)}`
          : orderNote(order),
        pricesIncludeVat: amounts.isVatIncluded(order.id),
        documentDiscount: debts.discountOn(order, plan),
        lines: plan.lines.map((line) => issuedLine(order, line)),
      }).id;
      // The debt and what is paid stay with the payer: the invoice is a paper for the other.
      if (isOther) payers.insert({ document_id: draft, account_id: payer });
      return draft;
    });
  };
  /** The job an invoice's note names (`orderNote`), as "Ne için" says it, and the note's rest. */
  const jobInNote = (
    note: string | null
  ): { purpose: string; rest: string | null } | null => {
    const term = `${world.term("workOrder")} `;
    if (note === null || !note.startsWith(term)) return null;
    const payer = world.texts.invoicePayer.replace("{name}", "");
    const [job, rest] = note.split(` · ${payer}`);
    const read = /^(\S+)(?: · [^:]+: ([^(]+?)(?: \(.*\))?)?$/u.exec(
      (job as string).slice(term.length)
    );
    if (read === null) return null;
    const [, code, object] = read;
    return {
      purpose: [object, code].filter(Boolean).join(" · "),
      rest: rest === undefined ? null : `${payer}${rest}`,
    };
  };
  /** e-Fatura or e-Arşiv by the customer, each from its own series (ORTAK §13). */
  const issueDraft = (
    draft: { id: string; version: number },
    exemption: string | null
  ) => {
    requiredInvoice(draft.id);
    return documents.finalize(draft.id, numberLikeItsCustomer(world, draft), {
      exemption,
    });
  };
  // Teslim et issues the job's invoice within its own transaction (`delivery.ts`).
  const issueOrder = (
    orderId: string,
    recipients: readonly InvoiceRecipient[],
    exemption: string | null
  ) =>
    draftInvoices(orderId, recipients).map((draft) =>
      issueDraft(
        { id: draft, version: requiredInvoice(draft).version },
        exemption
      )
    );
  world.registry.invoices.issue = (orderId, recipients, exemption) =>
    issueOrder(orderId, recipients, exemption).map((invoice) => invoice.id);

  /** Takes an issued invoice back; one dated ahead on its own day. */
  const cancelInvoice = (invoice: {
    id: string;
    date: string;
  }): ReturnType<typeof documents.cancel> =>
    documents.cancel(invoice.id, {
      reason: world.texts.invoiceCancelReason,
      date: invoice.date > world.today() ? invoice.date : world.today(),
    });
  world.registry.invoices.cancel = (orderId) => {
    for (const invoice of invoicesOf(orderId))
      if (invoice.status !== "draft") cancelInvoice(invoice);
  };

  /** The issued invoices with money still open, the newest first, whatever their age. */
  const unpaidInvoices = (search: string | undefined): UnpaidInvoice[] => {
    // Only a job with an open debt can have one: the paid years are not read.
    const found = searchedDocuments(db, search);
    const issued = db
      .prepare(
        `WITH owing AS (SELECT DISTINCT m.source_id AS id
            FROM party_open_item o CROSS JOIN party_movement m ON m.id = o.movement_id
            WHERE m.side = 'debit' AND o.open_amount > 0
              AND m.source_type = '${WORK_ORDER_TYPE}'),
          billed AS (SELECT o.id AS document, owing.id AS id
              FROM owing CROSS JOIN commercialdocument_document o
                ON o.origin_type = '${WORK_ORDER_TYPE}' AND o.origin_id = owing.id
              WHERE o.deleted_at IS NULL
            -- A period's invoice of an earlier version names its jobs by its lines alone.
            UNION SELECT p.id, owing.id FROM commercialdocument_document p
              CROSS JOIN commercialdocument_line l
                ON l.document_id = p.id AND l.deleted_at IS NULL
              LEFT JOIN workorder_line w
                ON +l.origin_type = 'workorder.line' AND w.id = l.origin_id
              CROSS JOIN owing ON owing.id =
                CASE WHEN +l.origin_type = '${WORK_ORDER_TYPE}' THEN l.origin_id
                  ELSE w.work_order_id END
              WHERE p.type = '${SALES_INVOICE}' AND p.deleted_at IS NULL
                AND p.origin_type IS NOT '${WORK_ORDER_TYPE}')
         SELECT d.id AS id, d.account_id AS accountId, d.status AS status, d.date AS date,
            d.payable_amount AS payable,
            MAX(EXISTS (SELECT 1 FROM workorder_work_order w
              JOIN workorder_coverage c ON c.work_order_id = w.id AND c.deleted_at IS NULL
              WHERE w.id = billed.id AND c.payer_account_id = w.customer_account_id)) AS isInParts
          FROM billed CROSS JOIN commercialdocument_document d ON d.id = billed.document
          WHERE d.type = '${SALES_INVOICE}' AND d.payable_amount > 0 AND ${STANDS_SQL}
            AND EXISTS (SELECT 1 FROM party_movement m
              JOIN party_open_item o ON o.movement_id = m.id
              WHERE m.source_type = '${WORK_ORDER_TYPE}' AND m.source_id = billed.id
                AND m.side = 'debit' AND o.open_amount > 0
                AND m.account_id = COALESCE((SELECT p.account_id FROM service_invoice_payer p
                  WHERE p.document_id = d.id AND p.deleted_at IS NULL), d.account_id))
            ${found.sql}
          GROUP BY d.id
          ORDER BY d.date DESC, d.number DESC, d.created_at DESC, d.id DESC`
      )
      .all(...found.params) as unknown as UnpaidInvoice[];
    // What is open of a job is open of its invoice, unless its two payers became one account.
    return issued.filter(
      (invoice) =>
        invoice.isInParts === 0 || Number(debts.invoiceOpen(invoice)) > 0
    );
  };
  /** Whether a row stands on one of the days asked for. */
  const isOnDays =
    ({ from = "", to = "9999" }: { from?: string; to?: string }) =>
    ({ date }: { readonly date: string }): boolean =>
      date >= from && date <= to;
  /** The jobs handed over without an invoice whose customer still owes, the newest first. */
  const unpaidJobs = (search: string | undefined) => {
    const found = searchClause(
      `customfield_fold(w.code || ' ' || c.name || ' ' || COALESCE(j.code, '') || ' '
        || COALESCE(service_object_code(j.id, j.code), ''))`,
      spacedPlate(search ?? "")
    );
    return db
      .prepare(
        `SELECT w.id AS id, w.code AS code, w.id AS work_order, NULL AS number,
            NULL AS e_document_number, 'job' AS status,
            COALESCE((SELECT MAX(f.delivered_on) FROM service_job_finish f
              WHERE f.work_order_id = w.id AND f.deleted_at IS NULL), w.opened_on) AS date,
            m.account_id AS account, m.account_id AS payer, c.name AS party_name,
            COALESCE(service_object_code(j.id, j.code), '') AS object, j.id AS objectId,
            SUM(m.amount) AS payable, SUM(o.open_amount) AS open_amount
          FROM party_open_item o CROSS JOIN party_movement m ON m.id = o.movement_id
          JOIN workorder_work_order w ON w.id = m.source_id
          JOIN party_account a ON a.id = m.account_id
          JOIN party_contact c ON c.id = a.contact_id
          LEFT JOIN asset_object j ON j.id = w.object_id
         WHERE m.side = 'debit' AND o.open_amount > 0 AND m.source_type = '${WORK_ORDER_TYPE}'
           AND w.deleted_at IS NULL AND w.status IN ('delivered', 'closed')
           AND NOT EXISTS (SELECT 1 FROM commercialdocument_document d
             WHERE d.origin_type = '${WORK_ORDER_TYPE}' AND d.origin_id = w.id
               AND d.type = '${SALES_INVOICE}' AND ${STANDS_SQL}
               AND m.account_id = COALESCE((SELECT p.account_id FROM service_invoice_payer p
                 WHERE p.document_id = d.id AND p.deleted_at IS NULL), d.account_id))
           ${found.sql === "" ? "" : `AND (${found.sql})`}
         GROUP BY w.id, m.account_id ORDER BY date DESC, w.code_key DESC`
      )
      .all(...found.params) as {
      id: string;
      date: string;
      payable: number;
      open_amount: number;
    }[];
  };

  /** The movements of the tills and the bank. */
  const MONEY_FROM = `FROM treasury_movement m
    JOIN treasury_account a ON a.id = m.account_id AND a.kind IN ('cash', 'bank', 'pos')`;
  const movementsWhere = ({
    search = "",
    from = "",
    to = "9999",
    till,
  }: {
    readonly till?: string | undefined;
    readonly search?: string | undefined;
    readonly from?: string | undefined;
    readonly to?: string | undefined;
  }) => {
    const found = searchClause(
      `customfield_fold(COALESCE(m.party_name, '') || ' ' || COALESCE(m.description, '')
        || ' ' || COALESCE((SELECT n.name FROM party_account n WHERE n.id = m.party_account_id), ''))`,
      spacedPlate(search)
    );
    return {
      sql: `m.deleted_at IS NULL AND m.date >= ? AND m.date <= ?
        ${till === undefined ? "" : "AND a.kind = ?"}
        ${found.sql === "" ? "" : `AND (${found.sql})`}`,
      params: [
        from,
        to,
        ...(till === undefined ? [] : [till]),
        ...found.params,
      ],
    };
  };
  /** What the account of each of these movements held once it was written, by movement. */
  const balancesAfter = (
    rows: readonly { readonly id: string; readonly date: string }[]
  ): ReadonlyMap<string, number> => {
    // The rows run from the newest to the oldest: only their days are gone through one by one.
    const newest = rows[0]?.date ?? "";
    const oldest = rows.at(-1)?.date ?? "";
    return new Map(
      (
        db
          .prepare(
            `WITH earlier AS (SELECT account_id, SUM(amount) AS held FROM treasury_movement
                WHERE deleted_at IS NULL AND date < ?1 GROUP BY account_id),
              each AS (SELECT id, account_id, SUM(amount) OVER (PARTITION BY account_id
                  ORDER BY date, created_at, id ROWS UNBOUNDED PRECEDING) AS moved
                FROM treasury_movement WHERE deleted_at IS NULL AND date BETWEEN ?1 AND ?2)
             SELECT each.id AS id, moved + COALESCE(earlier.held, 0) AS held
               FROM each LEFT JOIN earlier ON earlier.account_id = each.account_id
              WHERE each.id IN (SELECT value FROM json_each(?3))`
          )
          .all(oldest, newest, JSON.stringify(rows.map(({ id }) => id))) as {
          id: string;
          held: number;
        }[]
      ).map(({ id, held }) => [id, held])
    );
  };

  const handwritten = operationTable(world, "billing", {
    "billing.invoice.fromWorkOrder": operation({
      input: z.object({ workOrder: id }),
      undo: "Fatura taslağı hazırlandı",
      run: ({ workOrder: orderId }) => draftInvoices(orderId),
    }),
    // Fatura kes: the job's invoices, one a payer, made out to the payer or to who is chosen; all of
    // them or none.
    "billing.invoice.issueWorkOrder": operation({
      input: z.object({
        workOrder: id,
        recipients: RECIPIENTS,
        exemption: EXEMPTION,
      }),
      write: true,
      run: ({ workOrder: orderId, recipients, exemption }) =>
        issueOrder(orderId, recipients, exemption).map((invoice) => ({
          id: invoice.id,
          number: invoice.number,
        })),
    }),
    // Who the job's invoices still to be issued are for: the choice's defaults.
    "billing.invoice.payers": operation({
      input: z.object({ workOrder: id }),
      run: ({ workOrder: orderId }) => {
        const order = requiredOrder(orderId);
        return [
          ...new Set(uninvoiced(order).map(({ account }) => account)),
        ].map((account) => ({
          account,
          name: namedAccount(world, account).name,
        }));
      },
    }),
    // What an invoice is of, as its paper lists it, and what stands between the lines and the
    // subtotal (a discount): the invoice's page.
    "billing.invoice.lines": operation({
      input: z.object({ invoice: id }),
      run: ({ invoice: invoiceId }) => {
        const invoice = requiredInvoice(invoiceId);
        const before = breakdownRows(invoice).filter(
          ({ kind }) => kind === "lines" || kind === "discount"
        );
        return {
          lines: documentRecordLines(invoice),
          before: before.length === 1 ? [] : before,
        };
      },
    }),
    // The lines without VAT of the invoices still to be issued: whether their form asks why.
    "billing.invoice.untaxed": operation({
      input: z.object({ workOrder: id }),
      run: ({ workOrder: orderId }) => {
        const order = requiredOrder(orderId);
        return untaxedLines(
          uninvoiced(order).flatMap(({ plan }) =>
            plan.lines.map((line) => issuedLine(order, line))
          )
        );
      },
    }),
    // Proforma yazdır (ux/oto-servis.md 1.2): the work order's counted lines as a proforma per
    // payer, final at once; the one made before is printed again while it still says the same
    // and is valid. It posts no debt (`unpostedTypes`).
    "billing.proforma.fromWorkOrder": operation({
      input: z.object({ workOrder: id }),
      write: true,
      run: ({ workOrder: orderId }) => {
        const order = requiredOrder(orderId);
        if ((NO_PROFORMA_STATES as readonly string[]).includes(order.status))
          throw serviceError("WRONG_STATUS", world.texts.proformaClosed, {
            details: { reason: "proformaClosed" },
          });
        const plans = plansOf(order).filter(
          ({ plan }) => plan.lines.length > 0
        );
        if (plans.length === 0)
          throw serviceError("INVALID", world.texts.proformaNoLines, {
            details: { reason: "proformaNoLines" },
          });
        const today = world.today();
        return plans.map(({ account, plan }) => {
          const lines = plan.lines.map((line) => invoiceLine(order, line));
          const discount = debts.discountOn(order, plan);
          const wanted = lines.map(lineKey).join("\n");
          const same = documents
            .list({
              types: [PROFORMA],
              origin: { type: WORK_ORDER_TYPE, id: order.id },
              accountId: account,
              status: ["final"],
            })
            // Every proforma the engine makes has its day.
            .rows.filter((row) => (row.validUntil as string) >= today)
            .map((row) => documents.get(row.id) as CommercialDocument)
            .find(
              (made) =>
                made.pricesIncludeVat === amounts.isVatIncluded(order.id) &&
                JSON.stringify(made.documentDiscountInput) ===
                  JSON.stringify(discount) &&
                made.lines.map(lineKey).join("\n") === wanted
            );
          if (same !== undefined) return same.id;
          const draft = documents.createDraft({
            type: PROFORMA,
            date: today,
            validUntil: addDays(today, PROFORMA_VALID_DAYS),
            accountId: account,
            origin: { type: WORK_ORDER_TYPE, id: order.id },
            note: orderNote(order),
            pricesIncludeVat: amounts.isVatIncluded(order.id),
            documentDiscount: discount,
            lines,
          });
          return documents.finalize(draft.id, draft.version).id;
        });
      },
    }),
    "billing.proforma.list": operation({
      input: z.object({ workOrder: id }),
      run: ({ workOrder: orderId }) =>
        documents
          .list({
            types: [PROFORMA],
            origin: { type: WORK_ORDER_TYPE, id: requiredOrder(orderId).id },
            status: ["final"],
          })
          .rows.map((row) => ({
            id: row.id,
            number: row.number,
            date: row.date,
            validUntil: row.validUntil,
            // A proforma is made for an account, so it names its party.
            party: (row.party as { name: string }).name,
            payable: row.totals.payable,
          })),
    }),
    "billing.invoice.issue": operation({
      input: z.object({
        invoices: z.array(z.object({ id, version })).min(1),
        exemption: EXEMPTION,
      }),
      write: true,
      run: ({ invoices, exemption }) =>
        invoices.map((draft) => {
          const invoice = issueDraft(draft, exemption);
          return {
            id: invoice.id,
            number: invoice.number,
            payable: invoice.totals.payable,
          };
        }),
    }),
    // The invoice alone is taken back (its number is never given again): the work stays handed
    // over, its debt and the money taken for it stay as they are, and it can be invoiced again.
    "billing.invoice.cancel": operation({
      input: z.object({ invoice: id }),
      write: true,
      run: ({ invoice: invoiceId }) => {
        const invoice = requiredInvoice(invoiceId);
        if (invoice.status === "cancelled")
          throw serviceError("CONFLICT", world.texts.invoiceCancelled, {
            details: { reason: "invoiceCancelled" },
          });
        const cancelled = cancelInvoice(invoice);
        return { id: cancelled.id, number: cancelled.number };
      },
    }),
    // A payment taken by mistake: the money goes back out of where it came into and the debt it
    // closed is open again. One of a closed till day goes out today, so that day stays as counted.
    "billing.payment.cancel": operation({
      input: z.object({ payment: id }),
      write: true,
      run: ({ payment }) => {
        const movement = treasury.getMovement(payment as never);
        if (
          !(PAYMENT_KINDS as readonly string[]).includes(movement.kind) ||
          movement.reversalOf !== null
        )
          throw serviceError("INVALID", world.texts.notPayment, {
            details: { reason: "notPayment" },
          });
        const returned = jobs.cancelling(movement.partyMovementId as string);
        treasury.takeBack(movement.id, {
          reason: world.texts.paymentCancelReason.replace(
            "{number}",
            // Every collection and deposit has its receipt number.
            movement.number as string
          ),
        });
        const order =
          movement.sourceType === WORK_ORDER_TYPE
            ? workOrders.getWorkOrder({ id: movement.sourceId as string })
            : null;
        returned();
        // The debt open again takes what the customer has over from other payments.
        if (order !== null) debts.settleOwn(order);
        else party.ledger.settle(movement.partyAccountId as never);
        return { id: movement.id, number: movement.number };
      },
    }),
    "billing.payment.collect": operation({
      input: z.object({
        account: id.optional(),
        workOrder: id.optional(),
        invoice: id.optional(),
        amount: z.number().int().positive(),
        method: z.enum(COLLECT_METHODS),
        till: id.optional(),
        description: z.string().optional(),
        /** Paid at Teslim et: the work order's own debt is closed first. */
        ownFirst: z.boolean().default(false),
        /** What was asked and answered yes (`details.accept`). */
        accept: z.array(z.string()).default([]),
      }),
      write: true,
      run: ({
        account,
        workOrder: orderId,
        invoice: invoiceId,
        amount,
        method,
        till,
        description,
        ownFirst,
        accept,
      }) => {
        // From the customer, the work order or the invoice alike (UX.md item 8): the payer's
        // account, the oldest debt first (ORTAK §17), a part of it as well.
        const invoice =
          invoiceId === undefined ? null : requiredInvoice(invoiceId);
        const order = orderId === undefined ? null : requiredOrder(orderId);
        const accountId =
          (invoice === null ? null : debts.payerOf(invoice)) ??
          order?.customerAccountId ??
          account ??
          null;
        if (accountId === null)
          throw serviceError("INVALID", world.texts.collectAccount, {
            fields: [{ field: "account", message: world.texts.collectAccount }],
            details: { reason: "accountRequired" },
          });
        // More than what is left there is asked of: a zero too many is typed at once.
        const left = leftOn(accountId, order, ownFirst);
        if (left !== null && amount > left && !accept.includes("over_debt"))
          throw serviceError(
            "INVALID",
            world.texts.overDebt
              .replace("{left}", tl(left))
              .replace("{amount}", tl(amount)),
            { details: { reason: "overDebt", accept: "over_debt", left } }
          );
        const said = description ?? paidFor(invoice, order) ?? "";
        if (ownFirst && order !== null) {
          const own = treasury.recordMovement({
            accountId: accountFor(method, till),
            kind: "collection",
            amount: amount as never,
            date: world.today(),
            method,
            partyAccountId: accountId as never,
            sourceType: WORK_ORDER_TYPE,
            sourceId: order.id,
            description: said,
          });
          debts.settleOwn(order);
          return { id: own.id, number: own.number };
        }
        const done = party.ledger.collect({
          accountId: accountId as never,
          date: world.today(),
          amount: amount as never,
          cashAccountId: accountFor(method, till),
          method,
          description: said,
          allocate: "oldest",
        });
        const movement = treasury.getMovement(done.cash.sourceId as never);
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
        // A down payment: the cash comes in and the customer's ledger is credited; its receipt is
        // the deposit's.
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
        // A deposit closes its work order's debt, once it has one; the rest the oldest.
        debts.settleOwn(order);
        return { id: movement.id, number: movement.number };
      },
    }),
    // The customer's account (cari kart, UX.md item 8): its state, its statement, the debtors.
    "billing.account.state": operation({
      input: z.object({ account: id }),
      run: ({ account }) => {
        customerOf(account);
        return debts.state(account);
      },
    }),
    "billing.statement": operation({
      input: z.object({
        account: id,
        from: day.optional(),
        to: day.optional(),
      }),
      run: ({ account, from, to }) => {
        customerOf(account);
        if (from !== undefined && to !== undefined && from > to)
          throw serviceError("INVALID", world.texts.periodDays, {
            fields: [{ field: "to", message: world.texts.periodDays }],
            details: { reason: "periodDays" },
          });
        return debts.statement(account, { from, to });
      },
    }),
    // Ödenmemiş: what is owed of a job that is over, by its invoice, else by the job itself.
    "billing.unpaid": operation({
      input: z.object({
        ...DAYS_ASKED,
        offset: z.number().int().min(0).default(0),
        limit: z.number().int().min(1).max(1000).default(200),
      }),
      run: ({ offset, limit, ...asked }) => {
        const all = [
          ...unpaidInvoices(asked.search)
            .filter(isOnDays(asked))
            .map((row) => ({ row, isJob: false })),
          ...unpaidJobs(asked.search)
            .filter(isOnDays(asked))
            .map((row) => ({ row, isJob: true })),
        ].sort((one, two) => two.row.date.localeCompare(one.row.date));
        return {
          rows: all
            .slice(offset, offset + limit)
            .map(({ row, isJob }) =>
              isJob ? row : invoiceRow(requiredInvoice(row.id))
            ),
          total: all.length,
        };
      },
    }),
    // What the unpaid lists come to: how many, their amounts and what is left of them.
    "billing.unpaidTotals": operation({
      input: z.object(DAYS_ASKED),
      run: (asked) => {
        const rows = [
          ...unpaidInvoices(asked.search)
            .filter(isOnDays(asked))
            .map((row) => ({
              payable: row.payable,
              open: Number(debts.invoiceOpen(row)),
            })),
          ...unpaidJobs(asked.search)
            .filter(isOnDays(asked))
            .map((row) => ({ payable: row.payable, open: row.open_amount })),
        ];
        return {
          count: rows.length,
          amount: rows.reduce((sum, { payable }) => sum + payable, 0),
          open: rows.reduce((sum, { open }) => sum + open, 0),
        };
      },
    }),
    // The issued invoices of the days: how many, their amounts and what is left of them; and how many
    // of the list's rows are cancelled.
    "billing.invoiceTotals": operation({
      input: z.object(DAYS_ASKED),
      run: ({ search, from, to }) => {
        const found = searchedDocuments(db, search);
        const { count, amount, cancelled } = db
          .prepare(
            `SELECT COUNT(*) FILTER (WHERE ${STANDS_SQL}) AS count,
                COALESCE(SUM(d.payable_amount) FILTER (WHERE ${STANDS_SQL}), 0) AS amount,
                COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM commercialdocument_event back
                  WHERE back.document_id = d.id AND back.kind = 'cancelled')) AS cancelled
               FROM commercialdocument_document d
              WHERE d.type = '${SALES_INVOICE}' AND d.status = 'final' AND d.deleted_at IS NULL
                AND d.date >= ? AND d.date <= ? ${found.sql}`
          )
          .get(from ?? "", to ?? "9999", ...found.params) as {
          count: number;
          amount: number;
          cancelled: number;
        };
        return {
          count,
          amount,
          cancelled,
          open: unpaidInvoices(search)
            .filter(isOnDays({ from, to }))
            .reduce((sum, row) => sum + Number(debts.invoiceOpen(row)), 0),
        };
      },
    }),
    "billing.debtors": operation({
      input: z
        .object({
          search: z.string().optional(),
          overdueOnly: z.boolean().optional(),
          offset: z.number().int().min(0).optional(),
          limit: z.number().int().min(1).max(2000).optional(),
        })
        .optional(),
      run: (query) => {
        const today = world.today();
        const { rows, total } = party.ledger.debtors({
          today,
          // The overdue first (the most days), then the biggest debts.
          sort: "overdue",
          ...(query?.search === undefined || query.search.trim() === ""
            ? {}
            : { search: query.search }),
          ...(query?.overdueOnly === true ? { overdueOnly: true } : {}),
          ...(query?.offset === undefined ? {} : { offset: query.offset }),
          ...(query?.limit === undefined ? {} : { limit: query.limit }),
        });
        const figuresOf = accountFigures(world)(
          rows.map((row) => row.accountId)
        );
        const phones = new Map(
          (
            world.engine.context.db
              .prepare(
                `SELECT a.id AS id, COALESCE(c.phone, '') AS phone FROM party_account a
                   JOIN party_contact c ON c.id = a.contact_id
                  WHERE a.id IN (SELECT value FROM json_each(?))`
              )
              .all(JSON.stringify(rows.map((row) => row.accountId))) as {
              id: string;
              phone: string;
            }[]
          ).map(({ id: account, phone }) => [account, phone])
        );
        return {
          rows: rows.map((row) => ({
            ...figuresOf(row.accountId),
            account: row.accountId,
            name: row.name,
            phone: phones.get(row.accountId) as string,
            balance: row.balance,
            oldestOpenDate: row.oldestOpenDate,
            dueDate: row.dueDate,
            overdueDays: row.overdueDays,
          })),
          total,
        };
      },
    }),
    // Bugün's "Borçlu müşteriler": what the customers owe, and how much of it is overdue.
    "billing.receivables": operation({
      input: z.object({}).optional(),
      run: () => {
        // Every debtor of `billing.debtors`, summed by the file itself.
        const row = world.engine.context.db
          .prepare(
            `WITH due AS (
               SELECT o.account_id, MIN(d.due_on) AS due_on
               FROM party_open_item o JOIN party_movement m ON m.id = o.movement_id
               JOIN party_item_due d ON d.movement_id = m.id AND d.deleted_at IS NULL
               WHERE m.side = 'debit' GROUP BY o.account_id),
             owed AS (
               SELECT b.debit - b.credit AS balance, COALESCE(due.due_on < ?, 0) AS is_late
               FROM party_balance b
               JOIN party_account a ON a.id = b.account_id AND a.deleted_at IS NULL
               JOIN party_contact c ON c.id = a.contact_id AND c.deleted_at IS NULL
               LEFT JOIN due ON due.account_id = a.id
               WHERE b.debit > b.credit)
             SELECT COUNT(*) AS count, COALESCE(SUM(balance), 0) AS amount,
               COALESCE(SUM(is_late), 0) AS late,
               COALESCE(SUM(balance * is_late), 0) AS late_amount
             FROM owed`
          )
          .get(world.today()) as {
          count: number;
          amount: number;
          late: number;
          late_amount: number;
        };
        return {
          count: row.count,
          amount: row.amount,
          overdue: { count: row.late, amount: row.late_amount },
        };
      },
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
        // A count other than what the till holds is a difference: it needs its reason, which
        // domain-treasury keeps in the journal beside its difference line.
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
          ...(note === undefined ? {} : { note }),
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
        /** What the screen said the till should hold: refused when it no longer does. */
        expected: z.number().int().optional(),
        breakdown: z
          .array(z.object({ value: kurus, count: z.number().int().min(0) }))
          .optional(),
        note: z.string().nullable().optional(),
        handoverTill: id.optional(),
        accept: ACCEPT,
      }),
      write: true,
      run: ({
        session,
        counted,
        expected,
        breakdown,
        note,
        handoverTill,
        accept,
      }) =>
        treasury.closeSession({
          accept,
          sessionId: session as never,
          date: world.today(),
          ...(counted === undefined ? {} : { counted: counted as never }),
          ...(expected === undefined ? {} : { expected: expected as never }),
          ...(breakdown === undefined ? {} : { breakdown: breakdown as never }),
          ...(note === undefined ? {} : { note }),
          ...(handoverTill === undefined
            ? {}
            : { handover: { accountId: tillOf(handoverTill) } }),
        }),
    }),
    "billing.cashSession.closed": operation({
      input: z
        .object({ limit: z.number().int().min(1).max(1000).default(100) })
        .default({ limit: 100 }),
      run: ({ limit }) =>
        db
          .prepare(
            `SELECT s.id AS id, s.closing_date AS date, a.name AS account, s.counted AS counted,
               s.difference AS difference, s.removed AS removed,
               s.id = (SELECT l.id FROM treasury_session l
                 WHERE l.account_id = s.account_id AND l.deleted_at IS NULL AND l.status = 'closed'
                 ORDER BY l.closed_at DESC, l.id DESC LIMIT 1) AS isLast
             FROM treasury_session s JOIN treasury_account a ON a.id = s.account_id
             WHERE s.deleted_at IS NULL AND s.status = 'closed'
             ORDER BY s.closed_at DESC, s.id DESC LIMIT ?`
          )
          .all(limit),
    }),
    // A day closed by mistake is open again; its difference line goes with it.
    "billing.cashSession.reopen": operation({
      input: z.object({ session: id }),
      undo: "Gün sonu geri alındı",
      run: ({ session }) => {
        treasury.reopenSession(session as never);
        return {};
      },
    }),
    // "Kasada X · Bankada Y": what the tills, the bank and the card machine hold now.
    "billing.cash.balances": operation({
      input: z.object({}).optional(),
      run: () => {
        const held = { cash: 0, bank: 0, pos: 0 };
        for (const { kind, balance } of treasury.listAccounts({}))
          if (kind in held) held[kind as keyof typeof held] += balance;
        return held;
      },
    }),
    // Para girişi / Para çıkışı: money that is no customer's and no staff member's (rent, power).
    "billing.cash.record": operation({
      input: z.object({
        direction: z.enum(["in", "out"]),
        amount: kurus.refine((value) => value > 0, "Tutarı yazın."),
        description: z
          .string()
          .trim()
          .min(1, "Ne için olduğunu yazın.")
          .max(500),
        date: day,
        method: z.enum(["cash", "wire_transfer"]),
        accept: ACCEPT,
      }),
      write: true,
      run: ({ direction, amount, description, date, method, accept }) => ({
        id: treasury.recordMovement({
          accountId: accountFor(method, undefined),
          kind: direction === "in" ? "income" : "expense",
          amount: amount as never,
          date,
          method,
          description,
          sourceType: TILL_ENTRY,
          // Its own record: nothing else stands behind it.
          sourceId: newId(),
          accept: accept as never,
        }).id,
      }),
    }),
    "billing.cash.takeBack": operation({
      input: z.object({ movement: id }),
      write: true,
      run: ({ movement }) => {
        if (treasury.getMovement(movement as never).sourceType !== TILL_ENTRY)
          throw serviceError("BLOCKED", world.texts.notTillEntry, {
            details: { reason: "notTillEntry" },
          });
        treasury.takeBack(movement as never);
        return {};
      },
    }),
    // The money of the tills and the bank, newest first: collections and deposits in, the staff's
    // payments and the business's staff expenses out (Personel), reversals beside their lines.
    "billing.movements": operation({
      input: z
        .object({
          ...DAYS_ASKED,
          till: TILL_KIND,
          offset: z.number().int().min(0).default(0),
          limit: z.number().int().min(1).max(1000).default(300),
        })
        .prefault({}),
      run: ({ offset, limit, ...asked }) => {
        const where = movementsWhere(asked);
        const { total } = db
          .prepare(`SELECT COUNT(*) AS total ${MONEY_FROM} WHERE ${where.sql}`)
          .get(...where.params) as { total: number };
        const rows = db
          .prepare(
            `SELECT m.id AS id, m.date AS date, a.name AS account, a.kind AS accountKind,
               m.kind AS kind, m.amount AS amount, m.method AS method,
               COALESCE(m.first_amount - m.amount, 0) AS removed,
               COALESCE(NULLIF(m.party_name, ''), c.name, '') AS party, c.id AS customerId,
               COALESCE(m.description, '') AS description,
               COALESCE(m.category, '') AS category, m.reversal_of IS NOT NULL AS isReversal,
               m.document_ref_type IS 'treasury.movement' AS isPaymentCancel,
               m.reversed_by IS NOT NULL AS isReversed,
               m.source_type IS '${TILL_ENTRY}' AS isTillEntry
             ${MONEY_FROM} LEFT JOIN party_account c ON c.id = m.party_account_id
               AND c.deleted_at IS NULL
             WHERE ${where.sql}
             ORDER BY m.date DESC, m.created_at DESC, m.id DESC LIMIT ? OFFSET ?`
          )
          .all(...where.params, limit, offset) as {
          id: string;
          date: string;
          isReversal: number;
          isReversed: number;
          isPaymentCancel: number;
          isTillEntry: number;
        }[];
        const held = balancesAfter(rows);
        return {
          rows: rows.map((row) => ({
            ...row,
            // What its till or bank held after it, whatever is searched for.
            balance: held.get(row.id) as number,
            isReversal: row.isReversal === 1,
            isReversed: row.isReversed === 1,
            // A payment taken back after its till day closed is written as a refund.
            isPaymentCancel: row.isPaymentCancel === 1,
            isTillEntry: row.isTillEntry === 1,
          })),
          total,
        };
      },
    }),
    // What came in and went out over the days asked for.
    "billing.movementTotals": operation({
      input: z.object({
        ...DAYS_ASKED,
        till: TILL_KIND,
        /** Only what came to the business and left it: no opening, transfer or cancelled money. */
        isReal: z.boolean().default(false),
      }),
      run: ({ isReal, ...asked }) => {
        const where = movementsWhere(asked);
        return db
          .prepare(
            `SELECT COUNT(*) AS count,
               COALESCE(SUM(CASE WHEN m.amount > 0 THEN m.amount END), 0) AS "in",
               COALESCE(-SUM(CASE WHEN m.amount < 0 THEN m.amount END), 0) AS out
             ${MONEY_FROM} WHERE ${where.sql}
               ${isReal ? "AND m.kind NOT IN ('opening', 'transfer') AND m.reversed_by IS NULL AND m.reversal_of IS NULL" : ""}`
          )
          .get(...where.params) as { count: number; in: number; out: number };
      },
    }),
  });

  return {
    ...invoiceOps,
    ...seriesOps,
    ...tillOps,
    ...handwritten,
    ...eInvoiceOperations(world),
  };
};

export { billingOperations, COLLECT_METHODS, moneyAccount, PERIOD_REPORT };
