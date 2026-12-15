import { DatabaseSync } from "node:sqlite";

import {
  defineEngineModule,
  migrateModules,
} from "@handijitcom/engine-kit/sqlite";
import { describe, expect, it } from "vitest";

import {
  SERVICE_MIGRATION_CHAIN,
  SERVICE_MODULE,
} from "../../lib/sqlite/chain";
import { SERVICE_SCHEMA_SQL } from "../../lib/sqlite/schema";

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

describe("the engine's second step (7.0.0: no lift, no satisfaction call)", () => {
  it("takes the retired resources out of the plan and ends the call's leftovers", () => {
    const db = new DatabaseSync(":memory:");
    // A file as 6.x left it: the 1.0.0 step only.
    const before = SERVICE_MIGRATION_CHAIN.map((module) =>
      module === SERVICE_MODULE
        ? defineEngineModule({ ...SERVICE_MODULE, steps: [SERVICE_SCHEMA_SQL] })
        : module
    );
    migrateModules(db, before);
    db.exec("PRAGMA foreign_keys = OFF");
    const id = (n: number): string =>
      `00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;
    const at = "2026-12-01T09:00:00.000Z";
    const common = `'${at}', '${at}'`;
    db.exec(`
      INSERT INTO scheduling_resource (id, created_at, updated_at, kind, name)
        VALUES ('${id(1)}', ${common}, 'lift', 'Lift 1'),
               ('${id(2)}', ${common}, 'person', 'Usta');
      INSERT INTO scheduling_plan (id, created_at, updated_at, owner_type, owner_id, starts_at,
          ends_at, resources)
        VALUES ('${id(3)}', ${common}, 'workorder.work_order', '${id(9)}', '2026-12-01T09:00',
          '2026-12-01T10:00',
          '[{"resourceId":"${id(1)}"},{"resourceId":"${id(2)}"}]');
      INSERT INTO scheduling_appointment (id, created_at, updated_at, starts_at, ends_at,
          resources)
        VALUES ('${id(4)}', ${common}, '2026-12-02T09:00', '2026-12-02T10:00',
          '[{"resourceId":"${id(1)}"}]');
      INSERT INTO scheduling_allocation (owner_type, owner_id, resource_id, units, starts_at,
          ends_at, status)
        VALUES ('scheduling.plan', '${id(3)}', '${id(1)}', 1, '2026-12-01T09:00',
          '2026-12-01T10:00', 'planned'),
               ('scheduling.plan', '${id(3)}', '${id(2)}', 1, '2026-12-01T09:00',
          '2026-12-01T10:00', 'planned');
      INSERT INTO reminder_task (id, created_at, updated_at, title, kind, status)
        VALUES ('${id(5)}', ${common}, 'Memnuniyet araması', 'feedback.call', 'open'),
               ('${id(6)}', ${common}, 'Şikâyet', 'feedback.complaint', 'open');
      INSERT INTO service_complaint (id, created_at, updated_at, account_id, source, description,
          opened_at)
        VALUES ('${id(7)}', ${common}, '${id(8)}', 'low_score', 'Düşük puan', '${at}');
      INSERT INTO service_setting (id, created_at, updated_at, key, value_json)
        VALUES ('${id(10)}', ${common}, 'feedback.lowScore', '3'),
               ('${id(11)}', ${common}, 'intake.angles', '[]');
    `);
    migrateModules(db, SERVICE_MIGRATION_CHAIN);
    const all = (sql: string): unknown[] =>
      db
        .prepare(sql)
        .all()
        .map((row) => ({ ...row }));
    expect(
      all(
        "SELECT name, deleted_at IS NOT NULL AS gone FROM scheduling_resource ORDER BY name"
      )
    ).toEqual([
      { name: "Lift 1", gone: 1 },
      { name: "Usta", gone: 0 },
    ]);
    expect(
      all("SELECT resources FROM scheduling_plan").map(
        (row) => JSON.parse((row as { resources: string }).resources) as unknown
      )
    ).toEqual([[{ resourceId: id(2) }]]);
    expect(all("SELECT resources FROM scheduling_appointment")).toEqual([
      { resources: "[]" },
    ]);
    expect(all("SELECT resource_id FROM scheduling_allocation")).toEqual([
      { resource_id: id(2) },
    ]);
    expect(all("SELECT kind, status FROM reminder_task ORDER BY kind")).toEqual(
      [
        { kind: "feedback.call", status: "cancelled" },
        { kind: "feedback.complaint", status: "open" },
      ]
    );
    expect(all("SELECT source FROM service_complaint")).toEqual([
      { source: "call" },
    ]);
    expect(
      all("SELECT key FROM service_setting WHERE deleted_at IS NULL")
    ).toEqual([{ key: "intake.angles" }]);
  }, 60_000);
});
