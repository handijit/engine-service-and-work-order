import { defineTable } from "@handijitcom/data";
import type { TableDefinition } from "@handijitcom/data";

const PREFIX = "service_";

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

/** The declarations of the engine's tables (`defineTable`), in the order they were made. */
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
      // Of a published version's job, written in the job's note too; nothing writes them.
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
      // ux/oto-servis.md 1.8: "Ertele" on Bakımı gelenler hides the row until this day.
      postponed_until: optionalDate,
    },
  }),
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
    description:
      "The complaints of a file from before 7.0: kept, no screen reads them.",
  }),
  table("service_stage_work", {
    class: "main",
    columns: {
      work_order_id: requiredRef("workorder_work_order"),
      stage: text,
      employee_id: requiredRef("employee_staff"),
    },
    description:
      "The staff who worked a stage of a job of a published version: its stage share prim is still split by them (commission).",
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
  table("service_work_order_vat", {
    class: "main",
    columns: {
      work_order_id: requiredRef("workorder_work_order"),
      is_priced_net: { type: "boolean" },
    },
    description:
      "The work orders whose prices take their VAT on top; every other one has it in them. One priced without it (a published version's) takes a card's price without it too.",
  }),
  table("service_work_order_discount", {
    class: "main",
    columns: {
      work_order_id: requiredRef("workorder_work_order"),
      rate: { type: "integer", scale: "pct2", nullable: true },
      amount: { type: "integer", scale: "kurus" },
      settled: { type: "integer", scale: "kurus", nullable: true },
    },
    description:
      "What a work order's customer was let off: a percent of their part, and an amount over it in the job's prices (with their VAT or without it, as they are). `settled` is what the job was to come to with it: what was left unpaid is let off to the kuruş where the VAT's rounding cannot say it.",
  }),
  table("service_earlier_match", {
    class: "main",
    columns: {
      credit_id: requiredRef("party_movement"),
      debit_id: requiredRef("party_movement"),
    },
    description:
      "The payments of a job that an earlier version closed another debt of the customer with: what they closed stays closed, whatever is written of the job since.",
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
      over: { type: "integer" },
      over_line_id: ref("workorder_line"),
    },
    description:
      "A part an installation package includes on a work order: its line, how much it goes over and the line that charges it.",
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
      unit_code: optionalText,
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
  | "service_complaint"
  | "service_stage_work"
  | "service_work_order_field"
  | "service_work_order_fault"
  | "service_work_order_vat"
  | "service_work_order_discount"
  | "service_earlier_match"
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
export { SERVICE_TABLE, SERVICE_TABLES };
