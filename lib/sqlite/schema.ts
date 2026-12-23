import { defineTable } from "@handijitcom/data";
import type { TableDefinition } from "@handijitcom/data";
import {
  COMMON_COLUMNS_SQL,
  liveUniqueIndexSql,
  SEARCH_COLUMN_SQL,
} from "@handijitcom/data/sqlite";

const PREFIX = "service_";

/**
 * The engine's tables (engine document section 3.1), as one migration step: twelve work tables
 * (the eleven of section 3.1 and `service_stage_work`, the staff who worked a work order's stage
 * for a stage share prim) and, made by the migration itself, `service_schema` (thirteen with
 * it), with the indexes of the lists, the scans and the reports. Frozen at 1.0.0
 * (ORTAK section 8): every later change is a new step.
 */
const SERVICE_SCHEMA_SQL = `
CREATE TABLE service_setting (
  ${COMMON_COLUMNS_SQL},
  key TEXT NOT NULL,
  value_json TEXT NOT NULL DEFAULT '{}'
);
${liveUniqueIndexSql("service_setting_key_idx", "service_setting", ["key"])};

CREATE TABLE service_sequence (
  name TEXT PRIMARY KEY,
  prefix TEXT NOT NULL,
  width INTEGER NOT NULL CHECK (width BETWEEN 3 AND 10),
  next_value INTEGER NOT NULL CHECK (next_value >= 1)
);

CREATE TABLE service_request (
  ${COMMON_COLUMNS_SQL},
  code TEXT NOT NULL,
  code_key TEXT NOT NULL,
  received_at TEXT NOT NULL,
  account_id TEXT REFERENCES party_account (id),
  contact_id TEXT REFERENCES party_contact (id),
  caller_name TEXT NOT NULL DEFAULT '',
  phone_e164 TEXT NOT NULL DEFAULT '',
  location_id TEXT REFERENCES party_contact_address (id),
  object_type TEXT,
  object_id TEXT,
  work_order_type_id TEXT REFERENCES workorder_type (id),
  channel TEXT NOT NULL CHECK (channel IN ('phone','walk_in','message','email','field','other')),
  source TEXT NOT NULL DEFAULT '',
  related_type TEXT,
  related_id TEXT,
  description TEXT NOT NULL,
  triage_json TEXT NOT NULL DEFAULT '{}',
  priority_grade_override TEXT CHECK (priority_grade_override IN ('urgent','high','normal','low')),
  priority_override_reason TEXT NOT NULL DEFAULT '',
  requested_window TEXT NOT NULL DEFAULT '' CHECK (requested_window IN ('','morning','noon','evening')),
  status TEXT NOT NULL CHECK (status IN ('new','awaiting_appointment','callback','converted','lost')),
  assignee_user_id TEXT REFERENCES access_user (id),
  callback_due_at TEXT,
  lost_reason TEXT NOT NULL DEFAULT '',
  converted_type TEXT,
  converted_id TEXT,
  ${SEARCH_COLUMN_SQL},
  CHECK ((object_type IS NULL) = (object_id IS NULL)),
  CHECK (status <> 'lost' OR lost_reason <> ''),
  CHECK (priority_grade_override IS NULL OR priority_override_reason <> '')
);
${liveUniqueIndexSql("service_request_code_idx", "service_request", ["code_key"])};
CREATE INDEX service_request_status_idx ON service_request (status, received_at);
CREATE INDEX service_request_phone_idx ON service_request (phone_e164);
CREATE INDEX service_request_account_idx ON service_request (account_id);

CREATE TABLE service_request_priority (
  request_id TEXT PRIMARY KEY,
  score INTEGER NOT NULL,
  grade TEXT NOT NULL,
  breakdown_json TEXT NOT NULL,
  computed_at TEXT NOT NULL
);

CREATE TABLE service_part_wait (
  ${COMMON_COLUMNS_SQL},
  work_order_line_id TEXT NOT NULL REFERENCES workorder_line (id),
  supplier_account_id TEXT REFERENCES party_account (id),
  purchase_document_id TEXT,
  purchase_line_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('to_order','ordered','in_transit','arrived','cancelled')),
  wait_reason TEXT NOT NULL DEFAULT '',
  expected_on TEXT,
  arrived_at TEXT,
  resume_state TEXT NOT NULL DEFAULT ''
);
${liveUniqueIndexSql("service_part_wait_line_idx", "service_part_wait", ["work_order_line_id"])};
CREATE INDEX service_part_wait_status_idx ON service_part_wait (status) WHERE deleted_at IS NULL;

CREATE TABLE service_external_job (
  ${COMMON_COLUMNS_SQL},
  dispatch_no TEXT NOT NULL,
  dispatch_key TEXT NOT NULL,
  work_order_id TEXT NOT NULL REFERENCES workorder_work_order (id),
  kind TEXT NOT NULL CHECK (kind IN ('external_repair','branch_transfer')),
  vendor_account_id TEXT REFERENCES party_account (id),
  destination_note TEXT NOT NULL DEFAULT '',
  sent_on TEXT NOT NULL,
  expected_on TEXT,
  returned_on TEXT,
  package_no TEXT NOT NULL DEFAULT '',
  shipment_ref TEXT,
  cost INTEGER CHECK (cost >= 0),
  currency TEXT NOT NULL DEFAULT 'TRY' CHECK (length(currency) BETWEEN 3 AND 8),
  rate INTEGER,
  rate_date TEXT,
  status TEXT NOT NULL CHECK (status IN ('sent','returned','cancelled'))
);
${liveUniqueIndexSql("service_external_job_dispatch_idx", "service_external_job", ["dispatch_key"])};
CREATE INDEX service_external_job_package_idx ON service_external_job (package_no);
CREATE INDEX service_external_job_work_order_idx ON service_external_job (work_order_id);

CREATE TABLE service_brand (
  ${COMMON_COLUMNS_SQL},
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,
  warranty_months INTEGER NOT NULL DEFAULT 24 CHECK (warranty_months BETWEEN 0 AND 240),
  visit_fee_text TEXT NOT NULL DEFAULT '',
  claim_columns_json TEXT NOT NULL DEFAULT '[]',
  portal_fields_json TEXT NOT NULL DEFAULT '[]',
  account_id TEXT REFERENCES party_account (id),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  ${SEARCH_COLUMN_SQL}
);
${liveUniqueIndexSql("service_brand_name_idx", "service_brand", ["name_key"])};

CREATE TABLE service_brand_claim (
  ${COMMON_COLUMNS_SQL},
  work_order_id TEXT NOT NULL REFERENCES workorder_work_order (id),
  brand_id TEXT NOT NULL REFERENCES service_brand (id),
  period TEXT NOT NULL,
  operation_code TEXT NOT NULL DEFAULT '',
  amount INTEGER,
  currency TEXT NOT NULL DEFAULT 'TRY' CHECK (length(currency) BETWEEN 3 AND 8),
  status TEXT NOT NULL CHECK (status IN ('ready','reported','paid','rejected')),
  reported_at TEXT,
  note TEXT NOT NULL DEFAULT ''
);
${liveUniqueIndexSql("service_brand_claim_work_order_idx", "service_brand_claim", ["work_order_id"])};
CREATE INDEX service_brand_claim_period_idx ON service_brand_claim (brand_id, period);

CREATE TABLE service_fault_code (
  ${COMMON_COLUMNS_SQL},
  brand_id TEXT REFERENCES service_brand (id),
  object_type_code TEXT NOT NULL DEFAULT '',
  code TEXT NOT NULL,
  code_key TEXT NOT NULL,
  description TEXT NOT NULL,
  causes_json TEXT NOT NULL DEFAULT '[]',
  source TEXT NOT NULL DEFAULT 'user' CHECK (source IN ('user','import','sector')),
  ${SEARCH_COLUMN_SQL}
);
CREATE UNIQUE INDEX service_fault_code_key_idx
  ON service_fault_code (coalesce(brand_id, ''), object_type_code, code_key)
  WHERE deleted_at IS NULL;

CREATE TABLE service_recall (
  ${COMMON_COLUMNS_SQL},
  source_type TEXT NOT NULL,
  source_id TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES party_account (id),
  object_id TEXT REFERENCES asset_object (id),
  reason_code TEXT NOT NULL CHECK (reason_code IN ('maintenance','deferred','renewal','season')),
  due_on TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'listed' CHECK (status IN ('listed','invited','booked','converted','dismissed')),
  invited_at TEXT,
  appointment_id TEXT,
  work_order_id TEXT REFERENCES workorder_work_order (id)
);
${liveUniqueIndexSql("service_recall_source_idx", "service_recall", ["source_type", "source_id", "due_on"])};
CREATE INDEX service_recall_due_idx ON service_recall (due_on) WHERE deleted_at IS NULL;
CREATE INDEX service_recall_object_idx ON service_recall (object_id, status) WHERE deleted_at IS NULL;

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
CREATE INDEX service_complaint_closed_idx ON service_complaint (closed_at);
CREATE INDEX service_complaint_account_idx ON service_complaint (account_id) WHERE deleted_at IS NULL;
CREATE INDEX service_complaint_work_order_idx ON service_complaint (work_order_id) WHERE deleted_at IS NULL;

CREATE TABLE service_stage_work (
  ${COMMON_COLUMNS_SQL},
  work_order_id TEXT NOT NULL REFERENCES workorder_work_order (id),
  stage TEXT NOT NULL,
  employee_id TEXT NOT NULL REFERENCES employee_staff (id)
);
${liveUniqueIndexSql("service_stage_work_idx", "service_stage_work", ["work_order_id", "stage", "employee_id"])};
`;

