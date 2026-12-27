import { VAT_RATE_SETTING } from "@handijitcom/app-kit";
import {
  COMMON_COLUMNS_SQL,
  hasTable,
  liveUniqueIndexSql,
} from "@handijitcom/data/sqlite";
import type { SqlConnection } from "@handijitcom/data/sqlite";
import type { Pct2 } from "@handijitcom/decimal";
import { dropInheritedVatRates } from "@handijitcom/domain-product/sqlite";
import { lineNet } from "@handijitcom/domain-work-order";
import { SERVICE_SETTINGS } from "@handijitcom/engine-service-and-work-order";

import { RULE_JOBS, UNPAID_NOTES } from "./earlier-jobs";
import { NOW_SQL } from "./published-steps";

/** What the tables of today have that the published ones had not. */
const TABLES_SQL = `
CREATE TABLE service_work_order_vat (
  ${COMMON_COLUMNS_SQL},
  work_order_id TEXT NOT NULL REFERENCES workorder_work_order (id),
  is_priced_net INTEGER NOT NULL DEFAULT 0 CHECK (is_priced_net IN (0, 1))
);
${liveUniqueIndexSql("service_work_order_vat_order_idx", "service_work_order_vat", ["work_order_id"])};

CREATE TABLE service_work_order_amount (
  work_order_id TEXT PRIMARY KEY,
  labour_net INTEGER NOT NULL,
  part_net INTEGER NOT NULL,
  net INTEGER NOT NULL,
  vat INTEGER NOT NULL,
  gross INTEGER NOT NULL
);

CREATE TABLE service_invoice_payer (
  ${COMMON_COLUMNS_SQL},
  document_id TEXT NOT NULL REFERENCES commercialdocument_document (id),
  account_id TEXT NOT NULL REFERENCES party_account (id)
);
${liveUniqueIndexSql("service_invoice_payer_document_idx", "service_invoice_payer", ["document_id"])};
CREATE INDEX service_invoice_payer_account_idx
  ON service_invoice_payer (account_id) WHERE deleted_at IS NULL;

CREATE TABLE service_object_warranty (
  ${COMMON_COLUMNS_SQL},
  object_id TEXT NOT NULL REFERENCES asset_object (id),
  ends_on TEXT NOT NULL
);
${liveUniqueIndexSql("service_object_warranty_object_idx", "service_object_warranty", ["object_id"])};
`;

/** The day a job ended on with its lines, and what a past day's plan and capacity were. */
const PAST_DAYS_SQL = `
CREATE TABLE service_job_finish (
  ${COMMON_COLUMNS_SQL},
  work_order_id TEXT NOT NULL REFERENCES workorder_work_order (id),
  day TEXT NOT NULL,
  delivered_on TEXT,
  step INTEGER NOT NULL CHECK (step IN (1, -1)),
  takes_back_id TEXT REFERENCES service_job_finish (id),
  kept_lines INTEGER NOT NULL DEFAULT 0 CHECK (kept_lines IN (0, 1)),
  type_id TEXT NOT NULL REFERENCES workorder_type (id),
  account_id TEXT REFERENCES party_account (id),
  coverage_type TEXT NOT NULL DEFAULT 'paid',
  payer_account_id TEXT REFERENCES party_account (id),
  return_job INTEGER NOT NULL DEFAULT 0 CHECK (return_job IN (0, 1)),
  labour_net INTEGER NOT NULL,
  part_net INTEGER NOT NULL,
  net INTEGER NOT NULL,
  vat INTEGER NOT NULL,
  gross INTEGER NOT NULL,
  cost INTEGER,
  resources_json TEXT NOT NULL DEFAULT '[]',
  faults_json TEXT NOT NULL DEFAULT '[]',
  CHECK ((step = -1) = (takes_back_id IS NOT NULL)),
  CHECK (step = 1 OR kept_lines = 1)
);
CREATE INDEX service_job_finish_day_idx
  ON service_job_finish (day, step, type_id) WHERE deleted_at IS NULL;
CREATE INDEX service_job_finish_delivered_idx
  ON service_job_finish (delivered_on, step, type_id) WHERE deleted_at IS NULL;
CREATE INDEX service_job_finish_order_idx
  ON service_job_finish (work_order_id) WHERE deleted_at IS NULL;
${liveUniqueIndexSql("service_job_finish_back_idx", "service_job_finish", ["takes_back_id"])};

CREATE TABLE service_job_finish_line (
  ${COMMON_COLUMNS_SQL},
  finish_id TEXT NOT NULL REFERENCES service_job_finish (id),
  line_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  employee_id TEXT REFERENCES employee_staff (id),
  item_id TEXT,
  quantity INTEGER NOT NULL,
  unit_code TEXT,
  net INTEGER NOT NULL
);
CREATE INDEX service_job_finish_line_finish_idx
  ON service_job_finish_line (finish_id) WHERE deleted_at IS NULL;

CREATE TABLE service_planned_load (
  ${COMMON_COLUMNS_SQL},
  resource_id TEXT NOT NULL REFERENCES scheduling_resource (id),
  day TEXT NOT NULL,
  minutes INTEGER NOT NULL
);
CREATE INDEX service_planned_load_day_idx
  ON service_planned_load (resource_id, day) WHERE deleted_at IS NULL;

CREATE TABLE service_resource_capacity (
  ${COMMON_COLUMNS_SQL},
  resource_id TEXT NOT NULL REFERENCES scheduling_resource (id),
  valid_to TEXT NOT NULL,
  minutes INTEGER
);
${liveUniqueIndexSql("service_resource_capacity_day_idx", "service_resource_capacity", ["resource_id", "valid_to"])};

CREATE TABLE service_stock_correction_note (
  ${COMMON_COLUMNS_SQL},
  correction_id TEXT NOT NULL,
  note TEXT NOT NULL
);
${liveUniqueIndexSql("service_stock_correction_note_idx", "service_stock_correction_note", ["correction_id"])};
`;

