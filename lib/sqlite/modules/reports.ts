import { instantToZonedTime } from "@handijitcom/date";
import {
  FIELD_FLOW,
  lineNet,
  WORK_ORDER_TYPE,
  WORKSHOP_FLOW,
} from "@handijitcom/domain-work-order";
import {
  CONTRACT_KIND_OPTIONS,
  COVERAGE_TYPE_OPTIONS,
  LINE_KIND_OPTIONS,
  PART_WAIT_STATUS_OPTIONS,
  PRODUCT_KIND_OPTIONS,
  RECALL_REASON_OPTIONS,
  RECALL_STATUS_OPTIONS,
  SAFEKEEPING_STATUS_OPTIONS,
  SAFEKEEPING_TYPE_OPTIONS,
  SERVICE_MODULE_LIST,
  WORK_ORDER_STATUS_OPTIONS,
} from "@handijitcom/engine-service-and-work-order";
import {
  createReportRegistry,
  defineReport,
  exportFileName,
  initialValues,
  planReport,
  toReportTables,
} from "@handijitcom/report";
import type {
  FilterValues,
  ReportChoice,
  ReportDefinition,
  ReportFilter,
  ReportRequest,
} from "@handijitcom/report";
import {
  reportPrintData,
  reportTemplate,
  toReportDocument,
} from "@handijitcom/report/print";
import { readReport, runReport } from "@handijitcom/report/sqlite";
import { z } from "zod";

import { operation } from "../operation";
import { PLAN_KIND_OPTIONS } from "./maintenance";
import type { OperationSpec } from "../operation";
import { notFound, SYSTEM_ACTOR } from "../world";
import type { ServiceWorld } from "../world";

