import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { createDataContext } from "@handijitcom/data/sqlite";
import { createStockService } from "@handijitcom/domain-stock/sqlite";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { partCard } from "../support/parts";
import {
  deliver,
  questionOf,
  refusalOf,
  reportRows,
  save,
  setLabour,
  SLOW,
  valueOf,
  writer,
} from "../support/world";

/** Entered on 12 November 2026 for a car received on 3 March and handed over on 5 March. */
const NOW = "2026-11-12T09:00:00.000Z";
const RECEIVED = "2026-03-03";
const DELIVERED = "2026-03-05";

let clock = NOW;
let world: TestWorld;
let car: string;
let owner: string;
let type: string;
let part: string;

beforeEach(() => {
  clock = NOW;
  world = createTestWorld({ now: () => Date.parse(clock) });
  owner = save(world, "party.account", {
    name: "Merve Koç",
    kind: "individual",
    phone: "0532 123 45 67",
  }).id;
  car = save(world, "vehicle.profile", { plate: "34 ABC 123", owner })
    .object as string;
  type = save(world, "workorder.type", {
    code: "BAKIM",
    name: "Bakım",
  }).id;
  part = partCard(world, "FLT").id;
});
afterEach(() => {
  world.close();
});

const all = <T>(sql: string, ...params: string[]): T[] =>
  world.read(sql, ...params) as T[];
const enter = (more: object = {}): { id: string } => {
  const { workOrder } = valueOf<{ workOrder: { id: string } }>(
    world.call("intake.finish", {
      object: car,
      type,
      receivedOn: RECEIVED,
      deliveredOn: DELIVERED,
      ...more,
    })
  );
  return { id: workOrder.id };
};
const addPart = (workOrder: string): string =>
  valueOf<string>(
    world.call("workorder.line.add", {
      workOrder,
      kind: "part",
      product: part,
      quantity: 10_000,
      deductStock: true,
    })
  );
type Order = {
  status: string;
  opened_on: string;
  completed_on: string | null;
  version: number;
};
const orderOf = (id: string): Order =>
  all<Order>(
    "SELECT status, opened_on, completed_on, version FROM workorder_work_order WHERE id = ?",
    id
  )[0] as Order;
const movements = (id: string): { date: string; direction: number }[] =>
  all("SELECT date, direction FROM stock_movement WHERE source_id = ?", id);
type Head = {
  past: {
    receivedOn: string;
    deliveredOn: string | null;
    enteredOn: string;
    stockMoved: boolean;
  } | null;
};
const headOf = (id: string): Head =>
  valueOf<Head>(world.call("workorder.head", { id }));