/** The lines a job's total never had: awaiting the customer's answer, turned down or put off. */
const UNCOUNTED_SQL =
  "l.deleted_at IS NULL AND l.approval_status IN ('pending', 'rejected', 'deferred')";

/** The packages' parts in today's shape: what is included, what went over and its row. */
const packageUseSql = (
  included: string,
  over: string,
  overLine: string
): string => `
CREATE TABLE service_package_use_new (
  ${COMMON_COLUMNS_SQL},
  work_order_id TEXT NOT NULL REFERENCES workorder_work_order (id),
  package_id TEXT NOT NULL REFERENCES product_product (id),
  part_id TEXT NOT NULL REFERENCES product_product (id),
  included INTEGER NOT NULL CHECK (included > 0),
  line_id TEXT NOT NULL REFERENCES workorder_line (id),
  over INTEGER NOT NULL DEFAULT 0 CHECK (over >= 0),
  over_line_id TEXT REFERENCES workorder_line (id)
);
INSERT INTO service_package_use_new (id, version, created_at, updated_at, deleted_at,
    work_order_id, package_id, part_id, included, line_id, over, over_line_id)
  SELECT u.id, u.version, u.created_at, u.updated_at,
    CASE WHEN l.deleted_at IS NOT NULL THEN COALESCE(u.deleted_at, ${NOW_SQL}) ELSE u.deleted_at END,
    u.work_order_id, u.package_id, u.part_id, ${included}, u.line_id, ${over}, ${overLine}
  FROM service_package_use u JOIN workorder_line l ON l.id = u.line_id;
DROP TABLE service_package_use;
ALTER TABLE service_package_use_new RENAME TO service_package_use;
CREATE INDEX service_package_use_order_idx
  ON service_package_use (work_order_id) WHERE deleted_at IS NULL;
CREATE INDEX service_package_use_line_idx
  ON service_package_use (line_id) WHERE deleted_at IS NULL;
`;

/** The live row an old package's excess was charged on. */
const SURCHARGE_SQL =
  "(SELECT s.id FROM workorder_line s WHERE s.id = u.surcharge_line_id AND s.deleted_at IS NULL)";

/** The shapes that change, and the lines each kind of which is a row of Hizmetler now. */
const LINES_SQL = `
${packageUseSql(
  `CASE WHEN ${SURCHARGE_SQL} IS NULL THEN MAX(u.included, l.quantity) ELSE u.included END`,
  `CASE WHEN ${SURCHARGE_SQL} IS NULL THEN 0 ELSE MAX(0, l.quantity - u.included) END`,
  SURCHARGE_SQL
)}
UPDATE workorder_line SET
    note = CASE kind WHEN 'surcharge' THEN '${UNPAID_NOTES.surcharge}' ELSE '${UNPAID_NOTES.external}' END
      || COALESCE(' · ' || (SELECT s.name FROM employee_staff s WHERE s.id = employee_id), '')
      || CASE WHEN note = '' THEN '' ELSE ' · ' || note END,
    employee_id = NULL
  WHERE kind IN ('surcharge', 'external_service') AND deleted_at IS NULL;
UPDATE workorder_line SET kind = 'service', version = version + 1, updated_at = ${NOW_SQL}
  WHERE kind IN ('labour', 'surcharge', 'external_service') AND deleted_at IS NULL;
UPDATE workorder_total SET
  service_net = labour_net + service_net + surcharge_net + external_service_net,
  labour_net = 0, surcharge_net = 0, external_service_net = 0,
  pending_count = 0, pending_net = 0, deferred_net = 0, rejected_net = 0,
  line_count = (SELECT COUNT(*) FROM workorder_line l
    WHERE l.work_order_id = workorder_total.work_order_id AND l.deleted_at IS NULL);
`;