/** A list of choices as a `CASE` that writes each value's label (an unknown value as it is). */
/** The marks of the sector's words a report names (put in by `localized`). */
const RESOURCE_TERM = "{resource}";
const RESOURCE_LOWER = "{resource.lower}";
/** The work order in the sector's word: "İş emri", a phone repair's "Onarım". */
const WORK_ORDER = "{workOrder}";
const WORK_ORDER_LOWER = "{workOrder.lower}";
const WORK_ORDERS_LOWER = "{workOrder.plural.lower}";
/** Its dative inside a sentence ("iş emrine") and at its head ("İş emrine"). */
const WORK_ORDER_DAT = "{workOrder.dat}";
const WORK_ORDER_DAT_HEAD = "{workOrder.dat.head}";
const CUSTODY_PLURAL = "{custody.plural}";
const labelSql = (
  column: string,
  options: readonly { value: string; label: string }[]
): string =>
  `CASE ${column} ${options
    .map(
      ({ value, label }) =>
        `WHEN '${value}' THEN '${label.replace(/'/g, "''")}'`
    )
    .join(" ")} ELSE ${column} END`;

/** A deferred line's urgency and outcome (domain-work-order's `DEFER_URGENCIES`, outcomes). */
const URGENCY_OPTIONS = [
  { value: "urgent", label: "Acil" },
  { value: "soon", label: "Yakında" },
  { value: "watch", label: "İzlenecek" },
] as const;
const OUTCOME_OPTIONS = [
  { value: "open", label: "Bekliyor" },
  { value: "moved", label: `${WORK_ORDER_DAT_HEAD} taşındı` },
  { value: "abandoned", label: "Vazgeçildi" },
] as const;
/** A payment's method (domain-treasury) and the cash movements of the day end. */
const METHOD_OPTIONS = [
  { value: "cash", label: "Nakit" },
  { value: "card", label: "Kart" },
  { value: "wire_transfer", label: "Havale" },
  { value: "eft", label: "EFT" },
  { value: "cheque", label: "Çek" },
  { value: "promissory_note", label: "Senet" },
  { value: "other", label: "Diğer" },
] as const;
const CASH_KIND_OPTIONS = [
  { value: "collection", label: "Tahsilat" },
  { value: "down_payment", label: "Kapora" },
  { value: "cheque_collection", label: "Çek tahsili" },
] as const;
const APPROVAL_CHANNEL_OPTIONS = [
  { value: "sms", label: "SMS" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "email", label: "E-posta" },
  { value: "phone", label: "Telefon" },
  { value: "in_person", label: "Yüz yüze" },
] as const;
/** The rows of R37: what each row is. */
const STOCK_ROW_OPTIONS = [
  { value: "count", label: "Sayım farkı" },
  { value: "negative", label: "Eksiye düşen stok" },
  { value: "usage", label: `Eksik parçanın kullanıldığı ${WORK_ORDER_LOWER}` },
] as const;

/** A tyre set's seasons as the reports name them. */
const TIRE_SEASON_OPTIONS = [
  { value: "summer", label: "Yaz" },
  { value: "winter", label: "Kış" },
  { value: "all_season", label: "Dört mevsim" },
] as const;

/** The work order states that are done (no longer open work). */
/** A contract's stored status (domain-contract's) in words, as the reports show it. */
const STORED_CONTRACT_STATUS_OPTIONS = [
  { value: "active", label: "Yürürlükte" },
  { value: "ended", label: "Bitti" },
  { value: "terminated", label: "Feshedildi" },
  { value: "not_renewed", label: "Yenilenmedi" },
] as const;
/** A contract visit's status in words (a cancelled one is no visit to keep). */
const VISIT_STATUS_OPTIONS = [
  { value: "planned", label: "Planlandı" },
  { value: "done", label: "Yapıldı" },
  { value: "missed", label: "Yapılmadı" },
] as const;
/** An accrual line's age: paid, not yet due, or how long past its day. */
const ACCRUAL_AGING_OPTIONS = [
  { value: "paid", label: "Ödendi" },
  { value: "not_due", label: "Vadesi gelmedi" },
  { value: "d30", label: "1–30 gün" },
  { value: "d60", label: "31–60 gün" },
  { value: "d90", label: "61–90 gün" },
  { value: "d90plus", label: "90 günden fazla" },
] as const;

const DONE = `('completed', 'delivered', 'closed', 'cancelled')`;
const COMPLETED = `('completed', 'delivered', 'closed')`;
/** A line that counts in a work order's totals. */
const COUNTED = `('not_required', 'approved')`;

// --- Filters every report shares (section 6.5: tarih, usta, iş türü, hesap) ---------------------
const period = (
  column: string,
  label = "Dönem",
  quick?: "required"
): ReportFilter =>
  quick === undefined
    ? { key: "period", label, type: "dateRange", column }
    : {
        key: "period",
        label,
        type: "dateRange",
        required: true,
        default: "month",
        quickRanges: ["today", "last7", "last30", "month", "year", "custom"],
      };
/** A working hours row's minutes (`HH:MM` to `HH:MM`, domain-scheduling's availability). */
const MINUTES_SQL = `((CAST(substr(a.ends_at, 1, 2) AS INTEGER) * 60 + CAST(substr(a.ends_at, 4, 2) AS INTEGER))
  - (CAST(substr(a.starts_at, 1, 2) AS INTEGER) * 60 + CAST(substr(a.starts_at, 4, 2) AS INTEGER)))`;

/** A period that opens on this month: a report too heavy over the whole history (S28). */
const monthly = (column: string, label: string): ReportFilter => ({
  key: "period",
  label,
  type: "dateRange",
  column,
  default: "month",
});
const TYPE: ReportFilter = {
  key: "type",
  label: "İş türü",
  type: "choice",
  column: "type_id",
};
const ACCOUNT: ReportFilter = {
  key: "account",
  label: "Müşteri",
  type: "search",
  column: "account_search",
};
/** The work type of a report that reads it in its own SQL (a summary over days or staff). */
const TYPE_SOURCE: ReportFilter = {
  key: "type",
  label: "İş türü",
  type: "choice",
};
/** A work order's usta: its plan holds it; the source reads the filter. */
const RESOURCE: ReportFilter = {
  key: "resource",
  label: RESOURCE_TERM,
  type: "choice",
};
/** The day a report counts days to (waiting, days left): today unless another is chosen. */
const AS_OF: ReportFilter = {
  key: "as_of",
  label: "Gün",
  type: "date",
  required: true,
  default: "today",
};
const choice = (
  key: string,
  label: string,
  column: string,
  options: readonly { value: string; label: string }[]
): ReportFilter => ({
  key,
  label,
  type: "choice",
  column,
  options: options.map(({ value, label: text }) => ({ value, label: text })),
});

/** The resource filter's SQL over a work order alias, with its two parameters. */
const resourceOf = (
  values: FilterValues,
  alias = "w"
): { sql: string; params: (string | null)[] } => {
  const resource = (values.resource as string | undefined) ?? null;
  return {
    sql: `(? IS NULL OR EXISTS (SELECT 1 FROM scheduling_plan sp
        JOIN scheduling_allocation sa ON sa.owner_type = 'scheduling.plan' AND sa.owner_id = sp.id
        WHERE sp.deleted_at IS NULL AND sp.owner_id = ${alias}.id AND sa.resource_id = ?))`,
    params: [resource, resource],
  };
};
const asOf = (values: FilterValues): string => values.as_of as string;

/** A period's two days, for a source that reads it itself (a required filter: one end at least). */
const daysOf = (values: FilterValues): [string, string] => {
  const range = values.period as { from: string | null; to: string | null };
  const from = (range.from ?? range.to) as string;
  return [from, range.to ?? from];
};

const COUNT = {
  key: "count",
  label: "Adet",
  kind: "integer",
  total: "sum",
} as const;
const money = (key: string, label: string, currency: string = "currency") =>
  ({
    key,
    label,
    kind: "money",
    currency: currency === "TRY" ? "TRY" : { field: currency },
    total: "sum",
    sort: true,
  }) as const;
const day = (key: string, label: string) =>
  ({ key, label, kind: "date", sort: true }) as const;
const text = (key: string, label: string, width?: number) =>
  ({
    key,
    label,
    kind: "text",
    ...(width === undefined ? {} : { width }),
  }) as const;
const code = (key: string, label: string) =>
  ({ key, label, kind: "code", sort: true }) as const;
const integer = (
  key: string,
  label: string,
  aggregate: "sum" | "max" | "min"
) =>
  ({
    key,
    label,
    kind: "integer",
    sort: true,
    ...(aggregate === "sum" ? { total: "sum" as const } : { aggregate }),
  }) as const;

/**
 * The words a report takes from the sector and the program: the object's identity
 * ("Plaka") and its name ("Araç", "araç"), written in the definitions as these marks and put in
 * by `localized` when a report is listed or opened.
 */
const OBJECT_CODE = "{object.code}";
const OBJECT = "{object}";
const OBJECT_LOWER = "{object.lower}";

/** A definition with the marks of its words replaced (its SQL is left as it is). */
const localized = <T>(value: T, words: Readonly<Record<string, string>>): T => {
  if (typeof value === "string")
    return Object.entries(words).reduce<string>(
      (text, [mark, word]) => text.replaceAll(mark, word),
      value
    ) as T;
  if (Array.isArray(value))
    return value.map((item: unknown) => localized(item, words)) as T;
  if (typeof value === "object" && value !== null)
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        key === "source"
          ? localizedSource(item, words)
          : localized(item, words),
      ])
    ) as T;
  return value;
};

/**
 * A report's SQL with the marks of its labels (a `labelSql` CASE, a row kind's word) in the
 * program's words, each a quoted SQL literal's text.
 */
const localizedSource = (
  source: unknown,
  words: Readonly<Record<string, string>>
): unknown => {
  const quoted = Object.fromEntries(
    Object.entries(words).map(([mark, word]) => [
      mark,
      word.replace(/'/g, "''"),
    ])
  );
  if (typeof source === "string") return localized(source, quoted);
  const build = source as (values: FilterValues) => {
    sql: string;
    params?: readonly unknown[];
  };
  return (values: FilterValues) => {
    const built = build(values);
    return { ...built, sql: localized(built.sql, quoted) };
  };
};

/**
 * The marks' words in a program: the object's identity as its types name it (one label for all,
 * "Plaka"; else the general "Kimlik no") and the sector's word for the object.
 */
const reportWords = (world: ServiceWorld): Readonly<Record<string, string>> => {
  const labels = [
    ...new Set(
      world.services.asset.objectTypes
        .list()
        .map((type) => type.identity.code.label)
    ),
  ];
  const object = world.term("object");
  return {
    [OBJECT_CODE]: labels.length === 1 ? (labels[0] as string) : "Kimlik no",
    [OBJECT_LOWER]: object.toLocaleLowerCase("tr"),
    [OBJECT]: object,
    [RESOURCE_TERM]: world.term("resource"),
    [RESOURCE_LOWER]: world.term("resource").toLocaleLowerCase("tr"),
    [WORK_ORDER]: world.term("workOrder"),
    [WORK_ORDER_LOWER]: world.term("workOrder").toLocaleLowerCase("tr"),
    [WORK_ORDERS_LOWER]: world.term("workOrder.plural").toLocaleLowerCase("tr"),
    [WORK_ORDER_DAT]: world.term("workOrder.dat"),
    [WORK_ORDER_DAT_HEAD]: `${world
      .term("workOrder.dat")
      .charAt(0)
      .toLocaleUpperCase("tr")}${world.term("workOrder.dat").slice(1)}`,
    [CUSTODY_PLURAL]: world.term("custody.plural"),
  };
};

/** The joins of a work order row: its type, customer and object. */
const ORDER_JOINS = `JOIN workorder_type t ON t.id = w.type_id
  LEFT JOIN party_account a ON a.id = w.customer_account_id
  LEFT JOIN asset_object o ON o.id = w.object_id`;
const ORDER_COLUMNS = `w.code AS code, COALESCE(a.name, '') AS account,
  COALESCE(a.search, '') AS account_search, COALESCE(service_object_code(o.id, o.code), '') AS object, t.name AS type_name,
  w.type_id AS type_id`;
const ORDER_VIEW = [
  code("code", WORK_ORDER),
  text("account", "Müşteri", 28),
  code("object", OBJECT_CODE),
  text("type_name", "İş türü"),
] as const;

/**
 * The reports of section 6.5 the service engine builds (wave 1; R17 and R23 come with the
 * vehicle stock and the external service), each its owner module's,
 * guarded by that module's read key. `R0n` is the document's code, in the keywords.
 */
/**
 * A report a sector defines on the engine's query (section 6.5, "Sektör paketinde tanımlanan
 * raporlar": kombi servis's fault codes and gas refills): its owner module, its code (`R42`),
 * and its definition as the engine's own.
 */
type SectorReport = Omit<
  ReportDefinition,
  "id" | "group" | "restricted" | "description" | "keywords"
> & {
  readonly module: string;
  readonly no: string;
  readonly description: string;
  readonly keywords: string;
};

/** A report of a module: its id from its code, guarded by its module's read key. */
const report = (
  module: string,
  no: string,
  definition: Omit<SectorReport, "module" | "no">
): ReportDefinition & { readonly module: string } => ({
  ...defineReport({
    ...definition,
    id: `service.${no.toLowerCase()}`,
    group: module,
    restricted: `service.${module}.read`,
    keywords: `${no} ${definition.keywords}`,
  }),
  module,
});

const serviceReports = ({
  settlePlans,
  stages,
  treadMin,
}: {
  /** Works out the plans' days an undo took away, before a report's own SQL reads them. */
  readonly settlePlans: () => void;
  /** The stage sets' stages as `<set>|<stage>` and their labels (the sector's flows). */
  readonly stages: () => readonly { value: string; label: string }[];
  /** The tread a tyre set is worn at (`safekeeping.treadMin`, `Qty4` mm). */
  readonly treadMin: () => number;
}): readonly (ReportDefinition & {
  readonly module: string;
  /** Listed only in a program that keeps tyre sets (`safekeeping.kind`). */
  readonly tyresOnly?: true;
})[] => {
  return [
    report("workorder", "R01", {
      title: "Günlük iş özeti",
      description:
        "Gün gün giren, tamamlanan, teslim edilen ve gün sonunda bekleyen işler; kasaya giren tahsilat.",
      keywords: "kabul teslim kasa",
      source: (values) => {
        const [from, to] = daysOf(values);
        const type = (values.type as string | undefined) ?? null;
        const typed = `(? IS NULL OR w.type_id = ?)`;
        return {
          sql: `WITH RECURSIVE days(day) AS (
              SELECT ? UNION ALL SELECT date(day, '+1 day') FROM days WHERE day < ?)
            SELECT d.day AS id, d.day AS day,
              (SELECT COUNT(*) FROM workorder_work_order w WHERE w.deleted_at IS NULL
                 AND w.status <> 'cancelled' AND w.opened_on = d.day AND ${typed}) AS opened,
              (SELECT COUNT(*) FROM workorder_work_order w WHERE w.deleted_at IS NULL
                 AND w.completed_on = d.day AND ${typed}) AS completed,
              (SELECT COUNT(*) FROM workflow_transition x
                 JOIN workorder_work_order w ON w.id = x.subject_id
                 WHERE x.deleted_at IS NULL AND x.transition_key = 'deliver'
                   AND service_day(x.occurred_at) = d.day AND ${typed}) AS delivered,
              (SELECT COUNT(*) FROM workorder_work_order w WHERE w.deleted_at IS NULL
                 AND w.status <> 'cancelled' AND w.opened_on <= d.day
                 AND (w.completed_on IS NULL OR w.completed_on > d.day) AND ${typed}) AS waiting,
              (SELECT COALESCE(SUM(m.amount_base), 0) FROM treasury_movement m
                 WHERE m.deleted_at IS NULL AND m.kind IN ('collection', 'down_payment')
                   AND m.reversed_by IS NULL AND m.reversal_of IS NULL AND m.date = d.day)
                AS collected
            FROM days d`,
          params: [from, to, ...Array<string | null>(8).fill(type)],
        };
      },
      rowKey: "id",
      columns: [
        day("day", "Gün"),
        integer("opened", "Kabul", "sum"),
        integer("completed", "Tamamlanan", "sum"),
        integer("delivered", "Teslim", "sum"),
        integer("waiting", "Bekleyen (gün sonu)", "max"),
        money("collected", "Tahsilat", "TRY"),
      ],
      filters: [period("", "Dönem", "required"), TYPE_SOURCE],
      sort: { key: "day", direction: "asc" },
    }),
    report("workorder", "R02", {
      title: "Açık işler",
      description: `Bitmemiş ${WORK_ORDERS_LOWER}; durum, aşama ve bekleme günü.`,
      keywords: "durum aşama bekleme",
      source: (values) => {
        const resource = resourceOf(values);
        return {
          sql: `SELECT w.id AS id, ${ORDER_COLUMNS}, w.opened_on AS opened_on, w.status AS status,
              ${labelSql("w.status", WORK_ORDER_STATUS_OPTIONS)} AS status_label,
              COALESCE(${labelSql("t.stage_set || '|' || w.stage", stages())}, '') AS stage_label,
              CAST(julianday(?) - julianday(w.opened_on) AS INTEGER) AS waiting_days,
              COALESCE(tot.gross, 0) AS gross, w.currency AS currency, 1 AS count
            FROM workorder_work_order w ${ORDER_JOINS}
            LEFT JOIN workorder_total tot ON tot.work_order_id = w.id
            WHERE w.deleted_at IS NULL AND w.status NOT IN ${DONE} AND ${resource.sql}`,
          params: [asOf(values), ...resource.params],
        };
      },
      rowKey: "id",
      columns: [
        ...ORDER_VIEW,
        day("opened_on", "Açılış"),
        text("status_label", "Durum"),
        text("stage_label", "Aşama"),
        integer("waiting_days", "Bekleme (gün)", "max"),
        money("gross", "Tutar"),
        COUNT,
      ],
      filters: [
        period("opened_on", "Açılış"),
        choice(
          "status",
          "Durum",
          "status",
          WORK_ORDER_STATUS_OPTIONS.filter(
            (option) => !DONE.includes(`'${option.value}'`)
          )
        ),
        TYPE,
        RESOURCE,
        ACCOUNT,
        AS_OF,
      ],
      groupings: [
        { key: "status", label: "Duruma göre", columns: ["status_label"] },
        { key: "stage", label: "Aşamaya göre", columns: ["stage_label"] },
      ],
      sort: { key: "waiting_days", direction: "desc" },
    }),
    report("approval", "R03", {
      title: "Onay bekleyenler",
      description: `Müşteri onayı bekleyen kalemleri olan ${WORK_ORDERS_LOWER}; onayın istendiği an ve bekleme.`,
      keywords: "müşteri onayı",
      source: (values) => {
        const resource = resourceOf(values);
        return {
          sql: `SELECT q.*, CAST(julianday(?) - julianday(COALESCE(CASE WHEN q.asked_at IS NULL
                THEN NULL ELSE service_day(q.asked_at) END,
                q.opened_on)) AS INTEGER) AS waiting_days
            FROM (SELECT w.id AS id, ${ORDER_COLUMNS}, w.opened_on AS opened_on,
                tot.pending_count AS pending_count, tot.pending_net AS pending_net,
                w.currency AS currency,
                (SELECT MAX(r.created_at) FROM customerapproval_request r
                   WHERE r.deleted_at IS NULL AND r.subject_id = w.id) AS asked_at,
                COALESCE((SELECT ${labelSql("r.channel", APPROVAL_CHANNEL_OPTIONS)}
                   FROM customerapproval_request r WHERE r.deleted_at IS NULL AND r.subject_id = w.id
                   ORDER BY r.created_at DESC, r.id DESC LIMIT 1), '') AS channel
              FROM workorder_work_order w ${ORDER_JOINS}
              JOIN workorder_total tot ON tot.work_order_id = w.id
              WHERE w.deleted_at IS NULL AND w.status NOT IN ${DONE} AND tot.pending_count > 0
                AND ${resource.sql}) q`,
          params: [asOf(values), ...resource.params],
        };
      },
      rowKey: "id",
      columns: [
        ...ORDER_VIEW,
        integer("pending_count", "Bekleyen kalem", "sum"),
        money("pending_net", "Bekleyen tutar"),
        { key: "asked_at", label: "Onay istendi", kind: "instant", sort: true },
        text("channel", "Kanal"),
        integer("waiting_days", "Bekleme (gün)", "max"),
      ],
      filters: [period("opened_on", "Açılış"), TYPE, RESOURCE, ACCOUNT, AS_OF],
      sort: { key: "waiting_days", direction: "desc" },
    }),
    report("parts", "R04", {
      title: "Parça bekleyenler ve bekleme süresi",
      description:
        "Sipariş edilen ya da beklenen parçalar, tedarikçi, beklenen gün ve geçen süre.",
      keywords: "tedarikçi sipariş",
      source: (values) => {
        const resource = resourceOf(values);
        return {
          sql: `SELECT q.*, CAST(julianday(COALESCE(q.arrived_on, ?)) - julianday(q.since)
                AS INTEGER) AS waited_days
            FROM (SELECT pw.id AS id, ${ORDER_COLUMNS}, l.description AS part,
                COALESCE(s.name, '') AS supplier, COALESCE(s.search, '') AS supplier_search,
                pw.status AS status, ${labelSql("pw.status", PART_WAIT_STATUS_OPTIONS)} AS status_label,
                pw.wait_reason AS reason, service_day(pw.created_at) AS since,
                pw.expected_on AS expected_on, CASE WHEN pw.arrived_at IS NULL THEN NULL
                  ELSE service_day(pw.arrived_at) END AS arrived_on, 1 AS count
              FROM service_part_wait pw
              JOIN workorder_line l ON l.id = pw.work_order_line_id
              JOIN workorder_work_order w ON w.id = l.work_order_id ${ORDER_JOINS}
              LEFT JOIN party_account s ON s.id = pw.supplier_account_id
              WHERE pw.deleted_at IS NULL AND pw.status <> 'cancelled' AND ${resource.sql}) q`,
          params: [asOf(values), ...resource.params],
        };
      },
      rowKey: "id",
      columns: [
        code("code", WORK_ORDER),
        code("object", OBJECT_CODE),
        text("part", "Parça", 32),
        text("supplier", "Tedarikçi", 24),
        text("status_label", "Durum"),
        day("since", "Bekleme başladı"),
        day("expected_on", "Beklenen gün"),
        day("arrived_on", "Geldi"),
        integer("waited_days", "Bekleme (gün)", "max"),
        COUNT,
      ],
      filters: [
        period("since", "Bekleme başladı"),
        choice(
          "status",
          "Durum",
          "status",
          PART_WAIT_STATUS_OPTIONS.filter(
            (option) => option.value !== "cancelled"
          )
        ),
        {
          key: "supplier",
          label: "Tedarikçi",
          type: "search",
          column: "supplier_search",
        },
        TYPE,
        RESOURCE,
        ACCOUNT,
        AS_OF,
      ],
      groupings: [
        { key: "supplier", label: "Tedarikçiye göre", columns: ["supplier"] },
        { key: "status", label: "Duruma göre", columns: ["status_label"] },
      ],
      sort: { key: "waited_days", direction: "desc" },
    }),
    report("planning", "R05", {
      title: `${RESOURCE_TERM} iş yükü ve tamamlanan iş`,
      description: `Dönemde her ${RESOURCE_LOWER} için planlı süre, çalışma saatlerine (yoksa günlük kapasiteye) göre doluluk ve tamamlanan ${WORK_ORDERS_LOWER}.`,
      keywords: "doluluk usta personel",
      source: (values) => {
        const [from, to] = daysOf(values);
        return {
          sql: `SELECT q.*, CASE WHEN q.capacity_min IS NULL OR q.capacity_min = 0 THEN NULL
                ELSE CAST(q.planned_min * 10000 / q.capacity_min AS INTEGER) END AS occupancy
            FROM (SELECT r.id AS id, r.name AS name, r.name_sort AS name_sort,
                CASE WHEN EXISTS (SELECT 1 FROM scheduling_availability a
                    WHERE a.resource_id = r.id AND a.deleted_at IS NULL AND a.weekday IS NOT NULL
                      AND a.available = 1)
                  THEN (WITH RECURSIVE days(day) AS (SELECT ? UNION ALL
                      SELECT date(day, '+1 day') FROM days WHERE day < ?)
                    SELECT MAX(0, COALESCE(SUM(CASE WHEN a.weekday IS NOT NULL
                        THEN ${MINUTES_SQL} ELSE -${MINUTES_SQL} END), 0))
                    FROM days d JOIN scheduling_availability a ON a.resource_id = r.id
                      AND a.deleted_at IS NULL
                      AND ((a.weekday = (CAST(strftime('%w', d.day) AS INTEGER) + 6) % 7 + 1
                          AND a.available = 1
                          AND (a.valid_from IS NULL OR d.day >= a.valid_from)
                          AND (a.valid_to IS NULL OR d.day <= a.valid_to))
                        OR (a.date = d.day AND a.available = 0 AND a.starts_at IS NOT NULL))
                    WHERE NOT EXISTS (SELECT 1 FROM scheduling_availability x
                      WHERE x.resource_id = r.id AND x.deleted_at IS NULL AND x.date = d.day
                        AND x.available = 0 AND x.starts_at IS NULL))
                  ELSE r.daily_capacity_min * (julianday(?) - julianday(?) + 1) END
                  AS capacity_min,
                COALESCE((SELECT SUM(CAST(round((julianday(sa.ends_at) - julianday(sa.starts_at))
                    * 1440) AS INTEGER)) FROM scheduling_allocation sa
                  WHERE sa.resource_id = r.id AND substr(sa.starts_at, 1, 10) BETWEEN ? AND ?), 0)
                  AS planned_min,
                (SELECT COUNT(DISTINCT w.id) FROM scheduling_allocation sa
                  JOIN scheduling_plan sp ON sa.owner_type = 'scheduling.plan' AND sp.id = sa.owner_id
                  JOIN workorder_work_order w ON w.id = sp.owner_id
                  WHERE sa.resource_id = r.id AND sp.deleted_at IS NULL AND w.deleted_at IS NULL
                    AND w.status IN ${COMPLETED} AND w.completed_on BETWEEN ? AND ?
                    AND (? IS NULL OR w.type_id = ?)) AS completed
              FROM scheduling_resource r
              WHERE r.deleted_at IS NULL AND r.kind = 'person') q`,
          params: [
            from,
            to,
            to,
            from,
            from,
            to,
            from,
            to,
            (values.type as string | undefined) ?? null,
            (values.type as string | undefined) ?? null,
          ],
        };
      },
      rowKey: "id",
      columns: [
        {
          key: "name",
          label: RESOURCE_TERM,
          kind: "text",
          sort: "name_sort",
          width: 24,
        },
        integer("planned_min", "Planlı süre (dk)", "sum"),
        integer("capacity_min", "Kapasite (dk)", "sum"),
        { key: "occupancy", label: "Doluluk", kind: "pct", sort: true },
        integer("completed", "Tamamlanan iş", "sum"),
      ],
      filters: [
        period("", "Dönem", "required"),
        { key: "resource", label: RESOURCE_TERM, type: "choice", column: "id" },
        TYPE_SOURCE,
      ],
      sort: { key: "name", direction: "asc" },
    }),
    report("workorder", "R08", {
      title: "Tekrarlayan arızalar",
      description:
        "Önceki işe bağlanan tekrar işleri, aradaki gün ve geri dönüş onayı.",
      keywords: "geri dönüş tekrar arıza",
      source: (values) => {
        const resource = resourceOf(values);
        return {
          sql: `SELECT w.id AS id, w.opened_on AS day, ${ORDER_COLUMNS},
              e.code AS related, CAST(julianday(w.opened_on) - julianday(e.completed_on) AS INTEGER)
                AS days, w.return_job AS settled, w.complaint AS detail, 1 AS count
            FROM workorder_work_order w ${ORDER_JOINS}
            JOIN workorder_work_order e ON e.id = w.repeat_of_id
            WHERE w.deleted_at IS NULL AND ${resource.sql}`,
          params: resource.params,
        };
      },
      rowKey: "id",
      columns: [
        day("day", "Gün"),
        ...ORDER_VIEW,
        code("related", `Önceki ${WORK_ORDER_LOWER}`),
        integer("days", "Gün farkı", "max"),
        { key: "settled", label: "Geri dönüş onaylı", kind: "boolean" },
        text("detail", "Şikâyet", 40),
        COUNT,
      ],
      filters: [period("day"), TYPE, RESOURCE, ACCOUNT],
      groupings: [
        { key: "object", label: "Plakaya göre", columns: ["object"] },
      ],
      sort: { key: "day", direction: "desc" },
    }),
    report("workorder", "R09", {
      title: "Ertelenen işler ve geri kazanım",
      description: `Müşterinin ertelediği kalemler; aciliyet, hatırlatma günü ve sonraki ${WORK_ORDER_DAT} taşınanların tutarı.`,
      keywords: "ertelenen geri kazanım",
      source: (values) => {
        const resource = resourceOf(values);
        return {
          sql: `SELECT q.*, CASE WHEN q.outcome = 'moved' THEN q.net ELSE 0 END AS recovered
            FROM (SELECT l.id AS id, ${ORDER_COLUMNS}, l.description AS description,
                ${labelSql("l.defer_urgency", URGENCY_OPTIONS)} AS urgency, l.defer_until AS defer_until,
                l.deferred_outcome AS outcome,
                ${labelSql("l.deferred_outcome", OUTCOME_OPTIONS)} AS outcome_label,
                service_line_net(l.quantity, l.unit_price, l.discount_rate, w.currency) AS net,
                w.currency AS currency, COALESCE(mw.code, '') AS moved_to, 1 AS count
              FROM workorder_line l JOIN workorder_work_order w ON w.id = l.work_order_id
              ${ORDER_JOINS}
              LEFT JOIN workorder_line ml ON ml.id = l.moved_to_line_id
              LEFT JOIN workorder_work_order mw ON mw.id = ml.work_order_id
              WHERE l.deleted_at IS NULL AND w.deleted_at IS NULL
                AND l.approval_status = 'deferred' AND ${resource.sql}) q`,
          params: resource.params,
        };
      },
      rowKey: "id",
      columns: [
        ...ORDER_VIEW,
        text("description", "Kalem", 32),
        text("urgency", "Aciliyet"),
        day("defer_until", "Hatırlatma günü"),
        text("outcome_label", "Sonuç"),
        code("moved_to", `Taşındığı ${WORK_ORDER_LOWER}`),
        money("net", "Tutar"),
        money("recovered", "Geri kazanılan"),
        COUNT,
      ],
      filters: [
        period("defer_until", "Hatırlatma günü"),
        choice("outcome", "Sonuç", "outcome", OUTCOME_OPTIONS),
        TYPE,
        RESOURCE,
        ACCOUNT,
      ],
      groupings: [
        { key: "outcome", label: "Sonuca göre", columns: ["outcome_label"] },
      ],
      sort: { key: "defer_until", direction: "asc" },
    }),
    // The plans' reminders (maintenance, inspection) are the programs' with reminders.
    report("recall", "R10", {
      title: "Yaklaşan periyodik işler",
      description:
        "Bakım, muayene ve sigorta gibi periyodik işlerin gelen ve geçen günleri.",
      keywords: "bakım muayene sigorta süresi geçen",
      source: (values) => {
        settlePlans();
        return {
          sql: `SELECT r.id AS id, service_object_code(o.id, o.code) AS object, o.name AS object_name, r.name AS plan,
            r.name_sort AS plan_sort, ${labelSql("r.kind", PLAN_KIND_OPTIONS)} AS kind, s.due_on AS due_on,
            s.forecast_on AS forecast_on, s.remind_on AS remind_on,
            CAST(julianday(s.due_on) - julianday(?) AS INTEGER) AS days_left,
            CASE WHEN s.due_on < ? THEN 1 ELSE 0 END AS overdue,
            COALESCE(a.name, '') AS account, COALESCE(a.search, '') AS account_search, 1 AS count
          FROM asset_plan_rule r JOIN asset_plan_state s ON s.rule_id = r.id
          JOIN asset_object o ON o.id = r.object_id
          LEFT JOIN party_account a ON a.id = (SELECT ow.party_id FROM asset_ownership ow
            WHERE ow.object_id = o.id AND ow.deleted_at IS NULL AND ow.role = 'owner'
              AND ow.party_type = 'party.account' AND ow.to_date IS NULL
            ORDER BY ow.from_date DESC LIMIT 1)
          WHERE r.deleted_at IS NULL AND r.active = 1 AND o.deleted_at IS NULL
            AND s.due_on IS NOT NULL`,
          params: [asOf(values), asOf(values)],
        };
      },
      rowKey: "id",
      columns: [
        code("object", OBJECT_CODE),
        text("object_name", OBJECT),
        { key: "plan", label: "Periyodik iş", kind: "text", sort: "plan_sort" },
        text("kind", "Tür"),
        day("due_on", "Gün"),
        day("forecast_on", "Sayaçtan tahmin"),
        integer("days_left", "Kalan gün", "min"),
        { key: "overdue", label: "Süresi geçti", kind: "boolean" },
        text("account", "Müşteri", 28),
        COUNT,
      ],
      filters: [
        period("due_on", "Gün"),
        {
          key: "overdue",
          label: "Süresi geçenler",
          type: "boolean",
          column: "overdue",
        },
        ACCOUNT,
        AS_OF,
      ],
      groupings: [{ key: "kind", label: "Türe göre", columns: ["kind"] }],
      sort: { key: "due_on", direction: "asc" },
    }),
    report("recall", "R11", {
      title: "Hatırlatma dönüşümü",
      description: `Hatırlatma listesine girenlerden davet edilen, randevu alan ve ${WORK_ORDER_DAT} dönüşenler.`,
      keywords: "hatırlatma davet randevu bakım",
      source: `SELECT r.id AS id, r.due_on AS due_on, strftime('%Y-%m', r.due_on) AS month,
          r.reason_code AS reason, ${labelSql("r.reason_code", RECALL_REASON_OPTIONS)} AS reason_label,
          r.status AS status, ${labelSql("r.status", RECALL_STATUS_OPTIONS)} AS status_label,
          a.name AS account, a.search AS account_search, COALESCE(service_object_code(o.id, o.code), '') AS object,
          COALESCE(w.code, '') AS work_order, 1 AS listed,
          CASE WHEN r.invited_at IS NOT NULL OR r.status IN ('invited', 'booked', 'converted')
            THEN 1 ELSE 0 END AS invited,
          CASE WHEN r.status IN ('booked', 'converted') THEN 1 ELSE 0 END AS booked,
          CASE WHEN r.status = 'converted' THEN 1 ELSE 0 END AS converted
        FROM service_recall r JOIN party_account a ON a.id = r.account_id
        LEFT JOIN asset_object o ON o.id = r.object_id
        LEFT JOIN workorder_work_order w ON w.id = r.work_order_id
        WHERE r.deleted_at IS NULL`,
      rowKey: "id",
      columns: [
        day("due_on", "Gün"),
        code("month", "Ay"),
        text("reason_label", "Neden"),
        text("account", "Müşteri", 28),
        code("object", OBJECT_CODE),
        text("status_label", "Durum"),
        code("work_order", WORK_ORDER),
        integer("listed", "Listede", "sum"),
        integer("invited", "Davet", "sum"),
        integer("booked", "Randevu", "sum"),
        integer("converted", WORK_ORDER, "sum"),
      ],
      filters: [
        period("due_on", "Gün"),
        choice("reason", "Neden", "reason", RECALL_REASON_OPTIONS),
        choice("status", "Durum", "status", RECALL_STATUS_OPTIONS),
        ACCOUNT,
      ],
      groupings: [
        { key: "reason", label: "Nedene göre", columns: ["reason_label"] },
        { key: "month", label: "Aya göre", columns: ["month"] },
      ],
      defaultGrouping: "reason",
      sort: { key: "due_on", direction: "asc" },
    }),
    report("workorder", "R16", {
      title: `${WORK_ORDER} kârlılığı`,
      description:
        "Tamamlanan işlerin işçilik, parça ve dış servis matrahı, kalem maliyeti ve kalan.",
      keywords: "kâr maliyet marj",
      source: (values) => {
        const resource = resourceOf(values);
        return {
          sql: `SELECT q.*, q.net - q.cost AS margin
            FROM (SELECT w.id AS id, ${ORDER_COLUMNS}, w.completed_on AS completed_on,
                tot.labour_net AS labour_net, tot.part_net AS part_net,
                tot.external_service_net AS external_net,
                tot.service_net + tot.surcharge_net AS other_net, tot.net AS net,
                service_order_cost(w.id) AS cost,
                w.currency AS currency, 1 AS count
              FROM workorder_work_order w ${ORDER_JOINS}
              JOIN workorder_total tot ON tot.work_order_id = w.id
              WHERE w.deleted_at IS NULL AND w.status IN ${COMPLETED} AND ${resource.sql}) q`,
          params: resource.params,
        };
      },
      rowKey: "id",
      columns: [
        ...ORDER_VIEW,
        day("completed_on", "Tamamlanma"),
        money("labour_net", "İşçilik"),
        money("part_net", "Parça"),
        money("external_net", "Dış servis"),
        money("other_net", "Diğer"),
        money("net", "Matrah"),
        money("cost", "Maliyet"),
        money("margin", "Kalan"),
        COUNT,
      ],
      // Opens on this month: the whole history's costs take seconds on a big file (S28).
      filters: [monthly("completed_on", "Tamamlanma"), TYPE, RESOURCE, ACCOUNT],
      groupings: [
        { key: "type", label: "İş türüne göre", columns: ["type_name"] },
      ],
      sort: { key: "completed_on", direction: "desc" },
    }),
    report("billing", "R20", {
      title: "Ödeme şekline göre iş dağılımı",
      description:
        "Tamamlanan işlerin ücretli, filo, sigorta, güvence ve sözleşme kapsamına dağılımı.",
      keywords: "kapsam ödeyen sigorta filo",
      source: (values) => {
        const resource = resourceOf(values);
        return {
          sql: `SELECT q.*, ${labelSql("q.coverage", COVERAGE_TYPE_OPTIONS)} AS coverage_label,
              COALESCE((SELECT p.name FROM party_account p WHERE p.id = q.payer_id), '') AS payer
            FROM (SELECT w.id AS id, ${ORDER_COLUMNS}, w.completed_on AS completed_on,
                COALESCE(c.coverage_type, 'paid') AS coverage, c.payer_account_id AS payer_id,
                tot.net AS net, tot.gross AS gross, w.currency AS currency, 1 AS count
              FROM workorder_work_order w ${ORDER_JOINS}
              JOIN workorder_total tot ON tot.work_order_id = w.id
              LEFT JOIN workorder_coverage c ON c.id = (SELECT c2.id FROM workorder_coverage c2
                WHERE c2.work_order_id = w.id AND c2.deleted_at IS NULL
                ORDER BY c2.created_at, c2.id LIMIT 1)
              WHERE w.deleted_at IS NULL AND w.status IN ${COMPLETED} AND ${resource.sql}) q`,
          params: resource.params,
        };
      },
      rowKey: "id",
      columns: [
        text("coverage_label", "Kapsam"),
        ...ORDER_VIEW,
        text("payer", "Ödeyen", 24),
        day("completed_on", "Tamamlanma"),
        money("net", "Matrah"),
        money("gross", "Toplam"),
        COUNT,
      ],
      filters: [
        period("completed_on", "Tamamlanma"),
        choice("coverage", "Kapsam", "coverage", COVERAGE_TYPE_OPTIONS),
        TYPE,
        RESOURCE,
        ACCOUNT,
      ],
      groupings: [
        { key: "coverage", label: "Kapsama göre", columns: ["coverage_label"] },
      ],
      defaultGrouping: "coverage",
      sort: { key: "completed_on", direction: "desc" },
    }),
    report("safekeeping", "R22", {
      title: `${CUSTODY_PLURAL}: doluluk, teslim alınmayanlar ve bildirimler`,
      description:
        "Raftakiler ve raf gözleri, teslim alınmayanların bekleme günü ve yapılan bildirimler.",
      keywords: "lastik oteli raf göz bildirim",
      source: (values) => ({
        sql: `SELECT i.id AS id, i.label_code AS label, a.name AS account,
            a.search AS account_search, i.type AS type,
            ${labelSql("i.type", SAFEKEEPING_TYPE_OPTIONS)} AS type_label, p.status AS status,
            ${labelSql("p.status", SAFEKEEPING_STATUS_OPTIONS)} AS status_label,
            COALESCE(loc.code, '') AS bin, service_day(p.received_at) AS received_on,
            p.waiting_since AS waiting_since,
            CASE WHEN p.waiting_since IS NULL THEN NULL
              ELSE CAST(julianday(?) - julianday(p.waiting_since) AS INTEGER) END AS waiting_days,
            CASE WHEN p.waiting_since IS NOT NULL AND p.status NOT IN ('released', 'cancelled')
              THEN 1 ELSE 0 END AS uncollected,
            (SELECT COUNT(*) FROM safekeeping_notice n
              WHERE n.item_id = i.id AND n.deleted_at IS NULL) AS notices,
            (SELECT MAX(service_day(n.sent_at)) FROM safekeeping_notice n
              WHERE n.item_id = i.id AND n.deleted_at IS NULL) AS last_notice,
            CASE WHEN p.status IN ('received', 'stored', 'out') THEN 1 ELSE 0 END AS kept
          FROM safekeeping_item i JOIN safekeeping_position p ON p.item_id = i.id
          JOIN party_account a ON a.id = i.account_id
          LEFT JOIN stock_location loc ON loc.id = p.bin_location_id
          WHERE i.deleted_at IS NULL`,
        params: [asOf(values)],
      }),
      rowKey: "id",
      columns: [
        code("label", "Etiket"),
        text("account", "Müşteri", 28),
        text("type_label", "Tür"),
        text("status_label", "Durum"),
        code("bin", "Göz"),
        day("received_on", "Giriş"),
        integer("waiting_days", "Bekleme (gün)", "max"),
        integer("notices", "Bildirim", "sum"),
        day("last_notice", "Son bildirim"),
        integer("kept", "Rafta", "sum"),
        integer("uncollected", "Teslim alınmayan", "sum"),
      ],
      filters: [
        period("received_on", "Giriş"),
        choice("status", "Durum", "status", SAFEKEEPING_STATUS_OPTIONS),
        choice("item_type", "Tür", "type", SAFEKEEPING_TYPE_OPTIONS),
        {
          key: "uncollected",
          label: "Teslim alınmayanlar",
          type: "boolean",
          column: "uncollected",
        },
        ACCOUNT,
        AS_OF,
      ],
      groupings: [
        { key: "status", label: "Duruma göre", columns: ["status_label"] },
      ],
      sort: { key: "received_on", direction: "asc" },
    }),
    // Lastik oteli's own (engine document section 6.5): each tyre set's tread at its intake,
    // vehicle by vehicle, season after season.
    {
      ...report("safekeeping", "R41", {
        title: "Diş derinliği geçmişi",
        description:
          "Her aracın lastik takımlarının girişteki diş derinliği, sezon sezon; eşiğin altındakiler.",
        keywords: "lastik diş derinliği sezon",
        source: () => ({
          sql: `SELECT i.id AS id, COALESCE(service_object_code(o.id, o.code), '') AS plate,
              a.name AS account, a.search AS account_search, i.tire_season AS season,
              ${labelSql("i.tire_season", TIRE_SEASON_OPTIONS)} AS season_label,
              i.tire_size AS size, COALESCE(i.tire_brand, '') AS brand,
              COALESCE(i.tire_week, '') AS week, i.tire_tread AS tread,
              service_day(p.received_at) AS received_on,
              CASE WHEN i.tire_tread IS NOT NULL AND i.tire_tread <= ? THEN 1 ELSE 0 END AS worn
            FROM safekeeping_item i JOIN safekeeping_position p ON p.item_id = i.id
            JOIN party_account a ON a.id = i.account_id
            LEFT JOIN asset_object o ON o.id = i.asset_id
            WHERE i.deleted_at IS NULL AND i.type = 'tire_set'`,
          params: [treadMin()],
        }),
        rowKey: "id",
        columns: [
          code("plate", OBJECT_CODE),
          text("account", "Müşteri", 28),
          text("season_label", "Sezon"),
          code("size", "Ebat"),
          text("brand", "Marka"),
          code("week", "Üretim haftası"),
          day("received_on", "Giriş"),
          {
            key: "tread",
            label: "Diş derinliği",
            kind: "quantity",
            decimals: 1,
            unit: "mm",
            aggregate: "min",
            sort: true,
          },
          integer("worn", "Eşiğin altında", "sum"),
        ],
        filters: [
          period("received_on", "Giriş"),
          choice("season", "Sezon", "season", TIRE_SEASON_OPTIONS),
          {
            key: "worn",
            label: "Eşiğin altındakiler",
            type: "boolean",
            column: "worn",
          },
          ACCOUNT,
        ],
        groupings: [{ key: "plate", label: "Araca göre", columns: ["plate"] }],
        sort: { key: "received_on", direction: "desc" },
      }),
      tyresOnly: true,
    },
    report("planning", "R24", {
      title: `${RESOURCE_TERM} performansı`,
      description: `Dönemde her ${RESOURCE_LOWER} için tamamlanan işler, işçilik saati ve matrahı, geri dönüşler. ${RESOURCE_TERM} primi Personel'dedir.`,
      keywords: "usta teknisyen performans işçilik",
      source: (values) => {
        const [from, to] = daysOf(values);
        const type = (values.type as string | undefined) ?? null;
        return {
          sql: `WITH lab AS (SELECT l.employee_id AS employee_id, w.currency AS currency,
                COUNT(DISTINCT l.work_order_id) AS jobs, SUM(l.quantity) AS hours,
                SUM(service_line_net(l.quantity, l.unit_price, l.discount_rate, w.currency)) AS net,
                COUNT(DISTINCT CASE WHEN w.return_job = 1 THEN w.id END) AS returns
              FROM workorder_line l JOIN workorder_work_order w ON w.id = l.work_order_id
              WHERE l.deleted_at IS NULL AND w.deleted_at IS NULL AND l.kind = 'labour'
                AND l.employee_id IS NOT NULL AND l.approval_status IN ${COUNTED}
                AND w.status IN ${COMPLETED} AND w.completed_on BETWEEN ? AND ?
                AND (? IS NULL OR w.type_id = ?)
              GROUP BY l.employee_id, w.currency)
            SELECT lab.employee_id || ':' || lab.currency AS id, e.id AS employee, e.name AS name,
              e.name_sort AS name_sort, lab.currency AS currency, lab.jobs AS jobs,
              lab.hours AS hours, lab.net AS labour_net, lab.returns AS returns
            FROM lab JOIN employee_staff e ON e.id = lab.employee_id`,
          params: [from, to, type, type],
        };
      },
      rowKey: "id",
      columns: [
        {
          key: "name",
          label: "Personel",
          kind: "text",
          sort: "name_sort",
          width: 24,
        },
        integer("jobs", "İş", "sum"),
        {
          key: "hours",
          label: "İşçilik",
          kind: "quantity",
          unit: "saat",
          decimals: 2,
          total: "sum",
          sort: true,
        },
        money("labour_net", "İşçilik matrahı"),
        integer("returns", "Geri dönüş", "sum"),
      ],
      filters: [
        period("", "Dönem", "required"),
        {
          key: "employee",
          label: "Personel",
          type: "choice",
          column: "employee",
        },
        TYPE_SOURCE,
      ],
      sort: { key: "name", direction: "asc" },
    }),
    report("personnel", "R40", {
      title: "Personel maliyeti",
      description: `Ay ve kişi başına net maaş, ${RESOURCE_LOWER} primi, masraflar, düzeltmeler, ödenen ve personelin işletmeye maliyeti.`,
      keywords: "personel maaş prim masraf avans ödeme maliyet",
      source: (values) => {
        const [from, to] = daysOf(values);
        return {
          // The salary is accrued as domain-employee's ledger does it: every month from the
          // first salary's start, the latest one started by then, none before the month of joining
          // or after the month of leaving.
          sql: `WITH RECURSIVE months(m) AS (
                SELECT substr(?, 1, 7)
                UNION ALL SELECT strftime('%Y-%m', m || '-01', '+1 month') FROM months
                WHERE m < substr(?, 1, 7)),
              staff AS (SELECT id, name, name_sort, hired_on, left_on FROM employee_staff
                WHERE deleted_at IS NULL),
              pay AS (SELECT st.id AS staff_id, mo.m AS month,
                  (SELECT sa.amount FROM employee_salary sa WHERE sa.staff_id = st.id
                    AND sa.deleted_at IS NULL AND sa.valid_from <= mo.m
                    ORDER BY sa.valid_from DESC LIMIT 1) AS salary
                FROM staff st CROSS JOIN months mo
                WHERE (st.hired_on IS NULL OR substr(st.hired_on, 1, 7) <= mo.m)
                  AND (st.left_on IS NULL OR substr(st.left_on, 1, 7) >= mo.m)),
              led AS (SELECT staff_id, month,
                  SUM(CASE WHEN kind = 'commission' THEN amount ELSE 0 END) AS prim,
                  SUM(CASE WHEN kind = 'own_expense' THEN amount ELSE 0 END) AS own,
                  SUM(CASE WHEN kind = 'adjustment' THEN amount ELSE 0 END) AS adjusted,
                  SUM(CASE WHEN kind = 'business_expense' THEN amount ELSE 0 END) AS business,
                  SUM(CASE WHEN kind IN ('advance', 'salary_payment') THEN amount ELSE 0 END) AS paid
                FROM employee_ledger_entry WHERE deleted_at IS NULL
                  AND month BETWEEN substr(?, 1, 7) AND substr(?, 1, 7)
                GROUP BY staff_id, month),
              keys AS (SELECT staff_id, month FROM pay WHERE COALESCE(salary, 0) <> 0
                UNION SELECT staff_id, month FROM led)
            SELECT q.*, q.salary + q.prim + q.own + q.adjusted + q.business AS cost FROM (
              SELECT k.staff_id || ':' || k.month AS id, k.month AS month, k.month || '-01' AS month_day,
                k.staff_id AS employee, st.name AS name, st.name_sort AS name_sort,
                COALESCE(p.salary, 0) AS salary, COALESCE(l.prim, 0) AS prim,
                COALESCE(l.own, 0) AS own, COALESCE(l.adjusted, 0) AS adjusted,
                COALESCE(l.business, 0) AS business, COALESCE(l.paid, 0) AS paid
              FROM keys k JOIN staff st ON st.id = k.staff_id
              LEFT JOIN pay p ON p.staff_id = k.staff_id AND p.month = k.month
              LEFT JOIN led l ON l.staff_id = k.staff_id AND l.month = k.month) q`,
          params: [from, to, from, to],
        };
      },
      rowKey: "id",
      columns: [
        { key: "month", label: "Ay", kind: "text", sort: "month", width: 10 },
        {
          key: "name",
          label: "Personel",
          kind: "text",
          sort: "name_sort",
          width: 24,
        },
        money("salary", "Net maaş", "TRY"),
        money("prim", `${RESOURCE_TERM} primi`, "TRY"),
        money("own", "Kendi cebinden masraf", "TRY"),
        money("adjusted", "Düzeltme", "TRY"),
        money("business", "İşletme masrafı", "TRY"),
        money("paid", "Ödenen", "TRY"),
        money("cost", "Maliyet", "TRY"),
      ],
      filters: [
        period("", "Dönem", "required"),
        {
          key: "employee",
          label: "Personel",
          type: "choice",
          column: "employee",
        },
      ],
      groupings: [
        { key: "employee", label: "Kişiye göre", columns: ["name"] },
        { key: "month", label: "Aya göre", columns: ["month"] },
      ],
      sort: { key: "month", direction: "asc" },
    }),
    report("billing", "R26", {
      title: "Kapora ve kalan tahsilat",
      description:
        "İşlerde alınan kapora, borca uygulanmayan kısmı, kesilen fatura ve işin ödenmemiş kısmı.",
      keywords: "kapora avans alacak",
      source: (values) => {
        const resource = resourceOf(values);
        return {
          sql: `WITH dep AS (SELECT m.source_id AS wo, SUM(m.amount) AS taken,
                SUM(COALESCE(oi.open_amount, 0)) AS unapplied
              FROM treasury_movement m
              LEFT JOIN party_open_item oi ON oi.movement_id = m.party_movement_id
              WHERE m.deleted_at IS NULL AND m.kind = 'down_payment' AND m.reversed_by IS NULL
                AND m.reversal_of IS NULL AND m.source_type = ?
              GROUP BY m.source_id),
            inv AS (SELECT d.origin_id AS wo, SUM(d.payable_amount) AS invoiced
              FROM commercialdocument_document d
              WHERE d.deleted_at IS NULL AND d.status = 'final' AND d.direction = 'sales'
                AND d.origin_type = ?
              GROUP BY d.origin_id),
            debt AS (SELECT m.source_id AS wo, SUM(COALESCE(oi.open_amount, 0)) AS open
              FROM party_movement m LEFT JOIN party_open_item oi ON oi.movement_id = m.id
              WHERE m.source_type = ? AND m.side = 'debit' AND m.reversal_of IS NULL
                AND m.reversed_by IS NULL
              GROUP BY m.source_id)
            SELECT w.id AS id, ${ORDER_COLUMNS}, w.opened_on AS opened_on, tot.gross AS gross,
              COALESCE(dep.taken, 0) AS deposit, COALESCE(dep.unapplied, 0) AS unapplied,
              COALESCE(inv.invoiced, 0) AS invoiced, COALESCE(debt.open, 0) AS remaining,
              w.currency AS currency, 1 AS count
            FROM workorder_work_order w ${ORDER_JOINS}
            JOIN workorder_total tot ON tot.work_order_id = w.id
            LEFT JOIN dep ON dep.wo = w.id LEFT JOIN inv ON inv.wo = w.id
            LEFT JOIN debt ON debt.wo = w.id
            WHERE w.deleted_at IS NULL AND w.status <> 'cancelled'
              AND (dep.wo IS NOT NULL OR inv.wo IS NOT NULL) AND ${resource.sql}`,
          params: [
            WORK_ORDER_TYPE,
            WORK_ORDER_TYPE,
            WORK_ORDER_TYPE,
            ...resource.params,
          ],
        };
      },
      rowKey: "id",
      columns: [
        ...ORDER_VIEW,
        day("opened_on", "Açılış"),
        money("gross", `${WORK_ORDER} toplamı`),
        money("deposit", "Kapora"),
        money("unapplied", "Uygulanmayan kapora"),
        money("invoiced", "Faturalanan"),
        money("remaining", "Kalan tahsilat"),
        COUNT,
      ],
      filters: [period("opened_on", "Açılış"), TYPE, RESOURCE, ACCOUNT],
      sort: { key: "opened_on", direction: "desc" },
    }),
    report("billing", "R31", {
      title: "Gün sonu kasa özeti",
      description:
        "Kasaya ve bankaya giren tahsilat ve kaporalar, ödeme türüne göre.",
      keywords: "kasa nakit kart havale gün sonu",
      source: `SELECT m.id AS id, m.date AS day, acc.name AS till, m.method AS method,
          ${labelSql("COALESCE(m.method, 'other')", METHOD_OPTIONS)} AS method_label,
          ${labelSql("m.kind", CASH_KIND_OPTIONS)} AS kind_label,
          COALESCE(m.party_name, '') AS account, COALESCE(pa.search, '') AS account_search,
          m.amount AS amount, m.currency AS currency, 1 AS count
        FROM treasury_movement m JOIN treasury_account acc ON acc.id = m.account_id
        LEFT JOIN party_account pa ON pa.id = m.party_account_id
        WHERE m.deleted_at IS NULL AND m.kind IN ('collection', 'down_payment', 'cheque_collection')
          AND m.reversed_by IS NULL AND m.reversal_of IS NULL`,
      rowKey: "id",
      columns: [
        day("day", "Gün"),
        text("method_label", "Ödeme türü"),
        text("kind_label", "Tür"),
        text("till", "Kasa / banka"),
        text("account", "Müşteri", 28),
        money("amount", "Tutar"),
        COUNT,
      ],
      filters: [
        {
          key: "period",
          label: "Gün",
          type: "dateRange",
          column: "day",
          default: "today",
        },
        choice("method", "Ödeme türü", "method", METHOD_OPTIONS),
        ACCOUNT,
      ],
      groupings: [
        {
          key: "method",
          label: "Gün ve ödeme türüne göre",
          columns: ["day", "method_label"],
        },
      ],
      defaultGrouping: "method",
      sort: { key: "day", direction: "desc" },
    }),
    report("billing", "R33", {
      title: "Hizmet ve ürün bazında ciro",
      description:
        "Kesilen satış faturalarının kalemleri; hizmet ve ürüne göre miktar ve matrah.",
      keywords: "ciro satış hizmet ürün",
      source: `SELECT l.id AS id, d.date AS day, COALESCE(d.number, '') AS number,
          COALESCE(d.party_name, '') AS account, COALESCE(a.search, '') AS account_search,
          COALESCE(p.code, l.item_code, '') AS item_code, l.description AS description,
          COALESCE(${labelSql("p.kind", PRODUCT_KIND_OPTIONS)},
            ${labelSql("wl.kind", LINE_KIND_OPTIONS)}, '') AS kind_label,
          l.quantity AS quantity, COALESCE(l.unit_code, '') AS unit, l.base_amount AS net,
          l.vat_amount AS vat, d.currency AS currency
        FROM commercialdocument_line l JOIN commercialdocument_document d ON d.id = l.document_id
        LEFT JOIN party_account a ON a.id = d.account_id
        LEFT JOIN workorder_line wl ON l.origin_type = 'workorder.line' AND wl.id = l.origin_id
        LEFT JOIN product_variant v ON v.id = COALESCE(
          CASE WHEN l.item_type = 'product.variant' THEN l.item_id END,
          CASE WHEN wl.item_type = 'product.variant' THEN wl.item_id END)
        LEFT JOIN product_product p ON p.id = v.product_id
        WHERE l.deleted_at IS NULL AND d.deleted_at IS NULL AND d.status = 'final'
          AND d.direction = 'sales'`,
      rowKey: "id",
      columns: [
        day("day", "Gün"),
        code("number", "Fatura"),
        text("account", "Müşteri", 28),
        code("item_code", "Kod"),
        text("description", "Hizmet / ürün", 32),
        text("kind_label", "Tür"),
        {
          key: "quantity",
          label: "Miktar",
          kind: "quantity",
          unit: { field: "unit" },
          decimals: 2,
          total: "sum",
        },
        money("net", "Matrah"),
        money("vat", "KDV"),
      ],
      // Opens on this month, as R16 (S28).
      filters: [monthly("day", "Fatura günü"), ACCOUNT],
      groupings: [
        {
          key: "item",
          label: "Hizmet ve ürüne göre",
          columns: ["item_code", "description"],
        },
        { key: "kind", label: "Türe göre", columns: ["kind_label"] },
      ],
      defaultGrouping: "item",
      sort: { key: "day", direction: "desc" },
    }),
    report("parts", "R37", {
      title: `Sayım farkı, eksi stok ve eksik parçayla ${WORK_ORDERS_LOWER}`,
      description: `Sayım farkları, eksiye düşen kalemler ve bu kalemlerin çıktığı ${WORK_ORDERS_LOWER}.`,
      keywords: "sayım eksi stok",
      source: `SELECT 'c:' || m.id AS id, 'count' AS kind, '${STOCK_ROW_OPTIONS[0].label}' AS kind_label,
          m.date AS day, p.code AS product_code, p.name AS product, wh.name AS warehouse,
          m.direction * m.quantity AS quantity, '' AS work_order
        FROM stock_movement m JOIN product_variant v ON v.id = m.variant_id
        JOIN product_product p ON p.id = v.product_id
        JOIN stock_warehouse wh ON wh.id = m.warehouse_id
        WHERE m.deleted_at IS NULL AND m.kind = 'count'
        UNION ALL
        SELECT 'n:' || s.variant_id || ':' || s.warehouse_id, 'negative', '${STOCK_ROW_OPTIONS[1].label}',
          (SELECT MAX(o.date) FROM stock_movement o WHERE o.variant_id = s.variant_id
            AND o.warehouse_id = s.warehouse_id AND o.deleted_at IS NULL AND o.direction < 0),
          p.code, p.name, wh.name, s.quantity, ''
        FROM stock_summary s JOIN product_variant v ON v.id = s.variant_id
        JOIN product_product p ON p.id = v.product_id
        JOIN stock_warehouse wh ON wh.id = s.warehouse_id
        WHERE s.quantity < 0
        UNION ALL
        SELECT 'u:' || m.id, 'usage', '${STOCK_ROW_OPTIONS[2].label}', m.date, p.code, p.name, wh.name,
          m.direction * m.quantity, w.code
        FROM stock_movement m JOIN product_variant v ON v.id = m.variant_id
        JOIN product_product p ON p.id = v.product_id
        JOIN stock_warehouse wh ON wh.id = m.warehouse_id
        JOIN workorder_work_order w ON m.source_type = '${WORK_ORDER_TYPE}' AND w.id = m.source_id
        WHERE m.deleted_at IS NULL AND m.kind = 'issue'
          AND EXISTS (SELECT 1 FROM stock_summary n WHERE n.variant_id = m.variant_id
            AND n.warehouse_id = m.warehouse_id AND n.quantity < 0)`,
      rowKey: "id",
      columns: [
        text("kind_label", "Tür"),
        day("day", "Gün"),
        code("product_code", "Kod"),
        text("product", "Parça", 32),
        text("warehouse", "Depo"),
        {
          key: "quantity",
          label: "Miktar",
          kind: "quantity",
          decimals: 2,
          sort: true,
        },
        code("work_order", WORK_ORDER),
      ],
      filters: [
        period("day", "Gün"),
        choice("kind", "Tür", "kind", STOCK_ROW_OPTIONS),
      ],
      groupings: [{ key: "kind", label: "Türe göre", columns: ["kind_label"] }],
      sort: { key: "product_code", direction: "asc" },
    }),
    report("forms", "R39", {
      title: "Ölçüm karşılaştırması",
      description: `Formların ölçüm alanları, ${OBJECT_LOWER} ve yıla göre; normal aralığın dışında kalanlar işaretli.`,
      keywords: "ölçüm form sınır",
      source: `SELECT an.id AS id, COALESCE(service_object_code(o.id, o.code), '') AS object, COALESCE(o.name, '') AS object_name,
          COALESCE((SELECT json_extract(f.value, '$.label') ||
              CASE WHEN COALESCE(json_extract(f.value, '$.unit'), '') = '' THEN ''
                ELSE ' (' || json_extract(f.value, '$.unit') || ')' END
            FROM dynamicform_revision rv, json_each(rv.fields) f
            WHERE rv.id = r.revision_id AND json_extract(f.value, '$.code') = an.field_code),
            an.field_code) AS field, service_day(r.filled_at) AS day,
          substr(service_day(r.filled_at), 1, 4) AS year, an.value_number AS low,
          an.value_number AS high, CASE WHEN an.normal = 0 THEN 1 ELSE 0 END AS outside,
          COALESCE(w.code, '') AS work_order, w.type_id AS type_id,
          COALESCE(a.search, '') AS account_search, 1 AS count
        FROM dynamicform_answer an JOIN dynamicform_response r ON r.id = an.response_id
        LEFT JOIN workorder_work_order w ON r.owner_type = '${WORK_ORDER_TYPE}' AND w.id = r.owner_id
        LEFT JOIN asset_object o ON o.id = COALESCE(
          CASE WHEN r.target_type = 'asset.object' THEN r.target_id END, w.object_id)
        LEFT JOIN party_account a ON a.id = w.customer_account_id
        WHERE an.deleted_at IS NULL AND r.deleted_at IS NULL AND an.kind = 'measurement'
          AND an.value_number IS NOT NULL`,
      rowKey: "id",
      columns: [
        code("object", OBJECT_CODE),
        // The field's label and unit as the form names it (never its code).
        text("field", "Ölçüm", 28),
        code("year", "Yıl"),
        day("day", "Gün"),
        {
          key: "low",
          label: "En düşük",
          kind: "quantity",
          decimals: 2,
          aggregate: "min",
        },
        {
          key: "high",
          label: "En yüksek",
          kind: "quantity",
          decimals: 2,
          aggregate: "max",
        },
        integer("outside", "Sınır dışı", "sum"),
        code("work_order", WORK_ORDER),
        COUNT,
      ],
      filters: [period("day", "Gün"), TYPE, ACCOUNT],
      groupings: [
        {
          key: "year",
          label: `${OBJECT}, ölçüm ve yıla göre`,
          columns: ["object", "field", "year"],
        },
      ],
      defaultGrouping: "year",
      sort: { key: "day", direction: "desc" },
    }),
    // The contract module's (section 6.5): the renewals, the visits kept, the fee's accruals.
    report("contract", "R12", {
      title: "Sözleşme yenileme takvimi",
      description:
        "Bitişi dönemde olan sözleşmeler: kalan gün, durum; yenilenmeyenin ve feshedilenin nedeni.",
      keywords: "sözleşme yenileme bitiş kayıp neden fesih",
      source: (values) => ({
        sql: `SELECT c.id AS id, c.contract_no AS code, COALESCE(a.name, '') AS account,
            COALESCE(a.search, '') AS account_search,
            ${labelSql("c.kind", CONTRACT_KIND_OPTIONS)} AS kind_label, c.ends_on AS ends_on,
            CAST(julianday(c.ends_on) - julianday(?) AS INTEGER) AS days_left,
            c.status AS status, ${labelSql("c.status", STORED_CONTRACT_STATUS_OPTIONS)} AS status_label,
            COALESCE(NULLIF(c.lost_reason, ''), NULLIF(c.termination_reason, ''), '') AS reason,
            COALESCE(c.lost_to, '') AS lost_to, COALESCE(c.amount, 0) AS amount,
            c.currency AS currency
          FROM contract_contract c LEFT JOIN party_account a ON a.id = c.account_id
          WHERE c.deleted_at IS NULL AND c.status <> 'draft'`,
        params: [asOf(values)],
      }),
      rowKey: "id",
      columns: [
        code("code", "Sözleşme"),
        text("account", "Müşteri", 28),
        text("kind_label", "Tür"),
        day("ends_on", "Bitiş"),
        integer("days_left", "Kalan gün", "min"),
        text("status_label", "Durum"),
        text("reason", "Neden", 28),
        text("lost_to", "Geçilen firma"),
        money("amount", "Dönem bedeli"),
      ],
      filters: [
        period("ends_on", "Bitiş"),
        choice("status", "Durum", "status", STORED_CONTRACT_STATUS_OPTIONS),
        ACCOUNT,
        AS_OF,
      ],
      sort: { key: "ends_on", direction: "asc" },
    }),
    report("contract", "R13", {
      title: "Ziyaret uyumu",
      description: `Sözleşme ziyaretleri: planlanan gün, yapıldığı gün ve gecikmesi, yapılmayanlar, ${WORK_ORDER_LOWER}.`,
      keywords: "sözleşme ziyaret plan yapılan bakım",
      source: () => ({
        sql: `SELECT v.id AS id, c.contract_no AS code, COALESCE(a.name, '') AS account,
            COALESCE(a.search, '') AS account_search,
            COALESCE(service_object_code(o.id, o.code), '') AS object, v.due_on AS due_on,
            v.status AS status, ${labelSql("v.status", VISIT_STATUS_OPTIONS)} AS status_label,
            v.done_on AS done_on,
            CASE WHEN v.done_on IS NULL THEN NULL
              ELSE CAST(julianday(v.done_on) - julianday(v.due_on) AS INTEGER) END AS late_days,
            COALESCE(w.code, '') AS work_order, 1 AS count,
            CASE WHEN v.status = 'done' THEN 1 ELSE 0 END AS done
          FROM contract_visit v JOIN contract_contract c ON c.id = v.contract_id
          LEFT JOIN party_account a ON a.id = c.account_id
          JOIN contract_scope_line s ON s.id = v.scope_line_id
          LEFT JOIN asset_object o ON o.id = s.subject_id
          LEFT JOIN workorder_work_order w ON w.id = v.work_order_id
          WHERE v.deleted_at IS NULL AND v.status <> 'cancelled'`,
        params: [],
      }),
      rowKey: "id",
      columns: [
        code("code", "Sözleşme"),
        text("account", "Müşteri", 28),
        code("object", OBJECT_CODE),
        day("due_on", "Plan günü"),
        text("status_label", "Durum"),
        day("done_on", "Yapıldığı gün"),
        integer("late_days", "Gecikme (gün)", "max"),
        code("work_order", WORK_ORDER),
        integer("done", "Yapılan", "sum"),
        COUNT,
      ],
      filters: [
        period("due_on", "Plan günü"),
        choice("status", "Durum", "status", VISIT_STATUS_OPTIONS),
        ACCOUNT,
      ],
      sort: { key: "due_on", direction: "asc" },
    }),
    report("contract", "R25", {
      title: "Sözleşme tahakkuk ve tahsilatı",
      description:
        "Sözleşme bedelinin dönem satırları: tutar, ödenen, kalan; vadesi geçenler gecikme gününe göre.",
      keywords: "sözleşme tahakkuk tahsilat geciken yaşlandırma borç",
      source: (values) => {
        const today = asOf(values);
        const late = `julianday(?) - julianday(x.due_date)`;
        return {
          sql: `SELECT q.*, ${labelSql("q.aging", ACCRUAL_AGING_OPTIONS)} AS aging_label FROM (
            SELECT x.id AS id, c.contract_no AS code, COALESCE(a.name, '') AS account,
              COALESCE(a.search, '') AS account_search, x.period AS period,
              x.due_date AS due_on, x.amount AS amount,
              x.amount - COALESCE(o.open_amount, 0) AS paid, COALESCE(o.open_amount, 0) AS open,
              CASE WHEN COALESCE(o.open_amount, 0) > 0 AND x.due_date < ?
                THEN CAST(${late} AS INTEGER) ELSE 0 END AS late_days,
              CASE WHEN COALESCE(o.open_amount, 0) = 0 THEN 'paid'
                WHEN x.due_date >= ? THEN 'not_due'
                WHEN ${late} <= 30 THEN 'd30' WHEN ${late} <= 60 THEN 'd60'
                WHEN ${late} <= 90 THEN 'd90' ELSE 'd90plus' END AS aging,
              c.currency AS currency
            FROM billingschedule_accrual x JOIN contract_contract c ON c.id = x.source_id
            LEFT JOIN party_account a ON a.id = c.account_id
            LEFT JOIN party_open_item o ON o.movement_id = x.party_movement_id
            WHERE x.deleted_at IS NULL AND x.source_type = 'contract.contract'
              AND x.reversal_of IS NULL AND x.reversed_by IS NULL) q`,
          params: [today, today, today, today, today, today],
        };
      },
      rowKey: "id",
      columns: [
        code("code", "Sözleşme"),
        text("account", "Müşteri", 28),
        code("period", "Dönem"),
        day("due_on", "Vade"),
        money("amount", "Tutar"),
        money("paid", "Ödenen"),
        money("open", "Kalan"),
        integer("late_days", "Gecikme (gün)", "max"),
        {
          key: "aging_label",
          label: "Yaş",
          kind: "text",
        },
      ],
      filters: [
        period("due_on", "Vade"),
        choice("aging", "Yaş", "aging", ACCRUAL_AGING_OPTIONS),
        ACCOUNT,
        AS_OF,
      ],
      sort: { key: "due_on", direction: "asc" },
    }),
  ];
};

