import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  refusalOf,
  reportRows,
  rowOf,
  save,
  SLOW,
  valueOf,
  writer,
} from "../support/world";

let world: TestWorld;
beforeEach(() => {
  world = createTestWorld({
    now: () => Date.parse("2026-11-12T09:00:00.000Z"),
  });
});
afterEach(() => {
  world.close();
});

type Page = { rows: Record<string, unknown>[]; total: number };

describe("asset: types, objects and plans", () => {
  it(
    "keeps object types, objects with their owner, and their plans",
    () => {
      const boiler = save(world, "asset.type", {
        code: "kombi",
        name: "Kombi",
        identity_label: "Seri no",
        second_label: "Model kodu",
        meter_unit: "hour",
      });
      expect(boiler).toMatchObject({
        second_label: "Model kodu",
        meter_unit: "hour",
      });
      const renamed = save(world, "asset.type", {
        id: boiler.id,
        version: boiler.version,
        name: "Kombi cihazı",
        second_label: null,
      });
      expect(renamed).toMatchObject({
        name: "Kombi cihazı",
        second_label: null,
        code: "kombi",
      });
      const types = world.call<Page>("asset.type:list", { limit: 1 });
      expect(types.total).toBe(2);
      expect(types.rows).toHaveLength(1);

      const owner = save(world, "party.account", {
        name: "Ev Sahibi",
        kind: "individual",
      });
      const tenant = save(world, "party.account", {
        name: "Kiracı",
        kind: "individual",
      });
      const unit = save(world, "asset.object", {
        type: boiler.id,
        code: "SN-001",
        second_code: "MX-24",
        name: "Salon kombisi",
        status: "active",
        owner: owner.id,
        in_service_on: "2020-05-01",
        note: "Balkon",
      });
      expect(unit).toMatchObject({
        owner: owner.id,
        label_code: null,
        note: "Balkon",
      });
      const child = save(world, "asset.object", {
        type: boiler.id,
        code: "SN-002",
        parent: unit.id,
      });
      expect(child.parent).toBe(unit.id);
      const same = save(world, "asset.object", {
        id: unit.id,
        version: unit.version,
        owner: owner.id,
        status: "faulty",
      });
      expect(same).toMatchObject({ status: "faulty", owner: owner.id });
      expect(
        refusalOf(
          world.call("asset.object:save", {
            id: unit.id,
            version: same.version,
            owner: "01a26e49-0000-7000-8000-000000000000",
          })
        )
      ).toMatchObject({ code: "NOT_FOUND", reason: "accountNotFound" });
      const ended = save(world, "asset.object", {
        id: unit.id,
        version: same.version,
        owner: null,
      });
      expect(ended.owner).toBeNull();
      valueOf(
        world.call("asset.ownership.transfer", {
          object: unit.id,
          account: tenant.id,
          on: "2026-11-01",
        })
      );
      const closed = save(world, "asset.object", {
        id: unit.id,
        version: ended.version,
        owner: null,
      });
      expect(closed.owner).toBeNull();
      expect(
        world.read(
          "SELECT to_date FROM asset_ownership WHERE object_id = ? AND deleted_at IS NULL",
          unit.id
        )
      ).toEqual([{ to_date: "2026-11-11" }]);
      save(world, "asset.object", {
        id: child.id,
        version: child.version,
        owner: null,
      });
      const moved = save(world, "asset.object", {
        id: child.id,
        version: child.version,
        owner: tenant.id,
      });
      expect(moved.owner).toBe(tenant.id);
      expect(
        world.call<Page>("asset.object:list", {
          search: "sn 002",
          filters: { type: [boiler.id] },
        }).rows
      ).toMatchObject([{ id: child.id }]);
      expect(
        world.call<Page>("asset.object:list", {
          filters: { status: ["faulty"] },
        }).total
      ).toBe(1);

      const plan = save(world, "asset.plan", {
        object: unit.id,
        name: "Yıllık bakım",
        interval_unit: "month",
        interval_every: 12,
        start_on: "2026-01-10",
        reminder_days: 15,
      });
      expect(plan).toMatchObject({
        due_on: "2027-01-10",
        days_left: 59,
        active: true,
      });
      const meterPlan = save(world, "asset.plan", {
        object: unit.id,
        name: "Sayaç bakımı",
        meter_every: 1000,
        start_meter: 0,
        active: false,
      });
      expect(meterPlan.active).toBe(false);
      const paused = save(world, "asset.plan", {
        id: plan.id,
        version: plan.version,
        name: "Yıllık periyodik bakım",
      });
      expect(paused.interval_every).toBe(12);
      expect(
        world.call<Page>("asset.plan:list", {
          search: "periyodik",
          filters: { object: [unit.id] },
        }).rows
      ).toMatchObject([{ id: plan.id }]);
      rowOf(
        world.call("asset.plan:remove", {
          id: meterPlan.id,
          version: meterPlan.version,
        })
      );
      rowOf(
        world.call("asset.object:remove", {
          id: child.id,
          version: moved.version,
        })
      );
      const spare = save(world, "asset.type", { code: "yedek", name: "Yedek" });
      rowOf(
        world.call("asset.type:remove", {
          id: spare.id,
          version: spare.version,
        })
      );
      expect(refusalOf(world.call("asset.type:get", spare.id)).code).toBe(
        "NOT_FOUND"
      );
      expect(refusalOf(world.call("asset.object:get", child.id)).code).toBe(
        "NOT_FOUND"
      );
      expect(refusalOf(world.call("asset.plan:get", meterPlan.id)).code).toBe(
        "NOT_FOUND"
      );
    },
    SLOW
  );
});