/**
 * A part held for a line that left its job goes back to the shelf: the reservation ends and what
 * is reserved is summed again, as domain-stock sums it.
 */
const RESERVED_SQL = `
UPDATE stock_reservation SET released_at = ${NOW_SQL}, version = version + 1,
    updated_at = ${NOW_SQL}
  WHERE released_at IS NULL AND deleted_at IS NULL AND source_type = 'workorder.line'
    AND source_id IN (SELECT id FROM workorder_line WHERE deleted_at IS NOT NULL);
UPDATE stock_balance SET reserved = COALESCE((SELECT SUM(r.quantity) FROM stock_reservation r
    WHERE r.variant_id = stock_balance.variant_id AND r.warehouse_id = stock_balance.warehouse_id
      AND r.released_at IS NULL AND r.deleted_at IS NULL), 0)
  WHERE location_key = '' AND lot_key = '' AND reserved <> 0;
DELETE FROM stock_balance WHERE location_key = '' AND lot_key = '' AND reserved = 0
  AND NOT EXISTS (SELECT 1 FROM stock_movement m WHERE m.variant_id = stock_balance.variant_id
    AND m.warehouse_id = stock_balance.warehouse_id AND m.location_id IS NULL AND m.lot_id IS NULL);
DELETE FROM stock_summary WHERE NOT EXISTS (SELECT 1 FROM stock_balance b
  WHERE b.variant_id = stock_summary.variant_id AND b.warehouse_id = stock_summary.warehouse_id);
UPDATE stock_summary SET reserved = (SELECT SUM(b.reserved) FROM stock_balance b
    WHERE b.variant_id = stock_summary.variant_id AND b.warehouse_id = stock_summary.warehouse_id)
  WHERE reserved <> 0;
DELETE FROM stock_item_total WHERE NOT EXISTS (
  SELECT 1 FROM stock_summary s WHERE s.variant_id = stock_item_total.variant_id);
UPDATE stock_item_total SET
    reserved = (SELECT COALESCE(SUM(s.reserved), 0) FROM stock_summary s
      JOIN stock_warehouse w ON w.id = s.warehouse_id
      WHERE s.variant_id = stock_item_total.variant_id AND w.virtual_kind IS NULL),
    visible_reserved = (SELECT COALESCE(SUM(s.reserved), 0) FROM stock_summary s
      JOIN stock_warehouse w ON w.id = s.warehouse_id
      WHERE s.variant_id = stock_item_total.variant_id
        AND (w.virtual_kind IS NULL OR w.virtual_kind IN ('transit', 'custody')))
  WHERE reserved <> 0 OR visible_reserved <> 0;
`;

/** Every card had to have a rate; one that is the company's is the company's to change. */
const dropRates = (db: SqlConnection): void => {
  dropInheritedVatRates(db, {
    companyRate: () => SERVICE_SETTINGS[VAT_RATE_SETTING] as Pct2,
  });
};

/**
 * A part's sale price was typed without its VAT, a service's with it; today every card's has it in.
 * Each part's price takes its own card's rate, once: before `dropRates`, while the card has it.
 */
const PART_PRICES_SQL = `
UPDATE product_variant AS v SET
    sale_price = (SELECT CAST(ROUND(v.sale_price * (10000 + COALESCE(p.vat_rate, ${String(SERVICE_SETTINGS[VAT_RATE_SETTING])})) / 10000.0) AS INTEGER)
      FROM product_product p WHERE p.id = v.product_id),
    version = version + 1, updated_at = ${NOW_SQL}
  WHERE v.sale_price > 0 AND EXISTS (SELECT 1 FROM product_product p
    WHERE p.id = v.product_id AND p.kind <> 'service' AND p.vat_inclusive = 0);
`;

