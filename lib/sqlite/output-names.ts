import { periodFileDetail } from "@handijitcom/app-kit";
import type { OutputName } from "@handijitcom/doc-template/sqlite";
import type { Item } from "@handijitcom/domain-safekeeping";
import type { ServiceOutputCode } from "@handijitcom/engine-service-and-work-order";

import { namedAccount } from "./named-account";
import { shownCode } from "./object-card";
import type { ServiceWorld } from "./world";

type Params = Readonly<Record<string, unknown>>;
type NameOf = (record: string, params: Params, printed: Params) => OutputName;

/** A treasury receipt's own words by what the money was. */
const RECEIPTS: Readonly<Record<string, string>> = {
  down_payment: "Kapora makbuzu",
  refund: "Ödeme makbuzu",
};

/**
 * What the file of each output is called: whose or what's it is (a plate, else its customer), the
 * paper's name, its number or its days (`34-abc-123-is-emri-ie000038`). A list of the firm's own has no
 * one it belongs to: its day tells it from the next one.
 */
const outputNames = (
  world: ServiceWorld
): Readonly<Record<ServiceOutputCode, NameOf>> => {
  const { db } = world.engine.context;
  const today = (): string => world.today();
  const textOf = (sql: string, id: string): string | null =>
    (db.prepare(sql).get(id) as { text: string | null }).text;
  const accountName = (id: string): string => namedAccount(world, id).name;
  const personName = (id: string): string | null =>
    textOf("SELECT name AS text FROM employee_staff WHERE id = ?", id);
  /** An object as people call it; null for one of no plate and no number. */
  const objectName = (id: string | null): string | null => {
    if (id === null) return null;
    const code = textOf(
      "SELECT code AS text FROM asset_object WHERE id = ?",
      id
    );
    return code === null || code === "" ? null : shownCode(world, id, code);
  };

  const ofJob =
    (document: () => string): NameOf =>
    (record) => {
      const job = db
        .prepare(
          `SELECT code, object_id AS object, customer_account_id AS account
             FROM workorder_work_order WHERE id = ?`
        )
        .get(record) as
        { code: string; object: string | null; account: string } | undefined;
      // A paper of no job (the photos of a record that is gone) goes by its own name.
      if (job === undefined) return { of: null, document: document() };
      return {
        of: objectName(job.object) ?? accountName(job.account),
        document: document(),
        detail: job.code,
      };
    };
  const ofDocument =
    (document: string): NameOf =>
    (record) => {
      const paper = db
        .prepare(
          `SELECT number, date, account_id AS account FROM commercialdocument_document
            WHERE id = ?`
        )
        .get(record) as {
        number: string | null;
        date: string;
        account: string;
      };
      return {
        of: accountName(paper.account),
        document,
        detail: paper.number ?? paper.date,
      };
    };
  const daysOf = ({ from, to }: Params): string =>
    periodFileDetail(
      {
        from: typeof from === "string" ? from : null,
        to: typeof to === "string" ? to : null,
      },
      today()
    );

  return {
    "work-order": ofJob(() => world.term("workOrder")),
    "intake-receipt": ofJob(() => "Kabul fişi"),
    "delivery-receipt": ofJob(() => "Teslim fişi"),
    "service-report": ofJob(() => "Servis raporu"),
    comparison: ofJob(() => "Onarım özeti"),
    "field-form": ofJob(() => "Saha formu"),
    "installation-report": ofJob(() => "Kurulum tutanağı"),
    invoice: ofDocument("Fatura"),
    proforma: ofDocument("Proforma"),
    quote: ofDocument("Teklif"),
    "purchase-order": ofDocument("Sipariş"),
    receipt: (record) => {
      const { movementKind, partyName, number } =
        world.services.treasury.receiptData(record as never);
      return {
        of: partyName,
        document: RECEIPTS[movementKind ?? ""] ?? "Tahsilat makbuzu",
        detail: number,
      };
    },
    "account-statement": (record, params) => ({
      of: accountName(record),
      document: "Hesap dökümü",
      detail: daysOf(params),
    }),
    "supplier-statement": (record, params) => ({
      of: accountName(record),
      document: "Hesap dökümü",
      detail: daysOf(params),
    }),
    "period-report": (record, params) => ({
      of: accountName(record),
      document: "Servis dökümü",
      detail: daysOf(params),
    }),
    "staff-statement": (record, params) => ({
      of: personName(record),
      document: "Hesap dökümü",
      detail: typeof params.month === "string" ? params.month : daysOf(params),
    }),
    "commission-statement": (record, params) => {
      const { from, to } = db
        .prepare(
          `SELECT starts_on AS "from", ends_on AS "to" FROM commission_period WHERE id = ?`
        )
        .get(record) as { from: string; to: string };
      return {
        of:
          typeof params.employee === "string"
            ? personName(params.employee)
            : null,
        document: "Prim dökümü",
        detail: daysOf({ from, to }),
      };
    },
    "cash-close": (record) => {
      const { till, date } = db
        .prepare(
          `SELECT a.name AS till, s.closing_date AS date FROM treasury_session s
             JOIN treasury_account a ON a.id = s.account_id WHERE s.id = ?`
        )
        .get(record) as { till: string; date: string };
      return { of: till, document: "Gün sonu", detail: date };
    },
    "brand-claims": (record, params) => ({
      of: textOf("SELECT name AS text FROM service_brand WHERE id = ?", record),
      document: "Marka hakedişi",
      detail: String(params.period),
    }),
    "external-dispatch": (record) => {
      const { job, detail } = db
        .prepare(
          `SELECT work_order_id AS job, dispatch_no AS detail FROM service_external_job
            WHERE id = ?`
        )
        .get(record) as { job: string; detail: string };
      return { ...ofJob(() => "Dış servis sevk fişi")(job, {}, {}), detail };
    },
    "safekeeping-receipt": (record, _params, printed) => {
      // Handed over, put away and to be fetched are slips of their own names.
      const heading = (printed.document as { title: string }).title;
      const title =
        heading.slice(0, 1) + heading.slice(1).toLocaleLowerCase("tr-TR");
      // A list to be fetched is of several customers' goods (its record is their ids).
      if (record.includes(",")) return { document: title, detail: today() };
      const item = world.services.safekeeping.get(record as never) as Item;
      return {
        of: objectName(item.asset?.id ?? null) ?? item.accountName,
        document: title,
        detail: item.labelCode,
      };
    },
    "call-list": () => ({ document: "Arama listesi", detail: today() }),
    "day-list": (record, params) => ({
      of: textOf(
        "SELECT name AS text FROM scheduling_resource WHERE id = ?",
        record
      ),
      document: "Günlük iş listesi",
      detail: String(params.day),
    }),
    label: (record, params) => ({
      of: (
        world.registry.labels.get(String(params.kind)) as (id: string) => {
          title: string;
        }
      )(record).title,
      document: "Etiket",
    }),
  };
};

export { outputNames };