/**
 * The call's own words (the request module): the caller's address and the device as
 * said on the phone, kept until the call becomes a service slip; an older file's calls get them
 * empty.
 */
const SERVICE_STEP_REQUEST_SQL = `
ALTER TABLE service_request ADD COLUMN address TEXT NOT NULL DEFAULT '';
ALTER TABLE service_request ADD COLUMN device TEXT NOT NULL DEFAULT '';
`;

/**
 * A work order's fault code and the installation packages (kombi servis, engine document section
 * 1.1: "marka arıza kodu kütüphanesi", "montaj paketi aşımında ek ücret kalemi"): the fault code
 * the technician found on the job; the Hizmet cards that are packages (their price includes their
 * parts); and each part a package picked on a work order includes, with the line it was added as
 * and the surcharge line its quantity beyond the package makes.
 */
const SERVICE_STEP_FAULT_PACKAGE_SQL = `
CREATE TABLE service_work_order_fault (
  ${COMMON_COLUMNS_SQL},
  work_order_id TEXT NOT NULL REFERENCES workorder_work_order (id),
  fault_code_id TEXT NOT NULL REFERENCES service_fault_code (id)
);
${liveUniqueIndexSql("service_work_order_fault_order_idx", "service_work_order_fault", ["work_order_id"])};
CREATE INDEX service_work_order_fault_code_idx
  ON service_work_order_fault (fault_code_id) WHERE deleted_at IS NULL;

CREATE TABLE service_package (
  ${COMMON_COLUMNS_SQL},
  product_id TEXT NOT NULL REFERENCES product_product (id)
);
${liveUniqueIndexSql("service_package_product_idx", "service_package", ["product_id"])};

CREATE TABLE service_package_use (
  ${COMMON_COLUMNS_SQL},
  work_order_id TEXT NOT NULL REFERENCES workorder_work_order (id),
  package_id TEXT NOT NULL REFERENCES product_product (id),
  package_line_id TEXT NOT NULL REFERENCES workorder_line (id),
  part_id TEXT NOT NULL REFERENCES product_product (id),
  included INTEGER NOT NULL CHECK (included > 0),
  line_id TEXT NOT NULL REFERENCES workorder_line (id),
  surcharge_line_id TEXT REFERENCES workorder_line (id)
);
CREATE INDEX service_package_use_order_idx
  ON service_package_use (work_order_id) WHERE deleted_at IS NULL;
CREATE INDEX service_package_use_line_idx
  ON service_package_use (line_id) WHERE deleted_at IS NULL;
`;