/** What a workshop's and a field job's states of the longer flow are today. */
const FLOW_SQL = `
UPDATE workorder_work_order SET
    status = CASE
      WHEN status = 'planned'
        AND (SELECT t.workshop FROM workorder_type t WHERE t.id = type_id) = 0 THEN 'open'
      WHEN status = 'open'
        AND (SELECT t.workshop FROM workorder_type t WHERE t.id = type_id) = 0 THEN 'open'
      WHEN status IN ('open', 'planned', 'en_route', 'awaiting_approval') THEN 'in_progress'
      ELSE status END,
    stage = NULL, version = version + 1, updated_at = ${NOW_SQL}
  WHERE stage IS NOT NULL OR status IN ('open', 'planned', 'en_route', 'awaiting_approval');
UPDATE workorder_type SET stage_set = NULL, version = version + 1, updated_at = ${NOW_SQL}
  WHERE stage_set IS NOT NULL;
UPDATE reminder_task SET status = 'cancelled', closed_at = ${NOW_SQL}, updated_at = ${NOW_SQL},
    version = version + 1
  WHERE kind = 'approval.unanswered' AND status = 'open' AND deleted_at IS NULL;
`;

/** The published stages and the state each is. */
const STAGE_STATES: Readonly<Record<string, string>> = {
  kabul: "in_progress",
  tespit: "in_progress",
  acik: "open",
  planlandi: "open",
  yolda: "in_progress",
  onay_bekliyor: "in_progress",
  parca_bekliyor: "awaiting_parts",
  urun_bekliyor: "awaiting_parts",
  dis_serviste: "at_external_service",
  onarimda: "in_progress",
  montaj: "in_progress",
  islemde: "in_progress",
  hazir: "completed",
  tamamlandi: "completed",
  teslim: "delivered",
};

/**
 * What a job came to stays as its reports told it (`workorder_total`): its prices were without the
 * VAT, which came on top.
 */
const AMOUNTS_SQL = `
INSERT INTO service_work_order_amount (work_order_id, labour_net, part_net, net, vat, gross)
  SELECT work_order_id, net - part_net, part_net, net, vat, gross FROM workorder_total;
-- The row has the job's own id: it says the job is of an earlier version (\`EARLIER_JOB_SQL\`).
INSERT INTO service_work_order_vat (id, version, created_at, updated_at, work_order_id, is_priced_net)
  SELECT id, 1, created_at, ${NOW_SQL}, id, 1 FROM workorder_work_order WHERE deleted_at IS NULL;
`;

/** Each job that ended before the step, on the day it ended; its cost is still the job's own. */
const FINISHES_SQL = `
INSERT INTO service_job_finish (id, version, created_at, updated_at, work_order_id, day,
    delivered_on, step, type_id, account_id, coverage_type, payer_account_id, return_job,
    labour_net, part_net, net, vat, gross, resources_json, faults_json)
  SELECT w.id, 1, COALESCE((SELECT j.created_at FROM service_past_job j
      WHERE j.work_order_id = w.id AND j.deleted_at IS NULL), w.updated_at), w.updated_at, w.id,
    MAX(w.opened_on, w.completed_on),
    CASE WHEN w.status = 'completed' THEN NULL ELSE
      (SELECT date(x.occurred_at, '+3 hours') FROM workflow_transition x
        WHERE x.subject_type = 'workorder.work_order' AND x.subject_id = w.id
          AND x.transition_key = 'deliver' AND x.deleted_at IS NULL ORDER BY x.seq DESC LIMIT 1) END,
    1, w.type_id, w.customer_account_id,
    COALESCE((SELECT c.coverage_type FROM workorder_coverage c
      WHERE c.work_order_id = w.id AND c.deleted_at IS NULL ORDER BY c.created_at, c.id LIMIT 1), 'paid'),
    (SELECT c.payer_account_id FROM workorder_coverage c
      WHERE c.work_order_id = w.id AND c.deleted_at IS NULL ORDER BY c.created_at, c.id LIMIT 1),
    w.return_job, COALESCE(t.labour_net, 0), COALESCE(t.part_net, 0), COALESCE(t.net, 0),
    COALESCE(t.vat, 0), COALESCE(t.gross, 0),
    (SELECT json_group_array(DISTINCT a.resource_id) FROM scheduling_plan p
      JOIN scheduling_allocation a ON a.owner_type = 'scheduling.plan' AND a.owner_id = p.id
      WHERE p.owner_id = w.id AND p.deleted_at IS NULL),
    (SELECT json_group_array(DISTINCT f.fault_code_id) FROM service_work_order_fault f
      WHERE f.work_order_id = w.id AND f.deleted_at IS NULL)
  FROM workorder_work_order w LEFT JOIN service_work_order_amount t ON t.work_order_id = w.id
  WHERE w.deleted_at IS NULL AND w.completed_on IS NOT NULL
    AND w.status IN ('completed', 'delivered', 'closed');
`;

