import { createHash } from "node:crypto";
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
import {
  SERVICE_SCHEMA_SQL,
  SERVICE_STEP_2_SQL,
  SERVICE_STEP_3_SQL,
  SERVICE_STEP_4_SQL,
  SERVICE_TABLE,
} from "../../lib/sqlite/schema";

/** The engine's module with only its first steps: a file as an earlier version left it. */
const chainUpTo = (steps: readonly string[]) =>
  SERVICE_MIGRATION_CHAIN.map((module) =>
    module === SERVICE_MODULE
      ? defineEngineModule({ ...SERVICE_MODULE, steps })
      : module
  );
const sha256 = (text: string): string =>
  createHash("sha256").update(text).digest("hex");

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
        "customerapproval",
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
    // Section 3.1: eleven work tables, the stage work, the intake fields, a work order's fault
    // code, the installation packages and their parts on a work order, the jobs entered
    // on a later day, and the version row.
    const tables = (
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'service\\_%' ESCAPE '\\' ORDER BY name"
        )
        .all() as { name: string }[]
    ).map((row) => row.name);
    expect(tables).toHaveLength(18);
    expect(tables).toContain("service_past_job");
    expect(tables).toContain("service_stage_work");
    expect(tables).toContain("service_work_order_field");
    expect(tables).toContain("service_work_order_fault");
    expect(tables).toContain("service_package");
    expect(tables).toContain("service_package_use");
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
    migrateModules(db, chainUpTo([SERVICE_SCHEMA_SQL]));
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
    migrateModules(db, chainUpTo([SERVICE_SCHEMA_SQL, SERVICE_STEP_2_SQL]));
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