const table = (
  name: string,
  spec: Omit<Parameters<typeof defineTable>[0], "name" | "prefix">
): TableDefinition => defineTable({ name, prefix: PREFIX, ...spec });

const text = { type: "text" } as const;
const optionalText = { type: "text", nullable: true } as const;
const instant = { type: "instant" } as const;
const optionalInstant = { type: "instant", nullable: true } as const;
const optionalDate = { type: "date", nullable: true } as const;
const ref = (references: string) =>
  ({ type: "id", references, nullable: true }) as const;
const requiredRef = (references: string) =>
  ({ type: "id", references }) as const;

/** A moment as the data layer writes one (`2026-12-15T10:00:00.000Z`). */
const NOW_SQL = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
/** The resources of the kinds the engine no longer has (lift, team, vehicle). */
const RETIRED_RESOURCES_SQL =
  "SELECT id FROM scheduling_resource WHERE kind IN ('lift', 'team', 'vehicle')";
/** A record's resource uses without the retired resources (a JSON array of `{ resourceId }`). */
const keptUsesSql = (table: string): string =>
  `UPDATE ${table} SET resources = (SELECT json_group_array(json(u.value))
      FROM json_each(${table}.resources) u
      WHERE json_extract(u.value, '$.resourceId') NOT IN (${RETIRED_RESOURCES_SQL})),
    version = version + 1, updated_at = ${NOW_SQL}
  WHERE EXISTS (SELECT 1 FROM json_each(${table}.resources) u
    WHERE json_extract(u.value, '$.resourceId') IN (${RETIRED_RESOURCES_SQL}))`;