/**
 * A put-off work's reminder kept as data: its day, its customer and its object, for each one that
 * was still open (`recall.scan` listed the ones whose day was near).
 */
const DEFERRED_SQL = `
INSERT INTO service_recall (id, version, created_at, updated_at, source_type, source_id,
    account_id, object_id, reason_code, due_on, status)
  SELECT l.id, 1, l.updated_at, ${NOW_SQL}, 'workorder.line', l.id, w.customer_account_id,
    CASE WHEN w.object_type = 'asset.object' THEN w.object_id END, 'deferred', l.defer_until, 'listed'
  FROM workorder_line l JOIN workorder_work_order w ON w.id = l.work_order_id
  WHERE l.deleted_at IS NULL AND w.deleted_at IS NULL AND l.deferred_outcome = 'open'
    AND w.customer_account_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM service_recall r
      WHERE r.source_type = 'workorder.line' AND r.source_id = l.id AND r.deleted_at IS NULL);
`;

const money = (kurus: number): string => {
  const [whole, rest] = (kurus / 100).toFixed(2).split(".") as [string, string];
  return `${whole.replace(/\B(?=(\d{3})+$)/g, ".")},${rest} TL`;
};
const quantityText = (qty4: number): string =>
  String(qty4 / 10_000).replace(".", ",");
const dayText = (iso: string): string =>
  iso.slice(0, 10).split("-").reverse().join(".");

const CHANNEL_NAMES: Readonly<Record<string, string>> = {
  sms: "SMS",
  whatsapp: "WhatsApp",
  email: "e-posta",
  phone: "telefon",
  in_person: "yüz yüze",
};
const ANSWER_NAMES: Readonly<Record<string, string>> = {
  approved: "onaylandı",
  rejected: "istenmedi",
  partial: "kısmen onaylandı",
  deferred: "ertelendi",
};

/** The notes a job gets of what today's jobs no longer have, by job, in the order written. */
type Notes = Map<string, string[]>;
const say = (notes: Notes, job: string, words: string): void => {
  notes.set(job, [...(notes.get(job) ?? []), words]);
};

type UncountedLine = {
  job: string;
  description: string;
  quantity: number;
  unitPrice: number;
  discountRate: number;
  currency: string;
  status: "pending" | "rejected" | "deferred";
  until: string | null;
  outcome: string | null;
  code: string | null;
};
const lineWords = (line: UncountedLine): string => {
  const what = `${line.description} · ${quantityText(line.quantity)} × ${money(Math.round(line.unitPrice / 100))} = ${money(
    lineNet(line as never, line.currency as never)
  )} (KDV hariç)`;
  if (line.status === "pending") return `Onay bekliyordu: ${what}`;
  if (line.status === "rejected") return `Müşteri istemedi: ${what}`;
  const day = dayText(line.until as string);
  return `Ertelendi (${day}${
    line.outcome === "moved"
      ? `, ${line.code ?? "başka bir iş"} ile yapıldı`
      : line.outcome === "abandoned"
        ? ", vazgeçildi"
        : ""
  }): ${what}`;
};

/** The lines a total never had: written to the job's note, taken off the job. */
const moveUncounted = (db: SqlConnection, notes: Notes): void => {
  const lines = db
    .prepare(
      `SELECT l.work_order_id AS job, l.description, l.quantity, l.unit_price AS unitPrice,
         l.discount_rate AS discountRate, w.currency, l.approval_status AS status,
         l.defer_until AS until, l.deferred_outcome AS outcome,
         (SELECT o.code FROM workorder_line m JOIN workorder_work_order o ON o.id = m.work_order_id
           WHERE m.id = l.moved_to_line_id) AS code
       FROM workorder_line l JOIN workorder_work_order w ON w.id = l.work_order_id
       WHERE ${UNCOUNTED_SQL} ORDER BY l.work_order_id, l.sort_order, l.id`
    )
    .all() as UncountedLine[];
  for (const line of lines) say(notes, line.job, lineWords(line));
  db.exec(DEFERRED_SQL);
  db.exec(`UPDATE service_part_wait SET deleted_at = ${NOW_SQL}, updated_at = ${NOW_SQL},
      version = version + 1
    WHERE deleted_at IS NULL AND work_order_line_id IN (
      SELECT l.id FROM workorder_line l WHERE ${UNCOUNTED_SQL});
  UPDATE workorder_line AS l SET deleted_at = ${NOW_SQL}, updated_at = ${NOW_SQL},
      version = version + 1 WHERE ${UNCOUNTED_SQL};`);
};

