import type { CommercialDocument } from "@handijitcom/domain-commercial-document";
import {
  receiptPrintData,
  TREASURY_RECORD_TYPES,
  treasuryTemplates,
} from "@handijitcom/domain-treasury";
import type { TreasuryAccountId } from "@handijitcom/domain-treasury";
import { isCounted, WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";
import type { WorkOrderCoverage } from "@handijitcom/domain-work-order";
import type { RecordServiceRow } from "@handijitcom/engine-kit";
import {
  INVOICE,
  serviceError,
} from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import { fieldOf } from "../values";
import { notFound } from "../world";
import type { ServiceWorld } from "../world";

const id = z.string().min(1);
const version = z.number().int().min(1);

/** The invoice type of domain-commercial-document the module issues. */
const SALES_INVOICE = "sales_invoice";
/** A document's polymorphic type (its movements' and links' source). */
const DOCUMENT_TYPE = "commercialdocument.document";
/** A work order line's polymorphic type: an invoice line's origin. */
const LINE_TYPE = "workorder.line";

/** The payment methods a collection takes (section 5.2: nakit, kart, havale). */
const COLLECT_METHODS = ["cash", "card", "wire_transfer"] as const;

/**
 * The billing module (`billing`), M1: a work order's invoice draft (`paid` coverage, one draft to
 * the customer; a free revisit has none), its issue (domain-commercial-document's `finalize`,
 * which posts to domain-party's ledger) and a collection (domain-treasury's movement posted to
 * the same ledger and allocated to the invoice). The payer split of the other coverage types,
 * deposits, cash sessions, the day end and the fleet's period invoice are M2 (FAZ4 section 2).
 */
const billingOperations = (world: ServiceWorld): ModuleOps => {
  const { documents, treasury, workOrders, party } = world.services;

  // TODO(owner): the invoice series' three-letter prefix (GİB) and the cash register's name are
  // not in the documents; the module installs `SFT` and "Kasa" at its first start.
  if (world.isModuleOn("billing")) {
    if (documents.series.list({ documentType: SALES_INVOICE }).length === 0)
      documents.series.create({
        prefix: "SFT",
        name: "Satış faturası",
        documentType: SALES_INVOICE,
        isDefault: true,
      });
  }
  /** The till a collection goes to when none is named: the first cash account, made once. */
  const defaultTill = (): TreasuryAccountId =>
    (
      treasury.listAccounts({ kind: "cash" })[0] ??
      treasury.createAccount({ kind: "cash", name: "Kasa" })
    ).id;

  const requiredInvoice = (invoiceId: string): CommercialDocument => {
    const invoice =
      documents.get(invoiceId) ?? notFound(world, "invoice", "invoiceNotFound");
    if (invoice.type !== SALES_INVOICE)
      throw serviceError("WRONG_STATUS", world.texts.notInvoice, {
        details: { reason: "notInvoice" },
      });
    return invoice;
  };

  const invoiceRow = (
    invoice: Omit<CommercialDocument, "lines" | "taxes">
  ): RecordServiceRow => ({
    id: invoice.id,
    version: invoice.version,
    created_at: invoice.createdAt,
    updated_at: invoice.updatedAt,
    deleted_at: null,
    number: invoice.number,
    date: invoice.date,
    due_date: invoice.dueDate,
    account: invoice.accountId,
    party_name: invoice.party?.name ?? null,
    work_order:
      invoice.origin?.type === WORK_ORDER_TYPE ? invoice.origin.id : null,
    status: invoice.status,
    subtotal: invoice.totals.subtotal,
    vat_total: invoice.totals.vatTotal,
    payable: invoice.totals.payable,
    open_amount: invoice.openAmount,
    note: invoice.note,
    finalized_at: invoice.finalizedAt,
  });
  const getInvoice = (invoiceId: string): RecordServiceRow | null => {
    const invoice = documents.get(invoiceId);
    return invoice === null || invoice.type !== SALES_INVOICE
      ? null
      : invoiceRow(invoice);
  };
  const invoiceOps = world.bridge(INVOICE as never, {
    list: ({ search, filters, offset, limit }) => {
      const accounts = (filters.account ?? []) as readonly string[];
      const page = documents.list({
        types: [SALES_INVOICE],
        ...(search === "" ? {} : { search }),
        ...(Array.isArray(filters.status)
          ? { status: filters.status as never }
          : {}),
        // TODO(package): domain-commercial-document lists one account at a time.
        ...(accounts.length === 1 ? { accountId: accounts[0] as string } : {}),
        offset,
        limit,
      });
      return { rows: page.rows.map(invoiceRow), total: page.total };
    },
    get: getInvoice,
    // A draft's day, due day and note; a final invoice refuses (data's DOCUMENT_FINAL).
    save: ({ values, version: stored }, previous) => {
      const value = fieldOf(values, previous);
      return documents.updateDraft(
        (previous as RecordServiceRow).id,
        stored as number,
        {
          date: value("date") as string,
          dueDate: value("due_date") as string | null,
          note: value("note") as string | null,
        }
      ).id;
    },
    remove: ({ id: invoiceId, version: stored }) => {
      documents.removeDraft(invoiceId, stored);
    },
    restore: ({ id: invoiceId, version: stored }) =>
      invoiceRow(documents.restoreDraft(invoiceId, stored)),
  });

  const receiptTemplates = treasuryTemplates();
  if (world.isModuleOn("billing"))
    world.registry.outputs.set("receipt", {
      code: "receipt",
      module: "billing",
      layouts: {
        "A5-landscape": receiptTemplates.receipt,
        "receipt-80": receiptTemplates.receiptRoll,
      },
      data: (movementId, company) =>
        receiptPrintData(treasury.receiptData(movementId as never), {
          company,
        }),
    });

  const handwritten = operationTable(world, "billing", {
    "billing.invoice.fromWorkOrder": operation({
      input: z.object({ workOrder: id }),
      undo: "Fatura taslağı hazırlandı",
      run: ({ workOrder: orderId }) => {
        const order =
          workOrders.getWorkOrder({ id: orderId }) ??
          notFound(world, "workOrder", "workOrderNotFound");
        // TODO(owner): the documents do not say when a work order may be invoiced; the module
        // invoices a completed (delivered, closed) one, whose lines no longer change.
        if (!["completed", "delivered", "closed"].includes(order.status))
          throw serviceError("WRONG_STATUS", world.texts.invoiceNotCompleted, {
            details: { reason: "notCompleted" },
          });
        const origin = { type: WORK_ORDER_TYPE, id: order.id };
        if (
          documents
            .list({ types: [SALES_INVOICE], origin })
            .rows.some((invoice) => invoice.status !== "cancelled")
        )
          throw serviceError("CONFLICT", world.texts.invoiceExists, {
            details: { reason: "invoiceExists" },
          });
        // Every order the engine opens has its coverage (its record requires the type).
        const coverage = (
          workOrders.getCoverage({ workOrderId: order.id }) as WorkOrderCoverage
        ).type;
        // Section 5.2, payer split: a free revisit has no draft; the split of the others is M2.
        if (coverage === "free_revisit") return [];
        if (coverage !== "paid")
          throw serviceError("WRONG_STATUS", world.texts.coverageLater, {
            details: { reason: "payerSplitLater" },
          });
        const lines = workOrders
          .listLines({ workOrderId: order.id })
          .filter((line) => isCounted(line.approvalStatus));
        // A draft whose payer owes nothing is not opened (section 5.2).
        if (lines.every((line) => line.net === 0)) return [];
        const draft = documents.createDraft({
          type: SALES_INVOICE,
          date: world.today(),
          accountId: order.customerAccountId,
          origin,
          lines: lines.map((line) => ({
            description: line.description,
            quantity: line.quantity,
            unitCode: line.unitCode,
            unitPrice: line.unitPrice,
            discountRates: line.discountRate === 0 ? [] : [line.discountRate],
            vatRate: line.vatRate,
            origin: { type: LINE_TYPE, id: line.id },
          })) as never,
        });
        return [draft.id];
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
          accountId: (till as TreasuryAccountId | undefined) ?? defaultTill(),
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
  });

  return { ...invoiceOps, ...handwritten };
};

export { billingOperations };
