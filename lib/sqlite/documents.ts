import type { SqlValue } from "@handijitcom/data/sqlite";
import type {
  CommercialDocument,
  DocumentSortKey,
} from "@handijitcom/domain-commercial-document";
import { documentSearchFilter } from "@handijitcom/domain-commercial-document/sqlite";
import { countedMovementSql } from "@handijitcom/domain-treasury";
import type {
  RecordDefinition,
  RecordServiceRow,
} from "@handijitcom/engine-kit";
import { serviceError } from "@handijitcom/engine-service-and-work-order";

import type { ModuleOps } from "./operation";
import { fieldOf } from "./values";
import { notFound } from "./world";
import type { ServiceWorld } from "./world";

/** A document's polymorphic type (its movements', links' and stock movements' source). */
const DOCUMENT_TYPE = "commercialdocument.document";
const PURCHASE_ORDER_TYPE = "purchase_order";
const PURCHASE_DISPATCH_TYPE = "purchase_dispatch";

/** Whether the document `d` of a query stands: final, neither cancelled nor rejected. */
const STANDS_SQL = `d.status = 'final' AND d.deleted_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM commercialdocument_event taken
    WHERE taken.document_id = d.id AND taken.kind IN ('cancelled', 'rejected'))`;

/**
 * The sales invoices of the days: each on its own day (`step` 1), and one cancelled or rejected on a
 * later day back out on that day (-1), so a day already told never changes; one taken back on its
 * own day is on neither side.
 */
const INVOICE_DAYS_SQL = `SELECT d.id AS document_id, d.date AS day, 1 AS step
    FROM commercialdocument_document d
   WHERE d.status = 'final' AND d.deleted_at IS NULL AND d.type = 'sales_invoice'
     AND NOT EXISTS (SELECT 1 FROM commercialdocument_event taken
       WHERE taken.document_id = d.id AND taken.kind IN ('cancelled', 'rejected')
         AND taken.date <= d.date)
  UNION ALL
  SELECT d.id, MIN(taken.date), -1
    FROM commercialdocument_document d
    JOIN commercialdocument_event taken ON taken.document_id = d.id
      AND taken.kind IN ('cancelled', 'rejected')
   WHERE d.status = 'final' AND d.deleted_at IS NULL AND d.type = 'sales_invoice'
   GROUP BY d.id HAVING MIN(taken.date) > d.date`;

/** Whether the payment `m` of a query was taken back after its till day closed (a refund). */
const REFUNDED_SQL = `EXISTS (SELECT 1 FROM treasury_movement back
  WHERE back.document_ref_type = 'treasury.movement' AND back.document_ref_id = m.id
    AND back.kind = 'refund')`;

/**
 * The collections of a day or a period, the movements `m` of a query: a payment cancelled on a later
 * day stays on the day it was taken and goes out on the day it was cancelled (domain-treasury's one
 * rule), so a day already reported does not change.
 */
const COLLECTED_SQL = `m.deleted_at IS NULL AND ${countedMovementSql("m")}
  AND m.kind IN ('collection', 'down_payment', 'refund')`;

/** A document's header and amounts as a document record's row (an invoice, a purchase order). */
type DocumentRow = (
  document: Omit<CommercialDocument, "lines" | "taxes">
) => RecordServiceRow;

/** The row fields every document record has; a record adds its own (`extra`). */
const documentRow =
  (
    extra: (
      document: Omit<CommercialDocument, "lines" | "taxes">
    ) => Record<string, unknown>
  ): DocumentRow =>
  (document) => ({
    id: document.id,
    version: document.version,
    created_at: document.createdAt,
    updated_at: document.updatedAt,
    deleted_at: null,
    number: document.number,
    date: document.date,
    account: document.accountId,
    party_name: document.party?.name ?? null,
    status: document.status,
    subtotal: document.totals.subtotal,
    vat_total: document.totals.vatTotal,
    payable: document.totals.payable,
    note: document.note,
    finalized_at: document.finalizedAt,
    ...extra(document),
  });

/** What the package orders by, by the record's column. */
const SORT_KEYS: Readonly<Record<string, DocumentSortKey>> = {
  number: "number",
  date: "date",
  party_name: "party",
  status: "status",
};

/**
 * A document record of one domain-commercial-document type over the package's service (an
 * invoice, a purchase order): its list (search, state, account and origin filters, every order), its row, a
 * draft's header saved (`header` names the fields a record changes; a final document refuses,
 * data's `DOCUMENT_FINAL`), a draft removed and brought back.
 */