type RequestRow = {
  id: string;
  job: string;
  day: string;
  channel: string;
  note: string | null;
  withdrawn: string | null;
};
type ResultRow = {
  id: string;
  day: string;
  channel: string;
  responder: string | null;
  note: string | null;
};
type AnswerRow = {
  label: string;
  outcome: string | null;
  amount: number;
  note: string | null;
};

/** The customer's approvals in words, on their jobs; their own tables go. */
const moveApprovals = (db: SqlConnection, notes: Notes): void => {
  const tables = db
    .prepare(
      "SELECT name FROM sqlite_schema WHERE type = 'table' AND name LIKE 'customerapproval\\_%' ESCAPE '\\'"
    )
    .all() as { name: string }[];
  if (tables.length === 0) return;
  const requests = db
    .prepare(
      `SELECT r.id, r.subject_id AS job, date(r.created_at, '+3 hours') AS day, r.channel, r.note,
         (SELECT x.reason FROM customerapproval_withdrawal x
           WHERE x.request_id = r.id AND x.deleted_at IS NULL LIMIT 1) AS withdrawn
       FROM customerapproval_request r
       WHERE r.deleted_at IS NULL AND r.subject_type = 'workorder.work_order'
       ORDER BY r.created_at, r.id`
    )
    .all() as RequestRow[];
  const resultOf = db.prepare(
    `SELECT id, date(responded_at, '+3 hours') AS day, reply_channel AS channel,
       responder_name AS responder, note FROM customerapproval_result
     WHERE request_id = ? AND deleted_at IS NULL ORDER BY created_at DESC, id DESC LIMIT 1`
  );
  const linesOf = db.prepare(
    `SELECT q.label, a.outcome, q.amount, a.note FROM customerapproval_request_line q
       LEFT JOIN customerapproval_result_line a
         ON a.request_line_id = q.id AND a.result_id = ?2 AND a.deleted_at IS NULL
     WHERE q.request_id = ?1 AND q.deleted_at IS NULL ORDER BY q.position`
  );
  const evidenceOf = db.prepare(
    `SELECT COALESCE(text, file_name) AS words FROM customerapproval_evidence
      WHERE result_id = ? AND deleted_at IS NULL ORDER BY created_at, id`
  );
  for (const request of requests) {
    const result = resultOf.get(request.id) as ResultRow | undefined;
    const lines = linesOf.all(request.id, result?.id ?? "") as AnswerRow[];
    const asked = `${dayText(request.day)} tarihinde ${CHANNEL_NAMES[request.channel] as string} ile onay soruldu`;
    const answered =
      result === undefined
        ? request.withdrawn === null
          ? "yanıt kaydedilmedi"
          : `geri çekildi (${request.withdrawn})`
        : `${dayText(result.day)} tarihinde ${CHANNEL_NAMES[result.channel] as string} ile yanıtlandı${
            result.responder === null ? "" : ` (${result.responder})`
          }`;
    const said = lines
      .map(
        (line) =>
          `${line.label} ${money(line.amount)}${
            line.outcome === null
              ? ""
              : ` ${ANSWER_NAMES[line.outcome] as string}`
          }${line.note === null ? "" : ` (${line.note})`}`
      )
      .join("; ");
    const extra = [
      request.note,
      result?.note ?? null,
      ...(result === undefined
        ? []
        : (evidenceOf.all(result.id) as { words: string }[]).map(
            ({ words }) => words
          )),
    ].filter((words): words is string => words !== null && words !== "");
    say(
      notes,
      request.job,
      `Müşteri onayı: ${asked}, ${answered}. ${said}${extra.length === 0 ? "" : ` · ${extra.join(" · ")}`}`
    );
  }
  // The rows that name another go first.
  for (const table of [
    "evidence",
    "result_line",
    "result",
    "withdrawal",
    "attempt",
    "request_line",
    "request",
    "schema",
  ])
    db.exec(`DROP TABLE IF EXISTS customerapproval_${table}`);
};

/** What an outside repair cost and its cargo's number, on their jobs. */
const moveExternalCosts = (db: SqlConnection, notes: Notes): void => {
  const jobs = db
    .prepare(
      `SELECT work_order_id AS job, dispatch_no AS no, cost, shipment_ref AS cargo
         FROM service_external_job WHERE deleted_at IS NULL
          AND (cost IS NOT NULL OR COALESCE(shipment_ref, '') <> '') ORDER BY sent_on, id`
    )
    .all() as {
    job: string;
    no: string;
    cost: number | null;
    cargo: string | null;
  }[];
  for (const { job, no, cost, cargo } of jobs)
    say(
      notes,
      job,
      `Dış servis ${no}: ${[
        cost === null ? "" : `maliyet ${money(cost)}`,
        cargo === null || cargo === "" ? "" : `kargo no ${cargo}`,
      ]
        .filter(Boolean)
        .join(", ")}`
    );
};

