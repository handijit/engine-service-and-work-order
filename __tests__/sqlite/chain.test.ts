import { DatabaseSync } from "node:sqlite";

import { migrateModules } from "@handijitcom/engine-kit/sqlite";
import { describe, expect, it } from "vitest";

import { SERVICE_MIGRATION_CHAIN } from "../../lib/sqlite/chain";

describe("the migration chain", () => {
  it("migrates every wave-1 package and the engine in the contract's order", () => {
    const db = new DatabaseSync(":memory:");
    const report = migrateModules(db, SERVICE_MIGRATION_CHAIN);
    expect(report.map((step) => step.name)).toMatchInlineSnapshot(`
      [
        "data",
        "enginekit",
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
        "asset",
        "vehicle",
        "scheduling",
        "employee",
        "workorder",
        "dynamicform",
        "customerapproval",
        "safekeeping",
        "commission",
        "service",
      ]
    `);
    // Section 3.1: eleven work tables, the stage work (M4b) and the version row (FAZ4 R1).
    const tables = (
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'service\\_%' ESCAPE '\\' ORDER BY name"
        )
        .all() as { name: string }[]
    ).map((row) => row.name);
    expect(tables).toHaveLength(13);
    expect(tables).toContain("service_stage_work");
    expect(tables).toContain("service_schema");
    // A second run finds every module up to date and changes nothing.
    expect(
      migrateModules(db, SERVICE_MIGRATION_CHAIN).every(
        (step) => step.from === step.to
      )
    ).toBe(true);
  }, 60_000);
});