/** What a page needs of a definition: everything but its SQL (the source stays here). */
const viewOf = (
  definition: ReturnType<typeof serviceReports>[number]
): Omit<ReportDefinition, "source"> =>
  Object.fromEntries(
    Object.entries(definition).filter(
      ([key]) => key !== "source" && key !== "module"
    )
  ) as Omit<ReportDefinition, "source">;

const request = z
  .object({
    filters: z.record(z.string(), z.unknown()).optional(),
    sort: z
      .object({ key: z.string(), direction: z.enum(["asc", "desc"]) })
      .nullable()
      .optional(),
    grouping: z.string().nullable().optional(),
    cursor: z.unknown().optional(),
    limit: z.number().int().optional(),
  })
  .optional();

/**
 * The Reports screen's work (section 6.5, the `dashboard` module's report registry): the reports
 * of the modules that are on, grouped by module, each guarded by its module's read key; a page
 * (report's keyset `runReport`), and the printout (report's A4 layout through `outputs`, the
 * `report` output) and the Excel or CSV file (`outputs:excel`) of the whole reading. The SQL
 * helpers `service_day` (an instant's day in the company's zone) and `service_line_net` (a
 * line's amount after discount, domain-work-order's `lineNet`) and `service_order_cost` (its
 * profitability's cost) are registered on the file; a stage's label comes from the sector's flows.
 */