const writeNotes = (db: SqlConnection, notes: Notes): void => {
  const write = db.prepare(
    `UPDATE workorder_work_order SET note = CASE WHEN note = '' THEN ?1 ELSE note || char(10) || ?1 END,
       version = version + 1, updated_at = ${NOW_SQL} WHERE id = ?2`
  );
  for (const [job, words] of notes) write.run(words.join("\n"), job);
};

/**
 * Which jobs a prim rule pays, a scope of the rule's as the others are (`commission.ts`). Every
 * rule has it, so that the most particular of the rules that match is the same one as before; an
 * hourly rule and one of the stages' shares pay the jobs of the earlier versions alone.
 */
const RULES_SQL = `
UPDATE commission_rule SET scope = json_set(scope, '$.${RULE_JOBS}',
    CASE WHEN method IN ('percent', 'per_job') THEN json('["earlier","now"]') ELSE json('["earlier"]') END),
  version = version + 1, updated_at = ${NOW_SQL};
`;

/** An automatic message that waited for a stage waits for the state it was. */
const moveTriggers = (db: SqlConnection): void => {
  const write = db.prepare(
    `UPDATE communication_trigger SET stage = NULL, status = COALESCE(?1, status),
       is_active = CASE WHEN ?1 IS NULL THEN 0 ELSE is_active END,
       version = version + 1, updated_at = ${NOW_SQL} WHERE id = ?2`
  );
  for (const { id, stage } of db
    .prepare(
      "SELECT id, stage FROM communication_trigger WHERE stage IS NOT NULL"
    )
    .all() as { id: string; stage: string }[])
    write.run(STAGE_STATES[stage] ?? null, id);
};

/** Whether the file is of 15.x: a job had one labour, which held its services' prices too. */
const isOneLabour = (db: SqlConnection): boolean =>
  hasTable(db, "service_work_order_vat");

/** What 15.x's tables lack of today's; its rows are today's but for the services. */
const ONE_LABOUR_SQL = `
CREATE TABLE service_complaint (
  ${COMMON_COLUMNS_SQL},
  account_id TEXT NOT NULL REFERENCES party_account (id),
  work_order_id TEXT REFERENCES workorder_work_order (id),
  source TEXT NOT NULL CHECK (source IN ('call','low_score','walk_in','message')),
  description TEXT NOT NULL,
  assignee_user_id TEXT REFERENCES access_user (id),
  task_id TEXT,
  opened_at TEXT NOT NULL,
  closed_at TEXT,
  resolution TEXT NOT NULL DEFAULT '',
  CHECK (closed_at IS NULL OR resolution <> '')
);
CREATE INDEX service_complaint_account_idx
  ON service_complaint (account_id) WHERE deleted_at IS NULL;
CREATE INDEX service_complaint_work_order_idx
  ON service_complaint (work_order_id) WHERE deleted_at IS NULL;
CREATE INDEX service_complaint_closed_idx ON service_complaint (closed_at);
CREATE TABLE service_stage_work (
  ${COMMON_COLUMNS_SQL},
  work_order_id TEXT NOT NULL REFERENCES workorder_work_order (id),
  stage TEXT NOT NULL,
  employee_id TEXT NOT NULL REFERENCES employee_staff (id)
);
${liveUniqueIndexSql("service_stage_work_idx", "service_stage_work", ["work_order_id", "stage", "employee_id"])};

ALTER TABLE service_external_job ADD COLUMN shipment_ref TEXT;
ALTER TABLE service_external_job ADD COLUMN cost INTEGER CHECK (cost >= 0);
ALTER TABLE service_external_job ADD COLUMN currency TEXT NOT NULL DEFAULT 'TRY'
  CHECK (length(currency) BETWEEN 3 AND 8);
ALTER TABLE service_external_job ADD COLUMN rate INTEGER;
ALTER TABLE service_external_job ADD COLUMN rate_date TEXT;
ALTER TABLE service_work_order_vat ADD COLUMN is_priced_net INTEGER NOT NULL DEFAULT 0
  CHECK (is_priced_net IN (0, 1));

ALTER TABLE service_recall RENAME TO service_recall_old;
CREATE TABLE service_recall (
  ${COMMON_COLUMNS_SQL},
  source_type TEXT NOT NULL,
  source_id TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES party_account (id),
  object_id TEXT REFERENCES asset_object (id),
  reason_code TEXT NOT NULL CHECK (reason_code IN ('maintenance','deferred','renewal','season')),
  due_on TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'listed'
    CHECK (status IN ('listed','invited','booked','converted','dismissed')),
  invited_at TEXT,
  appointment_id TEXT,
  work_order_id TEXT REFERENCES workorder_work_order (id),
  postponed_until TEXT
);
INSERT INTO service_recall (id, version, created_at, updated_at, deleted_at, source_type, source_id,
    account_id, object_id, reason_code, due_on, status, invited_at, appointment_id, work_order_id,
    postponed_until)
  SELECT id, version, created_at, updated_at, deleted_at, source_type, source_id, account_id,
    object_id, reason_code, due_on, status, invited_at, appointment_id, work_order_id,
    postponed_until FROM service_recall_old;
DROP TABLE service_recall_old;
CREATE INDEX service_recall_due_idx ON service_recall (due_on) WHERE deleted_at IS NULL;
CREATE INDEX service_recall_object_idx
  ON service_recall (object_id, status) WHERE deleted_at IS NULL;
${liveUniqueIndexSql("service_recall_source_idx", "service_recall", ["source_type", "source_id", "due_on"])};
`;

