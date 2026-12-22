import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { partLine, step } from "../support/parts";
import { refusalOf, rowOf, save, SLOW, valueOf } from "../support/world";

type World = ReturnType<typeof createTestWorld>;

const whole = (world: World): boolean =>
  world.read("PRAGMA foreign_key_check").length === 0;
/** Cash of the company's own customer taken today. */
const takesCash = (world: World): void => {
  const customer = save(world, "party.account", {
    name: "Kendi Müşterim",
    kind: "individual",
    opening_balance: 50_000,
  });
  valueOf(
    world.call("billing.payment.collect", {
      account: customer.id,
      amount: 50_000,
      method: "cash",
    })
  );
};
const cash = (world: World): unknown =>
  world.read(
    "SELECT SUM(m.amount) AS sum FROM treasury_movement m WHERE m.deleted_at IS NULL"
  );

describe("the sample beside the company's own money", () => {
  it(
    "loads after money was taken, and goes without it",
    () => {
      const world = createTestWorld();
      try {
        takesCash(world);
        const before = cash(world);
        valueOf(world.call("sample.load"));
        valueOf(world.call("sample.clear"));
        expect(whole(world)).toBe(true);
        expect(cash(world)).toEqual(before);
      } finally {
        world.close();
      }
    },
    SLOW
  );
  it(
    "goes while money taken beside it stays",
    () => {
      const world = createTestWorld();
      try {
        valueOf(world.call("sample.load"));
        takesCash(world);
        valueOf(world.call("sample.clear"));
        expect(whole(world)).toBe(true);
        expect(cash(world)).toEqual([{ sum: 50_000 }]);
        // And again, as if the first had never been.
        valueOf(world.call("sample.load"));
        valueOf(world.call("sample.clear"));
        expect(cash(world)).toEqual([{ sum: 50_000 }]);
      } finally {
        world.close();
      }
    },
    SLOW
  );
  it(
    "leaves what the company's own job stands on, whole, and takes the rest",
    () => {
      let day = "2026-11-12T09:00:00.000Z";
      const world = createTestWorld({ now: () => Date.parse(day) });
      const count = (table: string): number =>
        (world.read(`SELECT COUNT(*) AS n FROM ${table}`) as { n: number }[])[0]
          ?.n ?? 0;
      try {
        valueOf(world.call("sample.load"));
        const first = <T>(channel: string, filters = {}): T =>
          world.call<{ rows: T[] }>(channel, { limit: 1, filters })
            .rows[0] as T;
        const [object, owner] = Object.values(
          world.read(
            "SELECT o.id AS object, w.party_id AS owner FROM asset_object o JOIN asset_ownership w ON w.object_id = o.id LIMIT 1"
          )[0] as { object: string; owner: string }
        ) as [string, string];
        const type = first<{ id: string }>("workorder.type:list");
        const part = first<{ id: string; name: string }>(
          "catalog.product:list",
          { kind: ["stock"] }
        );
        const order = save(world, "workorder.work-order", {
          account: owner,
          object,
          type: type.id,
          complaint: "Deneme",
        });
        partLine(world, order.id, part.id, 10_000);
        step(world, order.id, "start");
        step(world, order.id, "complete");
        valueOf(
          world.call("billing.payment.collect", {
            account: owner,
            amount: 30_000,
            method: "cash",
          })
        );
        // Two days on: what the program itself writes about the sample's vehicles and customers.
        day = "2026-11-14T09:00:00.000Z";
        valueOf(world.call("recall.scan", {}));
        const vehicles = count("asset_object");

        valueOf(world.call("sample.clear"));
        expect(whole(world)).toBe(true);
        expect(valueOf(world.call("sample.status"))).toEqual({ rows: 0 });
        expect(count("asset_object")).toBeLessThan(vehicles / 2);
        expect(cash(world)).toEqual([{ sum: 30_000 }]);
        expect(
          valueOf(world.call("workorder.head", { id: order.id }))
        ).toMatchObject({ customer: { id: owner }, object: { id: object } });
        expect(
          valueOf<{ lines: { description: string }[] }>(
            world.call("workorder.line.list", { workOrder: order.id })
          ).lines
        ).toMatchObject([{ description: part.name }]);
        expect(rowOf(world.call("catalog.product:get", part.id)).name).toBe(
          part.name
        );
        // The money taken against the job's debt is all that is on the account.
        const total = valueOf<{ total: { gross: number } }>(
          world.call("workorder.line.list", { workOrder: order.id })
        ).total.gross;
        expect(
          valueOf(world.call("billing.account.state", { account: owner }))
        ).toMatchObject({ balance: total - 30_000 });
        // The kept vehicle and part have their plate and code: the set does not load over them.
        expect(refusalOf(world.call("sample.load")).code).toBe("BLOCKED");
        expect(valueOf(world.call("sample.status"))).toEqual({ rows: 0 });
        expect(whole(world)).toBe(true);
      } finally {
        world.close();
      }
    },
    SLOW
  );
  it(
    "takes a sample job the company moved on, with what the program wrote about it",
    () => {
      const world = createTestWorld();
      const traces = (): unknown =>
        world.read("SELECT COUNT(*) AS n FROM workflow_transition");
      try {
        const before = traces();
        valueOf(world.call("sample.load"));
        const [{ id }] = world.read(
          "SELECT w.id FROM workorder_work_order w JOIN data_sample s ON s.row_id = w.id WHERE w.status = 'open' ORDER BY w.id LIMIT 1"
        ) as [{ id: string }];
        step(world, id, "start");
        valueOf(world.call("sample.clear"));
        expect(whole(world)).toBe(true);
        expect(
          world.read(`SELECT id FROM workorder_work_order WHERE id = '${id}'`)
        ).toEqual([]);
        expect(traces()).toEqual(before);
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