const reportOperations = (
  world: ServiceWorld,
  granted: () => readonly string[]
): Record<string, OperationSpec> => {
  const db = world.engine.db.raw as unknown as {
    function: (
      name: string,
      options: { deterministic: boolean },
      fn: (...args: never[]) => unknown
    ) => void;
  };
  db.function(
    "service_day",
    { deterministic: true },
    // Never handed a null: a nullable column is guarded in the SQL (`CASE WHEN … IS NULL`).
    (instant: string) =>
      instantToZonedTime(Date.parse(instant), { timeZone: world.timeZone }).date
  );
  db.function(
    "service_line_net",
    { deterministic: true },
    (
      quantity: number,
      unitPrice: number,
      discountRate: number,
      currency: string
    ) => lineNet({ quantity, unitPrice, discountRate } as never, currency)
  );
  // A work order's cost as domain-work-order's profitability counts it (the parts at their
  // issues' cost, the other lines at their own); null when a foreign order has stock costs.
  db.function(
    "service_order_cost",
    { deterministic: false },
    (workOrderId: string) =>
      (
        world.services.workOrders.profitability({
          workOrderIds: [workOrderId],
        })[0] as { cost: number | null }
      ).cost
  );
  const definitions: readonly (ReportDefinition & {
    readonly module: string;
    readonly tyresOnly?: true;
  })[] = [
    ...serviceReports({
      settlePlans: () => {
        world.services.asset.plans.settle();
      },
      stages: () =>
        [WORKSHOP_FLOW, FIELD_FLOW].flatMap((flow) =>
          world.services.workflow
            .getWorkflow(SYSTEM_ACTOR, { workflow: flow })
            .stageSets.flatMap((set) =>
              set.stages.map((stage) => ({
                value: `${set.key}|${stage.key}`,
                label: stage.label,
              }))
            )
        ),
      treadMin: () => Number(world.setting("safekeeping.treadMin")),
    }),
    // The sector's own reports, as the engine's (section 6.5).
    ...world.sectorReports.map(({ module, no, ...definition }) =>
      report(module, no, definition)
    ),
  ];
  const on = () => {
    const known = reportWords(world);
    return definitions
      .filter(
        (definition) =>
          world.isModuleOn(definition.module) &&
          (definition.tyresOnly !== true ||
            world.setting("safekeeping.kind") === "tire_set")
      )
      .map((definition) => localized(definition, known));
  };
  const definitionOf = (id: string) =>
    on().find((definition) => definition.id === id) ??
    notFound(world, "id", "reportNotFound");
  const options = {
    granted: undefined as unknown as readonly string[],
    timeZone: world.timeZone,
  };
  /** The choices of the filters whose options are the file's own rows. */
  const choices = (): Record<string, ReportChoice[]> => {
    const rows = (sql: string): ReportChoice[] =>
      world.engine.context.db.prepare(sql).all() as ReportChoice[];
    return {
      type: rows(`SELECT id AS value, name AS label FROM workorder_type
        WHERE deleted_at IS NULL ORDER BY code_key`),
      resource: rows(`SELECT id AS value, name AS label FROM scheduling_resource
        WHERE deleted_at IS NULL ORDER BY sort_order, name_sort`),
      employee: rows(`SELECT id AS value, name AS label FROM employee_staff
        WHERE deleted_at IS NULL ORDER BY name_sort`),
    };
  };
  const readingOf = (id: string, params: Readonly<Record<string, unknown>>) => {
    const definition = definitionOf(id);
    const keys = granted();
    const asked = (params.request ?? {}) as ReportRequest;
    planReport(definition, asked, { granted: keys });
    return {
      definition,
      keys,
      asked,
      reading: readReport(world.engine.context.db as never, definition, asked, {
        ...options,
        granted: keys,
      }),
      selected: (params.columns as string[] | undefined) ?? null,
    };
  };

  if (world.isModuleOn("dashboard"))
    world.registry.outputs.set("report", {
      code: "report",
      module: "dashboard",
      layouts: { "A4-landscape": reportTemplate() },
      data: (id, company, params) => {
        const { definition, keys, asked, reading, selected } = readingOf(
          id,
          params
        );
        return reportPrintData(
          toReportDocument(
            definition,
            {
              rows: [...reading.pages()].flat(),
              total: reading.total,
              totals: reading.totals,
              filters: {
                values: asked.filters ?? {},
                grouping: asked.grouping ?? null,
                options: choices(),
              },
              company,
              printedAt: world.engine.context.now(),
            },
            { granted: keys, selected }
          )
        );
      },
      excel: (id, params) => {
        const { definition, keys, asked, reading, selected } = readingOf(
          id,
          params
        );
        const format = params.format === "csv" ? "csv" : "xlsx";
        return {
          fileName: exportFileName(
            definition.title,
            world.engine.context.now(),
            format,
            world.timeZone
          ),
          tables: toReportTables(definition, reading, {
            format,
            granted: keys,
            grouping: asked.grouping ?? null,
            selected,
            timeZone: world.timeZone,
          }),
        };
      },
    });

  const registry = () => createReportRegistry(on());
  return {
    "dashboard.report.list": operation({
      input: z.object({ query: z.string().optional() }).optional(),
      run: (input) => {
        const keys = granted();
        const shown = registry()
          .catalogue(input?.query ?? "", keys)
          .flatMap((group) => group.reports);
        return SERVICE_MODULE_LIST.flatMap((module) => {
          const reports = shown.filter((each) => each.group === module.code);
          return reports.length === 0
            ? []
            : [
                {
                  module: module.code,
                  label:
                    module.term === undefined
                      ? module.label
                      : world.term(module.term),
                  reports: reports.map((each) => ({
                    id: each.id,
                    title: each.title,
                    description: each.description as string,
                    code: (each.keywords as string).split(" ")[0] as string,
                  })),
                },
              ];
        });
      },
    }),
    "dashboard.report.get": operation({
      input: z.object({ id: z.string().min(1) }),
      run: ({ id }) => {
        const definition = definitionOf(id);
        const keys = granted();
        // The report's own key (FORBIDDEN without it), checked with the values it opens with.
        planReport(
          definition,
          { filters: initialValues(definition, world.today()) },
          { granted: keys }
        );
        return {
          definition: viewOf(definition),
          granted: keys,
          today: world.today(),
          timeZone: world.timeZone,
          options: choices(),
        };
      },
    }),
    "dashboard.report.page": operation({
      input: z.object({ id: z.string().min(1), request }),
      run: ({ id, request: asked }) =>
        runReport(
          world.engine.context.db as never,
          definitionOf(id),
          (asked ?? {}) as ReportRequest,
          { ...options, granted: granted() }
        ),
    }),
  };
};

export type { SectorReport };
export {
  localized,
  OBJECT,
  OBJECT_CODE,
  reportOperations,
  reportWords,
  serviceReports,
  WORK_ORDER,
};