/**
 * A package's part that went over it was charged in the labour, where the amount stays: what the
 * line has now counts as included, so only what is added to it later is charged on its own row.
 */
const ONE_LABOUR_PACKAGES_SQL = `
${packageUseSql(
  "MAX(u.included, CASE WHEN u.charged > 0 THEN l.quantity ELSE 0 END)",
  "0",
  "NULL"
)}`;

/** The services a job was given are in its one amount: their names stay in the job's note. */
const movePicked = (db: SqlConnection, notes: Notes): void => {
  const picked = db
    .prepare(
      `SELECT s.work_order_id AS job, p.name, w.work_done AS done
         FROM service_work_order_service s
         JOIN product_product p ON p.id = s.service_id
         JOIN workorder_work_order w ON w.id = s.work_order_id
        WHERE s.deleted_at IS NULL ORDER BY s.created_at, s.id`
    )
    .all() as { job: string; name: string; done: string }[];
  const names = new Map<string, string[]>();
  for (const { job, name, done } of picked)
    if (!done.includes(name)) names.set(job, [...(names.get(job) ?? []), name]);
  for (const [job, list] of names)
    say(
      notes,
      job,
      `Seçilen hizmetler (tutarları işçiliğin içinde): ${list.join(", ")}`
    );
  db.exec("DROP TABLE service_work_order_service");
};

/** The step of a 15.x file, whose own steps were three and, in 15.1.6, four. */
const fromOneLabour = (db: SqlConnection): void => {
  const notes: Notes = new Map();
  movePicked(db, notes);
  db.exec(ONE_LABOUR_SQL);
  db.exec(ONE_LABOUR_PACKAGES_SQL);
  if (hasTable(db, "service_job_finish"))
    db.exec("ALTER TABLE service_job_finish_line ADD COLUMN unit_code TEXT");
  else {
    db.exec(PAST_DAYS_SQL);
    db.exec(FINISHES_SQL);
  }
  db.exec(RULES_SQL);
  writeNotes(db, notes);
};

/** A published step; a 15.x file has numbers of its own and takes `toServices` alone. */
const publishedStep =
  (sql: string) =>
  (db: SqlConnection): void => {
    if (!isOneLabour(db)) db.exec(sql);
  };

/**
 * The step from the last published layout (14.5) to today's: every old labour row is a row of
 * Hizmetler with its own name, quantity, price and staff member, a job has two stages, and what
 * has no place of its own any more is written in the job's note. No amount changes.
 */
const toServices = (db: SqlConnection): void => {
  if (isOneLabour(db)) {
    fromOneLabour(db);
    return;
  }
  db.exec(PART_PRICES_SQL);
  dropRates(db);
  const notes: Notes = new Map();
  moveUncounted(db, notes);
  moveApprovals(db, notes);
  moveExternalCosts(db, notes);
  db.exec(TABLES_SQL);
  db.exec(PAST_DAYS_SQL);
  db.exec(LINES_SQL);
  db.exec(RESERVED_SQL);
  db.exec(FLOW_SQL);
  db.exec(AMOUNTS_SQL);
  db.exec(FINISHES_SQL);
  db.exec(RULES_SQL);
  writeNotes(db, notes);
  moveTriggers(db);
};

export { publishedStep, toServices };
