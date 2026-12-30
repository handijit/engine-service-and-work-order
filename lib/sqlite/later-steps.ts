import {
  COMMON_COLUMNS_SQL,
  liveUniqueIndexSql,
} from "@handijitcom/data/sqlite";
import type { SqlConnection } from "@handijitcom/data/sqlite";
import { WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";

import { earlierJobSql } from "./earlier-jobs";
import { elsewhereMatch } from "./elsewhere";

/** What a job's customer was let off ("İskonto yap"), one a job. */
const DISCOUNTS_SQL = `
CREATE TABLE service_work_order_discount (
  ${COMMON_COLUMNS_SQL},
  work_order_id TEXT NOT NULL REFERENCES workorder_work_order (id),
  rate INTEGER,
  amount INTEGER NOT NULL,
  settled INTEGER
);
${liveUniqueIndexSql("service_work_order_discount_order_idx", "service_work_order_discount", ["work_order_id"])};
`;

/** What a reminder is made for grew: a vehicle's inspection and insurances ("paper"). */
const REMINDERS_SQL = `
ALTER TABLE service_recall RENAME TO service_recall_old;
CREATE TABLE service_recall (
  ${COMMON_COLUMNS_SQL},
  source_type TEXT NOT NULL,
  source_id TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES party_account (id),
  object_id TEXT REFERENCES asset_object (id),
  reason_code TEXT NOT NULL
    CHECK (reason_code IN ('maintenance','deferred','renewal','season','paper')),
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
 * An earlier version rounded a job's VAT over the whole job, its customer's debt was rounded by the
 * line: the job comes to what is owed for it. What the reports told of a finished one is kept beside
 * it (`service_job_finish`).
 */
const OWED_SQL = `(SELECT SUM(m.amount) FROM party_movement m
  WHERE m.source_type = '${WORK_ORDER_TYPE}' AND m.source_id = work_order_id AND m.side = 'debit'
    AND m.reversal_of IS NULL AND m.reversed_by IS NULL)`;
const EARLIER_AMOUNTS_SQL = `
UPDATE service_work_order_amount SET vat = vat + ${OWED_SQL} - gross, gross = ${OWED_SQL}
 WHERE ${earlierJobSql("work_order_id")} AND gross <> ${OWED_SQL}
   AND ABS(gross - ${OWED_SQL}) <= (SELECT COUNT(*) FROM workorder_line l
     WHERE l.work_order_id = service_work_order_amount.work_order_id AND l.deleted_at IS NULL);
`;

/**
 * An earlier version let a job's own payment (its deposit) close the customer's oldest debt. What it
 * closed stays closed: these pairs of a payment and a debt are never matched anew by the program.
 */
const EARLIER_MATCHES_SQL = `
CREATE TABLE service_earlier_match (
  ${COMMON_COLUMNS_SQL},
  credit_id TEXT NOT NULL REFERENCES party_movement (id),
  debit_id TEXT NOT NULL REFERENCES party_movement (id)
);
CREATE INDEX service_earlier_match_credit_idx ON service_earlier_match (credit_id, debit_id);
INSERT INTO service_earlier_match (id, version, created_at, updated_at, credit_id, debit_id)
  SELECT a.id, 1, a.created_at, a.updated_at, a.credit_id, a.debit_id FROM party_allocation a
    JOIN treasury_movement t ON t.party_movement_id = a.credit_id
      AND t.source_type = '${WORK_ORDER_TYPE}' AND t.kind <> 'refund'
    JOIN workorder_work_order w ON w.id = t.source_id AND w.status <> 'cancelled'
    JOIN party_movement d ON d.id = a.debit_id
   WHERE ${elsewhereMatch("a", "d", "t.source_id")};
`;

/**
 * What the long reports read without the whole row: a line that has a person ("Usta performansı"), a
 * job by its day and its invoices ("Kapora ve kalan tahsilat", whose first page stops at its last
 * row), and the few return jobs (the month's prim). `deleted_at` stands in them so that the row
 * itself is not opened for it.
 */
const REPORT_INDEXES_SQL = `
CREATE INDEX service_person_line_idx ON workorder_line (work_order_id, kind, employee_id, unit_code,
  quantity, unit_price, discount_rate, vat_rate, deleted_at)
  WHERE employee_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX service_job_invoice_idx ON commercialdocument_document (origin_type, origin_id, type,
  status, payable_amount, id, deleted_at)
  WHERE deleted_at IS NULL AND origin_id IS NOT NULL;
CREATE INDEX service_job_day_idx ON workorder_work_order (opened_on, id, status, code, type_id,
  customer_account_id, object_id, currency, deleted_at)
  WHERE deleted_at IS NULL;
CREATE INDEX service_return_job_idx ON workorder_work_order (return_confirmed_at)
  WHERE return_job = 1 AND deleted_at IS NULL;
`;

/** The steps after `toServices`, in their order; each only adds. */
const LATER_STEPS: readonly ((db: SqlConnection) => void)[] = [
  (db: SqlConnection): void => {
    db.exec(DISCOUNTS_SQL);
  },
  (db: SqlConnection): void => {
    db.exec(REMINDERS_SQL);
  },
  (db: SqlConnection): void => {
    db.exec(EARLIER_AMOUNTS_SQL);
  },
  (db: SqlConnection): void => {
    db.exec(EARLIER_MATCHES_SQL);
  },
  (db: SqlConnection): void => {
    db.exec(REPORT_INDEXES_SQL);
  },
];

export { LATER_STEPS };