/**
 * The engine's second step (7.0.0): no lift and no
 * satisfaction call. The plan books staff only, so the lift, team and vehicle resources leave
 * every plan entry and appointment, their holdings go and they are deleted; the satisfaction
 * call's open tasks are cancelled, a complaint a low score opened counts as a call's, and the
 * call's two settings go. The tables are kept (the 1.0.0 step is frozen).
 */
const SERVICE_STEP_2_SQL = `
DELETE FROM scheduling_allocation WHERE resource_id IN (${RETIRED_RESOURCES_SQL});
${keptUsesSql("scheduling_plan")};
${keptUsesSql("scheduling_appointment")};
UPDATE scheduling_resource SET deleted_at = ${NOW_SQL}, updated_at = ${NOW_SQL},
  version = version + 1
WHERE kind IN ('lift', 'team', 'vehicle') AND deleted_at IS NULL;
UPDATE reminder_task SET status = 'cancelled', closed_at = ${NOW_SQL}, updated_at = ${NOW_SQL},
  version = version + 1
WHERE kind = 'feedback.call' AND status = 'open' AND deleted_at IS NULL;
UPDATE service_complaint SET source = 'call', updated_at = ${NOW_SQL}, version = version + 1
WHERE source = 'low_score';
UPDATE service_setting SET deleted_at = ${NOW_SQL}, updated_at = ${NOW_SQL},
  version = version + 1
WHERE key IN ('feedback.callAfterDays', 'feedback.lowScore') AND deleted_at IS NULL;
`;

/**
 * The engine's third step (7.0.0): no complaints (ORTAK section 14). The
 * complaints' open tasks are cancelled. `service_complaint` and its rows are kept (the 1.0.0 step
 * is frozen and no user data is dropped without the owner's approval); nothing reads or writes it.
 */
const SERVICE_STEP_3_SQL = `
UPDATE reminder_task SET status = 'cancelled', closed_at = ${NOW_SQL}, updated_at = ${NOW_SQL},
  version = version + 1
WHERE kind = 'feedback.complaint' AND status = 'open' AND deleted_at IS NULL;
`;