describe("asset: section 5.2's operations", () => {
  it(
    "looks objects up, posts and voids readings, transfers, lists due plans, gives labels",
    () => {
      const owner = save(world, "party.account", {
        name: "Sürücü",
        kind: "individual",
      });
      const buyer = save(world, "party.account", {
        name: "Alıcı",
        kind: "individual",
      });
      const car = save(world, "vehicle.profile", {
        plate: "34 ABC 123",
        owner: owner.id,
      });
      const object = car.object as string;
      expect(
        valueOf<{ id: string; owner: string }[]>(
          world.call("asset.object.lookup", { code: "34abc123" })
        )
      ).toMatchObject([{ id: object, owner: owner.id }]);
      expect(
        valueOf(world.call("asset.object.lookup", { code: "YOK" }))
      ).toEqual([]);

      const first = valueOf<{ id: string; suspicious: boolean }>(
        world.call("asset.meter.post", {
          object,
          at: "2026-08-14T09:00:00.000Z",
          value: 10_000,
        })
      );
      expect(first.suspicious).toBe(false);
      valueOf(
        world.call("asset.meter.post", {
          object,
          at: "2026-11-12T06:00:00.000Z",
          value: 13_000,
          source: { type: "workorder.work_order", id: object },
          note: "Kabul",
        })
      );
      const fast = valueOf<{ id: string; suspicious: boolean; flag: string }>(
        world.call("asset.meter.post", { object, value: 30_000 })
      );
      expect(fast).toMatchObject({ suspicious: true, flag: "fast" });
      expect(
        valueOf(
          world.call("asset.meter.void", {
            id: fast.id,
            reason: "Yanlış giriş",
          })
        )
      ).toBe(fast.id);

      save(world, "asset.plan", {
        object,
        name: "Periyodik bakım",
        interval_unit: "month",
        interval_every: 12,
        meter_every: 10_000,
        start_on: "2026-08-14",
        start_meter: 10_000,
      });
      const due = valueOf<{ state: { dueOn: string } }[]>(
        world.call("asset.plan.due", { withinDays: 366 })
      );
      expect(due[0]?.state.dueOn).toBe("2027-06-10");
      expect(
        valueOf<unknown[]>(
          world.call("asset.plan.due", { on: "2026-11-12", kinds: ["control"] })
        )
      ).toEqual([]);

      const transferred = valueOf<string>(
        world.call("asset.ownership.transfer", {
          object,
          account: buyer.id,
          on: "2026-11-20",
          second: { id: owner.id, name: "Eski sürücü" },
        })
      );
      expect(transferred).toHaveLength(36);
      valueOf(
        world.call("asset.ownership.transfer", {
          object,
          account: owner.id,
          on: "2026-11-25",
          second: { id: buyer.id },
        })
      );
      expect(
        refusalOf(
          world.call("asset.ownership.transfer", {
            object,
            account: "01a26e49-0000-7000-8000-000000000000",
            on: "2026-11-30",
          })
        )
      ).toMatchObject({ code: "NOT_FOUND", reason: "accountNotFound" });

      const history = valueOf<{
        readings: unknown[];
        owners: unknown[];
        plans: unknown[];
      }>(world.call("asset.object.history", { object }));
      expect(history.readings.length).toBeGreaterThanOrEqual(3);
      expect(history.owners.length).toBeGreaterThanOrEqual(2);
      expect(history.plans).toHaveLength(1);
      expect(
        refusalOf(
          world.call("asset.object.history", {
            object: "01a26e49-0000-7000-8000-000000000000",
          })
        )
      ).toMatchObject({ code: "NOT_FOUND", reason: "objectNotFound" });

      const labels = valueOf<{ labelCode: string }[]>(
        world.call("asset.labels.assign", {
          objects: [object],
          prefix: "AR",
          width: 4,
        })
      );
      expect(labels[0]?.labelCode).toBe("AR0001");
      expect(
        refusalOf(world.call("asset.labels.assign", { objects: [] })).code
      ).toBe("INVALID");
    },
    SLOW
  );

  it(
    "shows a plan's next day after an undo wrote its rule back",
    () => {
      const owner = save(world, "party.account", {
        name: "Ayşe Yılmaz",
        kind: "individual",
      });
      const car = save(world, "vehicle.profile", {
        plate: "35 KL 778",
        owner: owner.id,
      });
      const plan = save(world, "asset.plan", {
        object: car.object as string,
        name: "Kontrol",
        interval_unit: "month",
        interval_every: 12,
        start_on: "2026-08-14",
        reminder_days: 15,
      });
      expect(plan.due_on).toBe("2027-08-14");
      // An undo writes the row's earlier values itself, past the plans' service.
      const undo = (every: number): void => {
        const db = writer(world);
        db.prepare(
          "UPDATE asset_plan_rule SET interval_every = ? WHERE id = ?"
        ).run(every, plan.id);
        db.close();
      };
      const reportedDay = (): unknown =>
        reportRows(world, "R10").find((row) => row.plan === "Kontrol")?.due_on;
      undo(6);
      expect(rowOf(world.call("asset.plan:get", plan.id)).due_on).toBe(
        "2027-02-14"
      );
      undo(3);
      expect(
        world
          .call<Page>("asset.plan:list", { filters: { object: [car.object] } })
          .rows.find((row) => row.id === plan.id)?.due_on
      ).toBe("2026-11-14");
      undo(9);
      expect(reportedDay()).toBe("2027-05-14");
    },
    SLOW
  );
});
