import { defineTable } from "@handijitcom/data";
import type { TableDefinition } from "@handijitcom/data";
import {
  COMMON_COLUMNS_SQL,
  liveUniqueIndexSql,
  SEARCH_COLUMN_SQL,
} from "@handijitcom/data/sqlite";

const PREFIX = "service_";

/**
 * The engine's tables (engine document section 3.1), as one migration step; the migration itself
 * makes `service_schema`. Frozen once published (ORTAK section 8): every later change is a new
 * step.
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
  address TEXT NOT NULL DEFAULT '',
  device TEXT NOT NULL DEFAULT '',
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
  reason_code TEXT NOT NULL CHECK (reason_code IN ('maintenance','renewal','season')),
  due_on TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'listed' CHECK (status IN ('listed','invited','booked','converted','dismissed')),
  invited_at TEXT,
  appointment_id TEXT,
  work_order_id TEXT REFERENCES workorder_work_order (id),
  postponed_until TEXT
);
${liveUniqueIndexSql("service_recall_source_idx", "service_recall", ["source_type", "source_id", "due_on"])};
CREATE INDEX service_recall_due_idx ON service_recall (due_on) WHERE deleted_at IS NULL;
CREATE INDEX service_recall_object_idx ON service_recall (object_id, status) WHERE deleted_at IS NULL;

CREATE TABLE service_work_order_field (
  ${COMMON_COLUMNS_SQL},
  work_order_id TEXT NOT NULL REFERENCES workorder_work_order (id),
  key TEXT NOT NULL,
  value TEXT NOT NULL DEFAULT ''
);
${liveUniqueIndexSql("service_work_order_field_key_idx", "service_work_order_field", ["work_order_id", "key"])};

CREATE TABLE service_work_order_fault (
  ${COMMON_COLUMNS_SQL},
  work_order_id TEXT NOT NULL REFERENCES workorder_work_order (id),
  fault_code_id TEXT NOT NULL REFERENCES service_fault_code (id)
);
${liveUniqueIndexSql("service_work_order_fault_order_idx", "service_work_order_fault", ["work_order_id"])};
CREATE INDEX service_work_order_fault_code_idx
  ON service_work_order_fault (fault_code_id) WHERE deleted_at IS NULL;

CREATE TABLE service_work_order_service (
  ${COMMON_COLUMNS_SQL},
  work_order_id TEXT NOT NULL REFERENCES workorder_work_order (id),
  service_id TEXT NOT NULL REFERENCES product_product (id)
);
CREATE INDEX service_work_order_service_order_idx
  ON service_work_order_service (work_order_id) WHERE deleted_at IS NULL;

CREATE TABLE service_work_order_vat (
  ${COMMON_COLUMNS_SQL},
  work_order_id TEXT NOT NULL REFERENCES workorder_work_order (id)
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

CREATE TABLE service_package (
  ${COMMON_COLUMNS_SQL},
  product_id TEXT NOT NULL REFERENCES product_product (id)
);
${liveUniqueIndexSql("service_package_product_idx", "service_package", ["product_id"])};

CREATE TABLE service_package_use (
  ${COMMON_COLUMNS_SQL},
  work_order_id TEXT NOT NULL REFERENCES workorder_work_order (id),
  package_id TEXT NOT NULL REFERENCES product_product (id),
  part_id TEXT NOT NULL REFERENCES product_product (id),
  included INTEGER NOT NULL CHECK (included > 0),
  line_id TEXT NOT NULL REFERENCES workorder_line (id),
  charged INTEGER NOT NULL DEFAULT 0 CHECK (charged >= 0)
);
CREATE INDEX service_package_use_order_idx
  ON service_package_use (work_order_id) WHERE deleted_at IS NULL;
CREATE INDEX service_package_use_line_idx
  ON service_package_use (line_id) WHERE deleted_at IS NULL;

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

/**
 * Step 2: who pays an invoice made out to somebody else, and the day a device's guarantee ends
 * when it is known.
 */
const SERVICE_SCHEMA_STEP_2_SQL = `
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

/**
 * The fourth step: what a past day's report was told, kept as it was told. A job's end is a row of
 * the day it ended and its reopening one of its own day (`finished-jobs.ts`); the hours a plan
 * held on a past day and the capacity a person had until a day stay when they change later.
 */
const SERVICE_SCHEMA_STEP_4_SQL = `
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