const documentRecordOps = (
  world: ServiceWorld,
  {
    definition,
    type,
    row,
    header,
    origin,
  }: {
    readonly definition: RecordDefinition;
    readonly type: string;
    readonly row: DocumentRow;
    readonly header: (
      value: (field: string) => unknown
    ) => Readonly<Record<string, unknown>>;
    /** The record type a `work-order` filter names as the documents' origin. */
    readonly origin?: string;
  }
): ModuleOps => {
  const { documents } = world.services;
  return world.bridge(definition, {
    list: ({ search, filters, sort, offset, limit }) => {
      const accounts = (filters.account ?? []) as readonly string[];
      const origins = (filters["work-order"] ?? []) as readonly string[];
      const days = (filters.date ?? {}) as {
        readonly from?: string | null;
        readonly to?: string | null;
      };
      const page = documents.list({
        types: [type],
        ...(search === "" ? {} : { search: spacedPlate(search) }),
        ...(Array.isArray(filters.status)
          ? { status: filters.status as never }
          : {}),
        ...(accounts.length === 0 ? {} : { accountIds: accounts }),
        ...(days.from == null ? {} : { dateFrom: days.from }),
        ...(days.to == null ? {} : { dateTo: days.to }),
        ...(origin !== undefined && typeof origins[0] === "string"
          ? { origin: { type: origin, id: origins[0] } }
          : {}),
        sort: {
          by: SORT_KEYS[sort.field] as DocumentSortKey,
          direction: sort.direction,
        },
        offset,
        limit,
      });
      return { rows: page.rows.map(row), total: page.total };
    },
    get: (id) => {
      const document = documents.get(id);
      return document === null || document.type !== type ? null : row(document);
    },
    save: ({ values, version }, previous) =>
      documents.updateDraft(
        (previous as RecordServiceRow).id,
        version as number,
        header(fieldOf(values, previous)) as never
      ).id,
    remove: ({ id, version }) => {
      documents.removeDraft(id, version);
    },
    restore: ({ id, version }) => row(documents.restoreDraft(id, version)),
  });
};

/** A plate typed without its spaces as the documents have it ("34abc123" is "34 abc 123"). */
const spacedPlate = (search: string): string =>
  search.replace(
    /^\s*(\d{2})([a-zçğıöşü]{1,3})(\d{0,5})\s*$/iu,
    (_all, province: string, letters: string, digits: string) =>
      `${province} ${letters} ${digits}`.trim()
  );

/** The package's own search as a condition on the documents `d` of a query; "" asks nothing. */
const searchedDocuments = (
  db: ServiceWorld["engine"]["context"]["db"],
  search = ""
): { readonly sql: string; readonly params: readonly SqlValue[] } => {
  const found = documentSearchFilter(
    {
      all: <T>(sql: string, ...params: SqlValue[]) =>
        db.prepare(sql).all(...params) as T[],
    },
    spacedPlate(search),
    "d"
  );
  return found === null
    ? { sql: "", params: [] }
    : { sql: `AND ${found.sql}`, params: found.params };
};

/** A document of `type`; another is refused `WRONG_STATUS` with `reason`. */
const requiredDocument = (
  world: ServiceWorld,
  id: string,
  type: string,
  refusal: {
    readonly message: string;
    readonly reason: string;
    /** The field and reason of a document that is not there. */
    readonly missing: readonly [string, string];
  }
): CommercialDocument => {
  const document =
    world.services.documents.get(id) ?? notFound(world, ...refusal.missing);
  if (document.type !== type)
    throw serviceError("WRONG_STATUS", refusal.message, {
      details: { reason: refusal.reason },
    });
  return document;
};

/** A series of a document type made once (a preset Settings changes). */
const ensureSeries = (
  world: ServiceWorld,
  series: {
    readonly prefix: string;
    readonly name: string;
    readonly type: string;
  }
): void => {
  const { documents } = world.services;
  if (documents.series.list({ documentType: series.type }).length === 0)
    documents.series.create({
      prefix: series.prefix,
      name: series.name,
      documentType: series.type,
      isDefault: true,
    });
};

export type { DocumentRow };
export {
  COLLECTED_SQL,
  DOCUMENT_TYPE,
  PURCHASE_DISPATCH_TYPE,
  PURCHASE_ORDER_TYPE,
  documentRecordOps,
  documentRow,
  ensureSeries,
  REFUNDED_SQL,
  requiredDocument,
  searchedDocuments,
  spacedPlate,
  INVOICE_DAYS_SQL,
  STANDS_SQL,
};