/**
 * The engine's fourth step (10.0.0, program-docs ux/oto-servis.md 1.5–1.8):
 * - Line kinds (1.6): a Hizmet line becomes an İşçilik line (the line dialog offers İşçilik and
 *   Parça only).
 * - No signature anywhere (1.5): the signature images and the signature answers are removed
 *   (soft-deleted; the rows stay in the file).
 * - No intake form, no fuel level, no pre-checks (1.5): the intake forms' answers and responses
 *   are removed (soft-deleted) and the intake form templates set passive.
 * - A maintenance reminder can be postponed (1.8) (`service_recall.postponed_until`).
 */
const SERVICE_STEP_4_SQL = `
ALTER TABLE service_recall ADD COLUMN postponed_until TEXT;
UPDATE workorder_line SET kind = 'labour', updated_at = ${NOW_SQL}, version = version + 1
WHERE kind = 'service' AND deleted_at IS NULL;
UPDATE attachment_document SET deleted_at = ${NOW_SQL}, updated_at = ${NOW_SQL},
  version = version + 1
WHERE tag = 'signature' AND deleted_at IS NULL;
UPDATE dynamicform_answer SET deleted_at = ${NOW_SQL}, updated_at = ${NOW_SQL},
  version = version + 1
WHERE deleted_at IS NULL AND (kind = 'signature' OR response_id IN (
  SELECT r.id FROM dynamicform_response r JOIN dynamicform_template t ON t.id = r.template_id
  WHERE t.kind = 'intake'));
UPDATE dynamicform_response SET deleted_at = ${NOW_SQL}, updated_at = ${NOW_SQL},
  version = version + 1
WHERE deleted_at IS NULL AND template_id IN (
  SELECT id FROM dynamicform_template WHERE kind = 'intake');
UPDATE dynamicform_template SET status = 'passive', updated_at = ${NOW_SQL},
  version = version + 1
WHERE kind = 'intake' AND status <> 'passive' AND deleted_at IS NULL;
`;

/**
 * The engine's sixth step (`ux/service-and-work-order.md` section 1.3): the program's own
 * intake fields (a phone's screen lock), one row a work order and field, written by `workorder`
 * (`workorder.fields.save`; the intake writes through it).
 */
const SERVICE_STEP_INTAKE_FIELDS_SQL = `
CREATE TABLE service_work_order_field (
  ${COMMON_COLUMNS_SQL},
  work_order_id TEXT NOT NULL REFERENCES workorder_work_order (id),
  key TEXT NOT NULL,
  value TEXT NOT NULL DEFAULT ''
);
${liveUniqueIndexSql("service_work_order_field_key_idx", "service_work_order_field", ["work_order_id", "key"])};
`;

/**
 * A job entered after its day (`ux/oto-servis.md` section 1.5, "Kabul tarihi"): the day it was
 * received and, when it was handed over then, the day of that; the row's own stamp says when it was
 * entered.
 */
const SERVICE_STEP_PAST_JOB_SQL = `
CREATE TABLE service_past_job (
  ${COMMON_COLUMNS_SQL},
  work_order_id TEXT REFERENCES workorder_work_order (id),
  request_id TEXT REFERENCES service_request (id),
  item_id TEXT REFERENCES safekeeping_item (id),
  received_on TEXT NOT NULL,
  delivered_on TEXT,
  CHECK ((work_order_id IS NOT NULL) + (request_id IS NOT NULL) + (item_id IS NOT NULL) = 1),
  CHECK (delivered_on IS NULL OR delivered_on >= received_on)
);
${liveUniqueIndexSql("service_past_job_order_idx", "service_past_job", ["work_order_id"])};
${liveUniqueIndexSql("service_past_job_request_idx", "service_past_job", ["request_id"])};
${liveUniqueIndexSql("service_past_job_item_idx", "service_past_job", ["item_id"])};
`;