-- The jobs that ended before this step, each on the day it ended; its cost is still the job's own.
INSERT INTO service_job_finish (id, version, created_at, updated_at, work_order_id, day,
    delivered_on, step, type_id, account_id, coverage_type, payer_account_id, return_job,
    labour_net, part_net, net, vat, gross, resources_json, faults_json)
  SELECT w.id, 1, w.updated_at, w.updated_at, w.id, MAX(w.opened_on, w.completed_on),
    (SELECT date(x.occurred_at, '+3 hours') FROM workflow_transition x
      WHERE x.subject_type = 'workorder.work_order' AND x.subject_id = w.id
        AND x.transition_key = 'deliver' AND x.deleted_at IS NULL ORDER BY x.seq DESC LIMIT 1),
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
      // ux/oto-servis.md 1.8: "Ertele" on Bakımı gelenler hides the row until this day.
      postponed_until: optionalDate,
    },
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
  table("service_work_order_service", {
    class: "main",
    columns: {
      work_order_id: requiredRef("workorder_work_order"),
      service_id: requiredRef("product_product"),
    },
    description:
      "The services picked on a work order: their hours suggest its planned time (workorder).",
  }),
  table("service_work_order_vat", {
    class: "main",
    columns: { work_order_id: requiredRef("workorder_work_order") },
    description:
      "The work orders whose prices take their VAT on top; every other one has it in them.",
  }),
  table("service_work_order_amount", {
    class: "derived",
    key: ["work_order_id"],
    columns: {
      work_order_id: { type: "id", references: "workorder_work_order" },
      labour_net: { type: "integer", scale: "kurus" },
      part_net: { type: "integer", scale: "kurus" },
      net: { type: "integer", scale: "kurus" },
      vat: { type: "integer", scale: "kurus" },
      gross: { type: "integer", scale: "kurus" },
    },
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
      part_id: requiredRef("product_product"),
      included: { type: "integer" },
      line_id: requiredRef("workorder_line"),
      charged: { type: "integer" },
    },
    description:
      "A part an installation package includes on a work order: its line and what the labour is charged for the excess.",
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
  table("service_invoice_payer", {
    class: "main",
    columns: {
      document_id: requiredRef("commercialdocument_document"),
      account_id: requiredRef("party_account"),
    },
    description:
      "An invoice made out to somebody other than the one who pays the job: the payer, whose account has the debt (billing).",
  }),
  table("service_object_warranty", {
    class: "main",
    columns: {
      object_id: requiredRef("asset_object"),
      ends_on: { type: "date" },
    },
    description:
      "The day a device's guarantee ends, when it is known; else it is worked out from its installation day (asset).",
  }),
  table("service_job_finish", {
    class: "main",
    columns: {
      work_order_id: requiredRef("workorder_work_order"),
      day: { type: "date" },
      delivered_on: optionalDate,
      step: { type: "integer" },
      takes_back_id: ref("service_job_finish"),
      kept_lines: { type: "boolean" },
      type_id: requiredRef("workorder_type"),
      account_id: ref("party_account"),
      coverage_type: text,
      payer_account_id: ref("party_account"),
      return_job: { type: "boolean" },
      labour_net: { type: "integer", scale: "kurus" },
      part_net: { type: "integer", scale: "kurus" },
      net: { type: "integer", scale: "kurus" },
      vat: { type: "integer", scale: "kurus" },
      gross: { type: "integer", scale: "kurus" },
      cost: { type: "integer", scale: "kurus", nullable: true },
      resources_json: { type: "json" },
      faults_json: { type: "json" },
    },
    description:
      "A job's end on its day (1) and its reopening on its own day (-1), with what it came to: the period reports and the prim read these (workorder).",
  }),
  table("service_job_finish_line", {
    class: "main",
    columns: {
      finish_id: requiredRef("service_job_finish"),
      line_id: text,
      kind: text,
      employee_id: ref("employee_staff"),
      item_id: optionalText,
      quantity: { type: "integer", scale: "qty4" },
      net: { type: "integer", scale: "kurus" },
    },
    description:
      "The lines of a job's end that was taken back, as they were then; a job that stands has its own (workorder).",
  }),
  table("service_planned_load", {
    class: "main",
    columns: {
      resource_id: requiredRef("scheduling_resource"),
      day: { type: "date" },
      minutes: { type: "integer" },
    },
    description:
      "The minutes a past day's plan held that a later change moved away, or brought (below zero) (planning).",
  }),
  table("service_resource_capacity", {
    class: "main",
    columns: {
      resource_id: requiredRef("scheduling_resource"),
      valid_to: { type: "date" },
      minutes: { type: "integer", nullable: true },
    },
    description:
      "The daily capacity a person had until a day, before it was changed (planning).",
  }),
  table("service_stock_correction_note", {
    class: "main",
    columns: {
      correction_id: { type: "text" },
      note: { type: "text" },
    },
    description:
      "Why the stock was corrected, by the correction's source id: its movements never change (parts).",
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
  | "service_work_order_field"
  | "service_work_order_fault"
  | "service_work_order_service"
  | "service_work_order_vat"
  | "service_work_order_amount"
  | "service_package"
  | "service_package_use"
  | "service_past_job"
  | "service_invoice_payer"
  | "service_object_warranty"
  | "service_job_finish"
  | "service_job_finish_line"
  | "service_planned_load"
  | "service_resource_capacity"
  | "service_stock_correction_note";

const SERVICE_TABLE = Object.freeze(
  Object.fromEntries(
    SERVICE_TABLES.map((declared) => [declared.name, declared])
  )
) as Readonly<Record<ServiceTableName, TableDefinition>>;

export type { ServiceTableName };
export {
  SERVICE_SCHEMA_SQL,
  SERVICE_SCHEMA_STEP_2_SQL,
  SERVICE_SCHEMA_STEP_4_SQL,
  SERVICE_TABLE,
  SERVICE_TABLES,
};
