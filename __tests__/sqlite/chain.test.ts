import { DatabaseSync } from "node:sqlite";

import { migrateModules } from "@handijitcom/engine-kit/sqlite";
import { describe, expect, it } from "vitest";

import { SERVICE_MIGRATION_CHAIN } from "../../lib/sqlite/chain";

describe("the migration chain", () => {
  it("migrates every domain package and the engine in the contract's order", () => {
    const db = new DatabaseSync(":memory:");
    const report = migrateModules(db, SERVICE_MIGRATION_CHAIN);
    expect(report.map((step) => step.name)).toMatchInlineSnapshot(`
      [
        "data",
        "access",
        "workflow",
        "print",
        "report",
        "doctemplate",
        "party",
        "tax",
        "customfield",
        "attachment",
        "reminder",
        "communication",
        "product",
        "stock",
        "commercialdocument",
        "treasury",
        "billingschedule",
        "asset",
        "vehicle",
        "scheduling",
        "employee",
        "workorder",
        "dynamicform",
        "safekeeping",
        "casefile",
        "opportunity",
        "contract",
        "sla",
        "fieldvisit",
        "commission",
        "service",
      ]
    `);
    // Section 3.1: the engine's own tables and the version row.
    const tables = (
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'service\\_%' ESCAPE '\\' ORDER BY name"
        )
        .all() as { name: string }[]
    ).map((row) => row.name);
    expect(tables).toEqual([
      "service_brand",
      "service_brand_claim",
      "service_complaint",
      "service_earlier_match",
      "service_external_job",
      "service_fault_code",
      "service_invoice_payer",
      "service_job_finish",
      "service_job_finish_line",
      "service_object_warranty",
      "service_package",
      "service_package_use",
      "service_part_wait",
      "service_past_job",
      "service_planned_load",
      "service_recall",
      "service_request",
      "service_request_priority",
      "service_resource_capacity",
      "service_schema",
      "service_sequence",
      "service_setting",
      "service_stage_work",
      "service_stock_correction_note",
      "service_work_order_amount",
      "service_work_order_discount",
      "service_work_order_fault",
      "service_work_order_field",
      "service_work_order_vat",
    ]);
    // A second run finds every module up to date and changes nothing.
    expect(
      migrateModules(db, SERVICE_MIGRATION_CHAIN).every(
        (step) => step.from === step.to
      )
    ).toBe(true);
  }, 60_000);
});