/** The declarations of the engine's tables (`defineTable`), in the step's order. */
const SERVICE_TABLES: readonly TableDefinition[] = Object.freeze([
  table("service_setting", {
    class: "main",
    columns: { key: text, value_json: { type: "json" } },
    description:
      "The engine's and the sector's settings (`sector.<id>.*`), one row a key.",
  }),
  table("service_sequence", {
    class: "auxiliary",
    key: ["name"],
    columns: {
      name: text,
      prefix: text,
      width: { type: "integer" },
      next_value: { type: "integer" },
    },
    description: "The request (TL) and external job (DS) number series.",
  }),
  table("service_request", {
    class: "main",
    columns: {
      code: text,
      code_key: { type: "text", businessKey: "code" },
      received_at: instant,
      account_id: ref("party_account"),
      contact_id: ref("party_contact"),
      caller_name: text,
      phone_e164: text,
      location_id: ref("party_contact_address"),
      object_type: optionalText,
      object_id: optionalText,
      work_order_type_id: ref("workorder_type"),
      channel: text,
      source: text,
      related_type: optionalText,
      related_id: optionalText,
      description: text,
      triage_json: { type: "json" },
      priority_grade_override: optionalText,
      priority_override_reason: text,
      requested_window: text,
      status: text,
      assignee_user_id: ref("access_user"),
      callback_due_at: optionalInstant,
      lost_reason: text,
      converted_type: optionalText,
      converted_id: optionalText,
      address: text,
      device: text,
    },
    search: [
      "code",
      "caller_name",
      "phone_e164",
      "description",
      "address",
      "device",
    ],
  }),
  table("service_request_priority", {
    class: "derived",
    key: ["request_id"],
    columns: {
      request_id: { type: "id", references: "service_request" },
      score: { type: "integer" },
      grade: text,
      breakdown_json: { type: "json" },
      computed_at: instant,
    },
  }),
  table("service_part_wait", {
    class: "main",
    columns: {
      work_order_line_id: requiredRef("workorder_line"),
      supplier_account_id: ref("party_account"),
      purchase_document_id: optionalText,
      purchase_line_id: optionalText,
      status: text,
      wait_reason: text,
      expected_on: optionalDate,
      arrived_at: optionalInstant,
      resume_state: text,
    },
  }),
  table("service_external_job", {
    class: "main",
    columns: {
      dispatch_no: text,
      dispatch_key: { type: "text", businessKey: "dispatch_no" },
      work_order_id: requiredRef("workorder_work_order"),
      kind: text,
      vendor_account_id: ref("party_account"),
      destination_note: text,
      sent_on: { type: "date" },
      expected_on: optionalDate,
      returned_on: optionalDate,
      package_no: text,
      shipment_ref: optionalText,
      cost: { type: "integer", scale: "kurus", nullable: true },
      currency: text,
      rate: { type: "integer", scale: "rate6", nullable: true },
      rate_date: optionalDate,
      status: text,
    },
  }),
  table("service_brand", {
    class: "main",
    columns: {
      name: text,
      name_key: { type: "text", businessKey: "name" },
      warranty_months: { type: "integer" },
      visit_fee_text: text,
      claim_columns_json: { type: "json" },
      portal_fields_json: { type: "json" },
      account_id: ref("party_account"),
      active: { type: "boolean" },
    },
    search: ["name"],
  }),
  table("service_brand_claim", {
    class: "main",
    columns: {
      work_order_id: requiredRef("workorder_work_order"),
      brand_id: requiredRef("service_brand"),
      period: { type: "period" },
      operation_code: text,
      amount: { type: "integer", scale: "kurus", nullable: true },
      currency: text,
      status: text,
      reported_at: optionalInstant,
      note: text,
    },
  }),
  table("service_fault_code", {
    class: "main",
    columns: {
      brand_id: ref("service_brand"),
      object_type_code: text,
      code: text,
      code_key: text,
      description: text,
      causes_json: { type: "json" },
      source: text,
    },
    search: ["code", "description"],
  }),
  table("service_recall", {
    class: "main",
    columns: {
      source_type: text,
      source_id: text,
      account_id: requiredRef("party_account"),
      object_id: ref("asset_object"),
      reason_code: text,
      due_on: { type: "date" },
      status: text,
      invited_at: optionalInstant,
      appointment_id: optionalText,
      work_order_id: ref("workorder_work_order"),
      // 10.0.0 (ux/oto-servis.md 1.8): "Ertele" on Bakımı gelenler hides the row until this day.
      postponed_until: optionalDate,
    },
  }),
  // Retired since 7.0.0 (no complaints): kept with its rows; nothing reads or writes it.
  table("service_complaint", {
    class: "main",
    columns: {
      account_id: requiredRef("party_account"),
      work_order_id: ref("workorder_work_order"),
      source: text,
      description: text,
      assignee_user_id: ref("access_user"),
      task_id: optionalText,
      opened_at: instant,
      closed_at: optionalInstant,
      resolution: text,
    },
  }),
  table("service_stage_work", {
    class: "main",
    columns: {
      work_order_id: requiredRef("workorder_work_order"),
      stage: text,
      employee_id: requiredRef("employee_staff"),
    },
    description:
      "The staff who worked a stage of a work order: a stage share prim's split (commission).",
  }),
  table("service_work_order_field", {
    class: "main",
    columns: {
      work_order_id: requiredRef("workorder_work_order"),
      key: text,
      value: text,
    },
    description:
      "A work order's own intake fields (a phone's screen lock), as the program names them (workorder).",
  }),
  table("service_work_order_fault", {
    class: "main",
    columns: {
      work_order_id: requiredRef("workorder_work_order"),
      fault_code_id: requiredRef("service_fault_code"),
    },
    description:
      "The fault code a work order's technician found (catalog's library).",
  }),
  table("service_package", {
    class: "main",
    columns: { product_id: requiredRef("product_product") },
    description:
      "A Hizmet card that is an installation package: its price includes its parts.",
  }),
  table("service_package_use", {
    class: "main",
    columns: {
      work_order_id: requiredRef("workorder_work_order"),
      package_id: requiredRef("product_product"),
      package_line_id: requiredRef("workorder_line"),
      part_id: requiredRef("product_product"),
      included: { type: "integer" },
      line_id: requiredRef("workorder_line"),
      surcharge_line_id: ref("workorder_line"),
    },
    description:
      "A part an installation package includes on a work order: its line and its surcharge line.",
  }),
  table("service_past_job", {
    class: "main",
    columns: {
      work_order_id: ref("workorder_work_order"),
      request_id: ref("service_request"),
      item_id: ref("safekeeping_item"),
      received_on: { type: "date" },
      delivered_on: optionalDate,
    },
    description:
      "A job, a call or a kept set entered after its day: the day it was received and handed over (intake).",
  }),
]);

/** The declarations of the engine's tables by name. */
type ServiceTableName =
  | "service_setting"
  | "service_sequence"
  | "service_request"
  | "service_request_priority"
  | "service_part_wait"
  | "service_external_job"
  | "service_brand"
  | "service_brand_claim"
  | "service_fault_code"
  | "service_recall"
  | "service_complaint"
  | "service_stage_work"
  | "service_work_order_field"
  | "service_work_order_fault"
  | "service_package"
  | "service_package_use"
  | "service_past_job";

const SERVICE_TABLE = Object.freeze(
  Object.fromEntries(
    SERVICE_TABLES.map((declared) => [declared.name, declared])
  )
) as Readonly<Record<ServiceTableName, TableDefinition>>;

export type { ServiceTableName };
export {
  SERVICE_SCHEMA_SQL,
  SERVICE_STEP_2_SQL,
  SERVICE_STEP_3_SQL,
  SERVICE_STEP_4_SQL,
  SERVICE_STEP_FAULT_PACKAGE_SQL,
  SERVICE_STEP_REQUEST_SQL,
  SERVICE_STEP_INTAKE_FIELDS_SQL,
  SERVICE_STEP_PAST_JOB_SQL,
  SERVICE_TABLE,
  SERVICE_TABLES,
};