describe("the engine's third step (7.0.0: no complaints)", () => {
  it("keeps the earlier steps as they were released", () => {
    expect(SERVICE_MODULE.steps).toHaveLength(8);
    expect(SERVICE_MODULE.steps.slice(0, 2)).toEqual([
      SERVICE_SCHEMA_SQL,
      SERVICE_STEP_2_SQL,
    ]);
    expect([sha256(SERVICE_SCHEMA_SQL), sha256(SERVICE_STEP_2_SQL)]).toEqual([
      "1826db6b93736555188c56fa3c4e0d886a47341bee82155bca67f0b6531c31a3",
      "f428fde2d9cab8322f91f757c387ded15a6fc4e7fb7104decfeb508ccfa95752",
    ]);
  });

  it("cancels the complaints' open tasks and keeps the complaints' rows", () => {
    const db = new DatabaseSync(":memory:");
    // A file as 7.0.0's second step left it.
    migrateModules(db, chainUpTo([SERVICE_SCHEMA_SQL, SERVICE_STEP_2_SQL]));
    db.exec("PRAGMA foreign_keys = OFF");
    const id = (n: number): string =>
      `00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;
    const at = "2026-12-01T09:00:00.000Z";
    const common = `'${at}', '${at}'`;
    db.exec(`
      INSERT INTO reminder_task (id, created_at, updated_at, title, kind, status)
        VALUES ('${id(1)}', ${common}, 'Şikâyet', 'feedback.complaint', 'open'),
               ('${id(2)}', ${common}, 'Şikâyet', 'feedback.complaint', 'done'),
               ('${id(3)}', ${common}, 'Parça gelince ara', 'follow_up', 'open');
      INSERT INTO service_complaint (id, created_at, updated_at, account_id, source, description,
          opened_at)
        VALUES ('${id(4)}', ${common}, '${id(5)}', 'call', 'Motor ışığı', '${at}');
    `);
    migrateModules(db, SERVICE_MIGRATION_CHAIN);
    const all = (sql: string): unknown[] =>
      db
        .prepare(sql)
        .all()
        .map((row) => ({ ...row }));
    expect(
      all(
        "SELECT id, status, version, closed_at IS NOT NULL AS closed FROM reminder_task ORDER BY id"
      )
    ).toEqual([
      { id: id(1), status: "cancelled", version: 2, closed: 1 },
      { id: id(2), status: "done", version: 1, closed: 0 },
      { id: id(3), status: "open", version: 1, closed: 0 },
    ]);
    // The table and its rows stay (retired, never dropped without the owner's approval).
    expect(SERVICE_TABLE.service_complaint.name).toBe("service_complaint");
    expect(
      all("SELECT description, deleted_at FROM service_complaint")
    ).toEqual([{ description: "Motor ışığı", deleted_at: null }]);
  }, 60_000);
});

describe("the engine's fourth step (10.0.0, ux/oto-servis.md 1.5–1.8)", () => {
  it("makes Hizmet lines İşçilik, removes signatures and intake forms, adds the postponement", () => {
    const db = new DatabaseSync(":memory:");
    // A file as 9.0.0 left it (the first three steps).
    migrateModules(
      db,
      chainUpTo([SERVICE_SCHEMA_SQL, SERVICE_STEP_2_SQL, SERVICE_STEP_3_SQL])
    );
    db.exec("PRAGMA foreign_keys = OFF");
    const id = (n: number): string =>
      `00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;
    const at = "2026-12-01T09:00:00.000Z";
    const common = `'${at}', '${at}'`;
    const columns = (table: string): string[] =>
      (
        db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
      ).map((column) => column.name);
    expect(columns("service_recall")).not.toContain("postponed_until");
    db.exec(`
      INSERT INTO workorder_line (id, created_at, updated_at, work_order_id, kind, description,
          quantity, approval_status)
        VALUES ('${id(1)}', ${common}, '${id(9)}', 'service', 'Yıkama', 10000, 'not_required'),
               ('${id(2)}', ${common}, '${id(9)}', 'part', 'Filtre', 10000, 'not_required');
      INSERT INTO attachment_document (id, created_at, updated_at, entity_type, entity_id, title,
          tag, angle, file_name)
        VALUES ('${id(3)}', ${common}, 'workorder.work_order', '${id(9)}', 'Ali', 'signature',
                'intake', 'ali.png'),
               ('${id(4)}', ${common}, 'workorder.work_order', '${id(9)}', 'Ön', 'intake',
                'front', 'on.jpg');
      INSERT INTO dynamicform_template (id, created_at, updated_at, code, code_key, name,
          name_sort, kind)
        VALUES ('${id(5)}', ${common}, 'ARAC-KABUL', 'arac-kabul', 'Araç kabul formu',
                'arac kabul formu', 'intake'),
               ('${id(6)}', ${common}, 'BAKIM', 'bakim', 'Bakım formu', 'bakim formu', '');
      INSERT INTO dynamicform_response (id, created_at, updated_at, template_id, revision_id,
          filled_at)
        VALUES ('${id(7)}', ${common}, '${id(5)}', '${id(5)}', '${at}'),
               ('${id(8)}', ${common}, '${id(6)}', '${id(6)}', '${at}');
      INSERT INTO dynamicform_answer (id, created_at, updated_at, response_id, field_code, kind,
          value_text)
        VALUES ('${id(10)}', ${common}, '${id(7)}', 'fuel', 'choice', 'half'),
               ('${id(11)}', ${common}, '${id(8)}', 'imza', 'signature', null),
               ('${id(12)}', ${common}, '${id(8)}', 'not', 'text', 'Tamam');
    `);
    migrateModules(db, SERVICE_MIGRATION_CHAIN);
    const all = (sql: string): unknown[] =>
      db
        .prepare(sql)
        .all()
        .map((row) => ({ ...row }));
    expect(columns("service_recall")).toContain("postponed_until");
    expect(all("SELECT kind, version FROM workorder_line ORDER BY id")).toEqual(
      [
        { kind: "labour", version: 2 },
        { kind: "part", version: 1 },
      ]
    );
    expect(
      all(
        "SELECT tag, deleted_at IS NOT NULL AS gone FROM attachment_document ORDER BY id"
      )
    ).toEqual([
      { tag: "signature", gone: 1 },
      { tag: "intake", gone: 0 },
    ]);
    expect(
      all(
        "SELECT field_code, deleted_at IS NOT NULL AS gone FROM dynamicform_answer ORDER BY id"
      )
    ).toEqual([
      { field_code: "fuel", gone: 1 },
      { field_code: "imza", gone: 1 },
      { field_code: "not", gone: 0 },
    ]);
    expect(
      all(
        "SELECT deleted_at IS NOT NULL AS gone FROM dynamicform_response ORDER BY id"
      )
    ).toEqual([{ gone: 1 }, { gone: 0 }]);
    expect(
      all("SELECT code, status FROM dynamicform_template ORDER BY id")
    ).toEqual([
      { code: "ARAC-KABUL", status: "passive" },
      { code: "BAKIM", status: "active" },
    ]);
  }, 60_000);
});

describe("the call's step (the request module)", () => {
  it("gives an older file's calls an empty address and device", () => {
    const db = new DatabaseSync(":memory:");
    // A file as 11.1 left it: the first four steps.
    migrateModules(
      db,
      chainUpTo([
        SERVICE_SCHEMA_SQL,
        SERVICE_STEP_2_SQL,
        SERVICE_STEP_3_SQL,
        SERVICE_STEP_4_SQL,
      ])
    );
    db.exec("PRAGMA foreign_keys = OFF");
    const at = "2026-12-01T09:00:00.000Z";
    db.exec(`
      INSERT INTO service_request (id, created_at, updated_at, code, code_key, received_at,
          channel, description, status)
        VALUES ('00000000-0000-7000-8000-000000000001', '${at}', '${at}', 'TL-000001',
                'tl-000001', '${at}', 'phone', 'Soğutmuyor', 'new');
    `);
    migrateModules(db, SERVICE_MIGRATION_CHAIN);
    expect(
      db.prepare("SELECT address, device FROM service_request").all()
    ).toEqual([{ address: "", device: "" }]);
  });
});