describe("a job entered after its day", () => {
  it(
    "is opened to be written, and handed over on the day that was said",
    () => {
      const { id } = enter({ complaint: "Fren sesi" });
      expect(orderOf(id)).toMatchObject({
        status: "in_progress",
        opened_on: RECEIVED,
        completed_on: null,
      });
      expect(headOf(id).past).toEqual({
        receivedOn: RECEIVED,
        deliveredOn: DELIVERED,
        enteredOn: "2026-11-12",
        stockMoved: false,
      });

      const line = addPart(id);
      expect(movements(id)).toEqual([]);
      deliver(world, id);
      expect(orderOf(id)).toMatchObject({
        status: "closed",
        completed_on: DELIVERED,
      });
      // The part leaves the shelf on the day of the job.
      expect(movements(id)).toEqual([{ date: DELIVERED, direction: -1 }]);

      // Locked as any job handed over, and corrected on its own day once it is opened again.
      const quantity = () =>
        world.call("workorder.line.update", {
          id: line,
          version: all<{ version: number }>(
            "SELECT version FROM workorder_line WHERE id = ?",
            line
          )[0]?.version,
          quantity: 20_000,
        });
      expect(refusalOf(quantity()).code).toBe("WRONG_STATUS");
      valueOf(
        world.call("workorder.transition", {
          id,
          version: orderOf(id).version,
          transition: "reopen",
        })
      );
      valueOf(quantity());
      deliver(world, id);
      expect(orderOf(id)).toMatchObject({
        status: "closed",
        completed_on: DELIVERED,
      });
      expect(movements(id).every(({ date }) => date === DELIVERED)).toBe(true);

      const { history, deliveredAt } = valueOf<{
        history: { transition: string | null }[];
        deliveredAt: string;
      }>(world.call("workorder.timeline", { id }));
      expect(history.map((row) => row.transition)).toEqual([
        "start",
        "deliver",
        "reopen",
        "deliver",
      ]);
      expect(deliveredAt.slice(0, 10)).toBe(DELIVERED);
    },
    SLOW
  );

  it(
    "of an earlier version, opened and delivered again by each change, tells each step once",
    () => {
      const { id } = enter();
      deliver(world, id);
      valueOf(
        world.call("workorder.transition", {
          id,
          version: orderOf(id).version,
          transition: "reopen",
        })
      );
      deliver(world, id);
      // That version wrote its own words on each of them.
      const db = writer(world);
      db.prepare(
        "UPDATE workflow_transition SET reason = 'Geçmiş tarihli iş girildi.' WHERE subject_id = ?"
      ).run(id);
      db.close();
      const { history } = valueOf<{
        history: { transition: string | null }[];
      }>(world.call("workorder.timeline", { id }));
      expect(history.map((row) => row.transition)).toEqual([
        "start",
        "deliver",
      ]);
    },
    SLOW
  );

  it(
    "is told on its own day whichever day it is handed over, and corrected on today's",
    () => {
      const net = (day: string): number =>
        reportRows(world, "R01", { period: { from: day, to: day } }).reduce(
          (sum, row) => sum + Number(row.completed),
          0
        );
      const { id } = enter();
      addPart(id);
      // Written one day, handed over the next: nobody was told of it yet.
      clock = "2026-11-13T09:00:00.000Z";
      deliver(world, id);
      expect(net(DELIVERED)).toBe(1);
      expect(net("2026-11-13")).toBe(0);
      clock = "2026-11-14T09:00:00.000Z";
      valueOf(
        world.call("workorder.transition", {
          id,
          version: orderOf(id).version,
          transition: "reopen",
        })
      );
      // Its day keeps what was told of it.
      expect(net(DELIVERED)).toBe(1);
      expect(net("2026-11-14")).toBe(-1);
      deliver(world, id);
      expect(net("2026-11-14")).toBe(0);
      expect(orderOf(id).completed_on).toBe(DELIVERED);
    },
    SLOW
  );

  it(
    "is no open job once handed over, and asks for nothing",
    () => {
      const { id } = enter();
      addPart(id);
      deliver(world, id);
      const start = valueOf<{ objects: { openWorkOrders: unknown[] }[] }>(
        world.call("intake.start", { code: "34 ABC 123" })
      );
      expect(start.objects[0]?.openWorkOrders).toEqual([]);
      expect(all("SELECT id FROM reminder_task")).toEqual([]);
    },
    SLOW
  );

  it(
    "leaves the shelf today when it was counted since, and says so",
    () => {
      const [variant] = all<{ id: string }>(
        "SELECT id FROM product_variant WHERE product_id = ?",
        part
      ) as [{ id: string }];
      const [warehouse] = all<{ id: string }>(
        "SELECT id FROM stock_warehouse WHERE virtual_kind IS NULL"
      ) as [{ id: string }];
      const db = writer(world);
      createStockService(createDataContext(db)).post(
        { type: "stock.count", id: "count-1" } as never,
        [
          {
            variantId: variant.id,
            warehouseId: warehouse.id,
            direction: 1,
            quantity: 50_000,
            kind: "count_surplus",
            date: "2026-06-30",
          },
        ] as never
      );
      db.close();
      const { id } = enter();
      addPart(id);
      deliver(world, id);
      expect(movements(id)).toEqual([{ date: "2026-11-12", direction: -1 }]);
      expect(headOf(id).past?.stockMoved).toBe(true);
    },
    SLOW
  );

  it(
    "takes money today, with the day of the job in its note",
    () => {
      const { id } = enter();
      addPart(id);
      deliver(world, id);
      valueOf(
        world.call("billing.payment.collect", {
          workOrder: id,
          amount: 10_000,
          method: "cash",
        })
      );
      const [movement] = all<{ date: string; description: string }>(
        "SELECT date, description FROM treasury_movement"
      );
      expect(movement?.date).toBe("2026-11-12");
      expect(movement?.description).toContain("İşin tarihi 05.03.2026");
    },
    SLOW
  );

  it(
    "names the day it was received while it is still open",
    () => {
      const { id } = enter({ deliveredOn: undefined });
      valueOf(
        world.call("billing.payment.collect", {
          workOrder: id,
          amount: 10_000,
          method: "cash",
        })
      );
      const [movement] = all<{ description: string }>(
        "SELECT description FROM treasury_movement"
      );
      expect(movement?.description).toContain("İşin tarihi 03.03.2026");
    },
    SLOW
  );

  it(
    "asks about a kilometre reading that clashes with another day's, and opens nothing until told",
    () => {
      const asked = (more: object) =>
        questionOf(
          world.call("intake.finish", {
            object: car,
            type,
            receivedOn: RECEIVED,
            deliveredOn: DELIVERED,
            ...more,
          })
        );
      const jobs = (): number =>
        all("SELECT id FROM workorder_work_order").length;
      valueOf(world.call("asset.meter.post", { object: car, value: 40_000 }));
      expect(asked({ meter: 45_000 })).toMatchObject({
        accept: "meter",
        message: expect.stringMatching(
          /12\.11\.2026.*40\.000.*45\.000.*Doğru mu\?/
        ) as string,
      });
      expect(jobs()).toBe(0);
      enter({ meter: 30_000 });
      // An older job's kilometres above this one's clash too.
      const later = {
        receivedOn: "2026-04-01",
        deliveredOn: "2026-04-01",
        meter: 20_000,
      };
      expect(asked(later).message).toMatch(/30\.000.*20\.000/);
      expect(jobs()).toBe(1);
      enter({ ...later, accept: ["meter"] });
      expect(jobs()).toBe(2);
    },
    SLOW
  );

  it(
    "refuses a day ahead and a delivery outside its days",
    () => {
      const refused = (days: object) =>
        refusalOf(world.call("intake.finish", { object: car, type, ...days }))
          .fields;
      expect(refused({ receivedOn: "2026-11-13" })).toEqual(["receivedOn"]);
      expect(
        refused({ receivedOn: RECEIVED, deliveredOn: "2026-03-02" })
      ).toEqual(["deliveredOn"]);
      expect(
        refused({ receivedOn: RECEIVED, deliveredOn: "2026-11-13" })
      ).toEqual(["deliveredOn"]);
      expect(refused({ deliveredOn: "2026-11-12" })).toEqual(["deliveredOn"]);
      expect(all("SELECT id FROM workorder_work_order")).toEqual([]);
    },
    SLOW
  );

  it(
    "received earlier but still inside goes on as any job",
    () => {
      const { id } = enter({ deliveredOn: undefined });
      expect(orderOf(id)).toMatchObject({
        status: "in_progress",
        opened_on: RECEIVED,
        completed_on: null,
      });
      addPart(id);
      expect(movements(id)).toEqual([]);
    },
    SLOW
  );

  it(
    "pays its prim in the open period when its own was approved without it",
    () => {
      const technician = save(world, "staff.employee", { name: "Usta" }).id;
      save(world, "commission.rule", {
        name: "Yüzde",
        method: "percent",
        rate: 1000,
      });
      const compute = (startsOn: string, endsOn: string) =>
        valueOf<{
          period: { id: string; version: number; totalAmount: number };
        }>(world.call("commission.period.compute", { startsOn, endsOn }))
          .period;
      const labour = (workOrder: string): void => {
        setLabour(world, workOrder, {
          unitPrice: 10_000_000,
          employee: technician,
        });
        deliver(world, workOrder);
      };
      labour(enter().id);
      const march = compute("2026-03-01", "2026-03-31");
      // Its month still open: the prim is that month's, 10% of 1.000,00 without its 20% VAT.
      expect(march.totalAmount).toBe(8_333);
      valueOf(
        world.call("commission.period.approve", {
          id: march.id,
          version: march.version,
        })
      );
      labour(enter().id);
      expect(compute("2026-11-01", "2026-11-30").totalAmount).toBe(8_333);
    },
    SLOW
  );

  it(
    "counts the next maintenance from the day of the job, never from an older one",
    () => {
      world.close();
      world = createTestWorld({
        now: () => Date.parse(NOW),
        sector: {
          settings: {
            "asset.planDefaults": [
              {
                name: "Periyodik bakım",
                interval_unit: "month",
                interval_every: 12,
                meter_every: 10_000,
              },
            ],
            "maintenance.workTypes": ["BAKIM"],
          },
        },
      });
      owner = save(world, "party.account", {
        name: "Merve Koç",
        kind: "individual",
      }).id;
      car = save(world, "vehicle.profile", { plate: "34 ABC 123", owner })
        .object as string;
      type = save(world, "workorder.type", {
        code: "BAKIM",
        name: "Bakım",
      }).id;
      valueOf(world.call("maintenance.plans.ensure", {}));
      const lastDone = (): string | null =>
        valueOf<{ lastDoneOn: string | null }>(
          world.call("maintenance.interval.get", { object: car })
        ).lastDoneOn;
      deliver(world, enter().id);
      expect(lastDone()).toBe(DELIVERED);
      deliver(
        world,
        enter({ receivedOn: "2025-02-01", deliveredOn: "2025-02-02" }).id
      );
      expect(lastDone()).toBe(DELIVERED);
    },
    SLOW
  );

  it(
    "saves a call of a past day with its work order, billed and stocked as any past job",
    () => {
      const saved = valueOf<{ id: string; workOrder: string }>(
        world.call("request.create", {
          phone: "0532 123 45 67",
          name: "Merve Koç",
          description: "Su damlatıyor",
          receivedOn: RECEIVED,
          deliveredOn: DELIVERED,
          type,
        })
      );
      const call = valueOf<{
        status: string;
        receivedAt: string;
        enteredOn: string | null;
        workOrder: { id: string } | null;
      }>(world.call("request.get", { id: saved.id }));
      expect(call.status).toBe("converted");
      expect(call.receivedAt.slice(0, 10)).toBe(RECEIVED);
      expect(call.enteredOn).toBe("2026-11-12");
      expect(call.workOrder?.id).toBe(saved.workOrder);
      addPart(saved.workOrder);
      deliver(world, saved.workOrder);
      expect(orderOf(saved.workOrder)).toMatchObject({
        status: "closed",
        opened_on: RECEIVED,
        completed_on: DELIVERED,
      });
      expect(movements(saved.workOrder)).toEqual([
        { date: DELIVERED, direction: -1 },
      ]);
      expect(all("SELECT id FROM reminder_task")).toEqual([]);
    },
    SLOW
  );

  it(
    "keeps a call of a past day open, and says of one of today nothing",
    () => {
      const call = (more: object) =>
        valueOf<{ id: string; workOrder: string | null }>(
          world.call("request.create", {
            name: "Merve Koç",
            description: "Su damlatıyor",
            // The second call is of the same person.
            accept: ["same_customer"],
            ...more,
          })
        );
      const enteredOn = (id: string): string | null =>
        valueOf<{ enteredOn: string | null }>(world.call("request.get", { id }))
          .enteredOn;
      const past = call({ receivedOn: RECEIVED });
      expect(past.workOrder).toBeNull();
      expect(enteredOn(past.id)).toBe("2026-11-12");
      expect(enteredOn(call({}).id)).toBeNull();
    },
    SLOW
  );

  it(
    "refuses a finished call without its work type and a day ahead of today",
    () => {
      const refused = (more: object) =>
        refusalOf(
          world.call("request.create", {
            name: "Merve Koç",
            description: "Su damlatıyor",
            ...more,
          })
        );
      expect(
        refused({ receivedOn: RECEIVED, deliveredOn: DELIVERED })
      ).toMatchObject({ reason: "workTypeRequired", fields: ["type"] });
      expect(refused({ receivedOn: "2026-11-13" }).fields).toEqual([
        "receivedOn",
      ]);
      expect(all("SELECT id FROM service_request")).toEqual([]);
    },
    SLOW
  );

  it(
    "says the day a kept set of a past day was written",
    () => {
      const keep = (more: object): string =>
        valueOf<{ id: string }>(
          world.call("safekeeping.item.receive", {
            account: owner,
            object: car,
            type: "tire_set",
            pieces: 4,
            description: "Kışlık",
            tire: { size: "205/55 r16" },
            ...more,
          })
        ).id;
      const enteredOn = (id: string): string | null =>
        valueOf<{ enteredOn: string | null }>(
          world.call("safekeeping.view.get", { id })
        ).enteredOn;
      expect(enteredOn(keep({ receivedOn: RECEIVED }))).toBe("2026-11-12");
      expect(enteredOn(keep({ accept: ["same_asset"] }))).toBeNull();
    },
    SLOW
  );
});
