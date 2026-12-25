import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { DataReply } from "@handijitcom/data";
import {
  SERVICE_SAMPLE_DATA,
  serveServiceDataProcess,
  workshopSampleScript,
} from "@handijitcom/engine-service-and-work-order/sqlite";
import type { WorkshopSampleData } from "@handijitcom/engine-service-and-work-order/sqlite";
import {
  createTestWorld,
  HOST_MODULES,
} from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it, vi } from "vitest";

import { refusalOf, save, SLOW, valueOf, writer } from "../support/world";

type Hit = { kind: string; id: string; title: string; subtitle?: string };

describe("sample: the frame of a program's sample data", () => {
  it(
    "loads once, marks every row it wrote and clears them",
    () => {
      const world = createTestWorld({
        now: () => Date.parse("2026-12-14T09:00:00.000Z"),
      });
      try {
        const loaded = valueOf<{ rows: number }>(world.call("sample.load"));
        // The sample workshop (engine document section 10): 25 vehicles, 40 work orders, 4
        // technicians (each an usta of the plan; 7.0: no lifts), 60 parts, 8 tyre
        // sets, no satisfaction score.
        const count = (sql: string): number =>
          world.read<{ n: number }>(`SELECT COUNT(*) AS n FROM ${sql}`)[0]
            ?.n as number;
        expect({
          vehicles: count("vehicle_profile"),
          workOrders: count("workorder_work_order"),
          delivered: count("workorder_work_order WHERE status = 'closed'"),
          resources: count("scheduling_resource"),
          ustas: count("scheduling_resource WHERE kind = 'person'"),
          scores: count("communication_satisfaction"),
          technicians: count("employee_staff"),
          parts: count("product_product WHERE kind = 'stock'"),
          tyreSets: count("safekeeping_item"),
        }).toEqual({
          vehicles: 25,
          workOrders: 40,
          delivered: 34,
          resources: 4,
          ustas: 4,
          scores: 0,
          technicians: 4,
          parts: 60,
          tyreSets: 8,
        });
        // Section 10: the dates lie in the past and follow the day it is loaded on; a delivered
        // order is invoiced and paid, the parts come from stock, the vehicles have their make.
        const today = "2026-12-14";
        const [span] = world.read<{
          first: string;
          last: string;
          days: number;
        }>(
          "SELECT MIN(opened_on) AS first, MAX(opened_on) AS last, COUNT(DISTINCT opened_on) AS days FROM workorder_work_order"
        );
        expect(span).toEqual({
          first: "2026-08-18",
          last: "2026-12-13",
          days: 40,
        });
        expect({
          invoices: count(
            "commercialdocument_document WHERE type = 'sales_invoice' AND status = 'final'"
          ),
          undated: count(
            "commercialdocument_document WHERE type = 'sales_invoice' AND date >= (SELECT MAX(opened_on) FROM workorder_work_order)"
          ),
          // The customers' 33 collections (one job left on credit) and the staff's money (Personel): each month's
          // advance and meal in cash and the salaries by transfer, this month's advance.
          payments: count("treasury_movement WHERE kind = 'collection'"),
          staffPayments: count("treasury_movement WHERE kind = 'expense'"),
          stocked: count("stock_balance WHERE quantity > 0"),
          openOrders: count(
            "commercialdocument_document WHERE type = 'purchase_order'"
          ),
          withoutMake: count("vehicle_profile WHERE make IS NULL OR make = ''"),
          placedSets: count(
            "safekeeping_position p JOIN safekeeping_item i ON i.id = p.item_id WHERE p.bin_location_id IS NOT NULL AND i.asset_id IS NOT NULL AND i.piece_count = 4"
          ),
          appointments: count(
            `scheduling_appointment WHERE starts_at > '${today}'`
          ),
          recalls: count("service_recall"),
        }).toEqual({
          invoices: 34,
          staffPayments: 29,
          undated: 0,
          payments: 33,
          stocked: 60,
          openOrders: 2,
          withoutMake: 0,
          placedSets: 8,
          appointments: 3,
          recalls: 3,
        });
        // Audit N05: the past's moments are the past's too. The history, the tyre sets' intake,
        // the calls (none: no satisfaction call) and the reminders (a few due, not every plan overdue)
        // follow the moment each was written at.
        expect({
          historyToday: count(
            `workflow_transition WHERE occurred_at >= '${today}'`
          ),
          deliveredDays: world.read<{ n: number }>(
            "SELECT COUNT(DISTINCT substr(occurred_at, 1, 10)) AS n FROM workflow_transition WHERE transition_key = 'deliver'"
          )[0]?.n,
          startedLater: count(
            `workflow_transition t JOIN workorder_work_order w ON w.id = t.subject_id
              WHERE t.transition_key = 'start' AND substr(t.occurred_at, 1, 10) <> w.opened_on`
          ),
          keptToday: count(
            `safekeeping_position WHERE received_at >= '${today}'`
          ),
          calls: count("reminder_task WHERE kind = 'feedback.call'"),
          overdueRecalls: count(`service_recall WHERE due_on < '${today}'`),
        }).toEqual({
          historyToday: 0,
          deliveredDays: 34,
          startedLater: 0,
          keptToday: 0,
          calls: 0,
          overdueRecalls: 1,
        });
        expect(valueOf(world.call("sample.status"))).toEqual(loaded);
        expect(refusalOf(world.call("sample.load"))).toMatchObject({
          code: "CONFLICT",
          reason: "sampleLoaded",
        });
        save(world, "party.account", {
          name: "Gerçek müşteri",
          kind: "individual",
        });
        expect(valueOf(world.call("sample.clear"))).toEqual(loaded);
        expect(valueOf(world.call("sample.status"))).toEqual({ rows: 0 });
        // Nothing of the sample's stock is left in the derived tables either.
        expect(
          world.read(
            "SELECT (SELECT COUNT(*) FROM stock_balance) + (SELECT COUNT(*) FROM stock_summary) + (SELECT COUNT(*) FROM stock_daily) AS n"
          )
        ).toEqual([{ n: 0 }]);
        expect(world.read("SELECT name FROM party_account")).toEqual([
          { name: "Gerçek müşteri" },
        ]);
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "keeps no tyre set in a program without the tyre hotel",
    () => {
      // Oto servis (ux/oto-servis.md 1): no tyre hotel. The sample's sets come only with
      // `safekeeping`, also when the sector's lists name tyres.
      const world = createTestWorld({
        modules: HOST_MODULES.filter((module) => module !== "safekeeping"),
        now: () => Date.parse("2026-12-14T09:00:00.000Z"),
      });
      try {
        valueOf(world.call("sample.load"));
        expect(
          world.read<{ n: number }>(
            "SELECT (SELECT COUNT(*) FROM safekeeping_item) + (SELECT COUNT(*) FROM safekeeping_position) + (SELECT COUNT(*) FROM stock_location l JOIN stock_warehouse w ON w.id = l.warehouse_id WHERE w.code = 'EMANET') AS n"
          )
        ).toEqual([{ n: 0 }]);
        expect(
          world.read<{ n: number }>(
            "SELECT COUNT(*) AS n FROM workorder_work_order"
          )[0]?.n
        ).toBe(40);
      } finally {
        world.close();
      }
      // With the tyre hotel but a sector that names no tyres: no set either.
      const untyred = createTestWorld({
        now: () => Date.parse("2026-12-14T09:00:00.000Z"),
        sector: {
          sample: workshopSampleScript(
            Object.fromEntries([
              ...Object.entries(SERVICE_SAMPLE_DATA).filter(
                ([key]) => key !== "tyres"
              ),
              // A tyre hotel keeps no maintenance plans either; its two ustas take the
              // coming days' appointments in turn.
              ["maintenancePlans", false],
              ["technicians", ["Kemal Usta", "Yusuf Usta"]],
              ["appointmentNote", "Sezon değişimi randevusu (örnek)"],
            ]) as unknown as WorkshopSampleData
          ),
        },
      });
      try {
        valueOf(untyred.call("sample.load"));
        expect(
          untyred.read<{ n: number }>(
            "SELECT COUNT(*) AS n FROM safekeeping_item"
          )
        ).toEqual([{ n: 0 }]);
        expect(
          untyred.read<{ n: number }>(
            "SELECT COUNT(*) AS n FROM asset_plan_rule"
          )
        ).toEqual([{ n: 0 }]);
        expect(
          untyred.read<{ note: string }>(
            "SELECT DISTINCT note FROM scheduling_appointment WHERE deleted_at IS NULL"
          )
        ).toEqual([{ note: "Sezon değişimi randevusu (örnek)" }]);
      } finally {
        untyred.close();
      }
    },
    SLOW
  );

  it(
    "takes the sector's work types and adds none beside them",
    () => {
      const world = createTestWorld();
      try {
        // A sector's list, installed before the sample (oto servis' set-up): one of its codes
        // is a job's, the other is not.
        for (const [code, name] of [
          ["ORN-BAKIM", "Bakım"],
          ["ARIZA", "Arıza"],
        ] as const)
          save(world, "workorder.type", { code, name });
        valueOf(world.call("sample.load"));
        expect(
          world.read(
            "SELECT t.code, COUNT(w.id) AS orders FROM workorder_type t LEFT JOIN workorder_work_order w ON w.type_id = t.id GROUP BY t.code ORDER BY t.code"
          )
        ).toEqual([
          { code: "ARIZA", orders: 16 },
          { code: "ORN-BAKIM", orders: 24 },
        ]);
        valueOf(world.call("sample.clear"));
        expect(
          world.read("SELECT code FROM workorder_type ORDER BY code")
        ).toEqual([{ code: "ARIZA" }, { code: "ORN-BAKIM" }]);
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "runs a sector's script through the operations and undoes all of it on a refusal",
    () => {
      const world = createTestWorld({
        sector: {
          sample: (call, { today, documentLines }) => {
            expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
            expect(documentLines("no-such-document")).toEqual([]);
            const value = call<{ value: string }>("core.settings.save", {
              key: "sector.demo.ready",
              value: true,
            });
            expect(value).toBe(1);
            call("party.account:save", { name: "Örnek", kind: "individual" });
            call("party.account:save", { name: "", kind: "individual" });
          },
        },
      });
      try {
        expect(refusalOf(world.call("sample.load"))).toMatchObject({
          code: "BLOCKED",
          reason: "sampleRefused",
        });
        expect(world.read("SELECT COUNT(*) AS n FROM party_account")).toEqual([
          { n: 0 },
        ]);
        // Nothing to clear: no row, no stock to build again.
        expect(valueOf(world.call("sample.clear"))).toEqual({ rows: 0 });
      } finally {
        world.close();
      }
    },
    SLOW
  );
});

describe("shell: the global search and the company's identity", () => {
  it(
    "finds a work order by its number, a vehicle by its plate, an account and a product",
    () => {
      const world = createTestWorld();
      try {
        const owner = save(world, "party.account", {
          name: "Ayşe Yılmaz",
          kind: "individual",
          phone: "0532 987 65 43",
        });
        save(world, "party.account", { name: "Ayşe Kaya", kind: "individual" });
        const car = save(world, "vehicle.profile", {
          plate: "34 abc 123",
          owner: owner.id,
        });
        save(world, "catalog.product", {
          code: "AYS",
          name: "Ayşe filtresi",
          kind: "stock",
          unit: "adet",
        });
        const type = save(world, "workorder.type", {
          code: "B",
          name: "Bakım",
        });
        const order = save(world, "workorder.work-order", {
          type: type.id,
          account: owner.id,
          object: car.object,
          complaint: "Ses var",
        });
        save(world, "workorder.work-order", {
          type: type.id,
          account: owner.id,
        });
        const search = (text: string) =>
          valueOf<Hit[]>(world.call("shell.search", { text }));
        expect(search("IE000001")).toEqual([
          {
            kind: "work-order",
            id: order.id,
            title: "IE000001",
            // Its object and customer; one without an object, its customer.
            subtitle: "34 ABC 123 · Ayşe Yılmaz",
          },
        ]);
        expect(search("ie 2")).toMatchObject([
          { title: "IE000002", subtitle: "Ayşe Yılmaz" },
        ]);
        // Mostly typed without its letters.
        for (const typed of ["2", "000002"])
          expect(search(typed)[0]).toMatchObject({
            kind: "work-order",
            title: "IE000002",
          });
        expect(search("34ABC123")).toMatchObject([
          { kind: "object", title: "34 ABC 123" },
        ]);
        // A part of the plate finds it too, once.
        expect(search("34 AB").filter((hit) => hit.kind === "object")).toEqual([
          { kind: "object", id: car.object, title: "34 ABC 123" },
        ]);
        const db = writer(world);
        db.prepare("UPDATE asset_object SET name = 'Beyaz Doblo'").run();
        db.close();
        expect(search("34ABC123")).toMatchObject([{ subtitle: "Beyaz Doblo" }]);
        expect(search("ayşe").map((hit) => [hit.kind, hit.subtitle])).toEqual([
          ["account", undefined],
          // The phone as people read it, not as it is kept.
          ["account", "0532 987 65 43"],
          ["product", "AYS"],
        ]);
        const dbObject = world.read<{ id: string }>(
          "SELECT id FROM asset_object"
        )[0];
        expect(dbObject).toBeDefined();
      } finally {
        world.close();
      }
    },
    SLOW
  );

  // A walk of the index would answer the same and read every work order of the file, which the few
  // rows of a test never show: SQLite's own plan is asked.
  it(
    "finds a work order's number by its index",
    () => {
      const plans: string[] = [];
      const world = createTestWorld({
        sector: {
          operations: ({ db: { raw } }) => {
            const prepare = raw.prepare.bind(raw);
            raw.prepare = (sql) => {
              if (sql.includes("FROM workorder_work_order w"))
                plans.push(
                  ...(
                    prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as {
                      detail: string;
                    }[]
                  ).map(({ detail }) => detail)
                );
              return prepare(sql);
            };
            return {};
          },
        },
      });
      try {
        valueOf(world.call("shell.search", { text: "ie 12" }));
        expect(plans[0]).toMatch(/^SEARCH w USING INDEX .*\(code_key=\?\)/u);
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "searches only the modules that are on; an object with a name shows it",
    () => {
      const world = createTestWorld({
        modules: ["core", "party", "attachments", "asset", "shell"],
      });
      try {
        const [type] = world.read<{ id: string }>("SELECT id FROM asset_type");
        expect(type).toBeUndefined();
        expect(valueOf(world.call("shell.search", { text: "IE1" }))).toEqual(
          []
        );
      } finally {
        world.close();
      }
      const bare = createTestWorld({ modules: ["core", "shell"] });
      try {
        expect(valueOf(bare.call("shell.search", { text: "ayşe" }))).toEqual(
          []
        );
      } finally {
        bare.close();
      }
    },
    SLOW
  );

  it(
    "sets a new file up as the registry's company once and saves its identity",
    () => {
      const world = createTestWorld();
      const id = "0194f3b2-7c4e-7000-8000-000000000001";
      try {
        expect(valueOf(world.call("shell.company.get"))).toBeNull();
        const made = valueOf<{ version: number }>(
          world.call("shell.company.ensure", { id, name: "Usta Oto" })
        );
        expect(
          valueOf(world.call("shell.company.ensure", { id, name: "Başka" }))
        ).toEqual(made);
        expect(
          valueOf(
            world.call("shell.company.save", {
              version: made.version,
              phone: "02124445566",
              tax_number: "1234567890",
            })
          )
        ).toMatchObject({
          name: "Usta Oto",
          // Kept as it is read; one that is not a Turkish number as typed, none.
          phone: "0212 444 55 66",
          version: 2,
        });
        const odd = valueOf<{ version: number; phone: string | null }>(
          world.call("shell.company.save", { version: 2, phone: " 444 1 234 " })
        );
        expect(odd.phone).toBe("444 1 234");
        // A save without the phone keeps it.
        const named = valueOf<{ version: number; phone: string | null }>(
          world.call("shell.company.save", { version: 3, name: "Usta Oto 2" })
        );
        expect(named.phone).toBe("444 1 234");
        expect(
          valueOf<{ phone: string | null }>(
            world.call("shell.company.save", {
              version: named.version,
              phone: "",
            })
          ).phone
        ).toBeNull();
        expect(
          refusalOf(
            world.call("shell.company.save", { version: 1, tax_number: "12" })
          ).code
        ).toBe("INVALID");
        expect(valueOf(world.call("shell.company.get"))).toMatchObject({ id });
      } finally {
        world.close();
      }
    },
    SLOW
  );
});

describe("the data process's entry", () => {
  it(
    "serves the engine on the company's data.sqlite and closes with the process",
    async () => {
      const directory = mkdtempSync(join(tmpdir(), "engine-service-process-"));
      const replies: DataReply[] = [];
      const listeners: ((event: { data: unknown }) => void)[] = [];
      const port = {
        on: (
          _event: "message",
          handler: (event: { data: unknown }) => void
        ) => {
          listeners.push(handler);
        },
        postMessage: (reply: DataReply) => replies.push(reply),
      };
      const closes: (() => void)[] = [];
      const server = serveServiceDataProcess(
        port as never,
        { modules: ["core", "party", "attachments"] },
        (close) => closes.push(close)
      );
      const once = vi.spyOn(process, "once").mockReturnValue(process);
      serveServiceDataProcess(port as never, { modules: ["core"] }).stop();
      expect(once).toHaveBeenCalledWith("exit", expect.any(Function));
      try {
        listeners[0]?.({
          data: {
            id: 1,
            request: {
              type: "init",
              dataDirectory: directory,
              backupDirectory: directory,
            },
          },
        });
        await vi.waitFor(() => expect(replies).toHaveLength(1), {
          timeout: 10_000,
        });
        expect(replies[0]).toMatchObject({ id: 1, ok: true });
        expect(closes).toHaveLength(1);
      } finally {
        server.stop();
        closes.forEach((close) => close());
        rmSync(directory, { recursive: true, force: true });
      }
    },
    SLOW
  );
});
