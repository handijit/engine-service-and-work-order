import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { questionOf, refusalOf, save, SLOW, valueOf } from "../support/world";

let world: TestWorld;
beforeEach(() => {
  world = createTestWorld({
    now: () => Date.parse("2026-11-12T09:00:00.000Z"),
  });
});
afterEach(() => {
  world.close();
});

const record = (more: object = {}): unknown =>
  world.call("billing.cash.record", {
    direction: "in",
    amount: 100_000,
    description: "Hurda satışı",
    date: "2026-11-12",
    method: "cash",
    ...more,
  });
const held = (): object => valueOf(world.call("billing.cash.balances", {}));
const movements = (): Record<string, unknown>[] =>
  valueOf<{ rows: Record<string, unknown>[] }>(
    world.call("billing.movements", {})
  ).rows;

describe("Para girişi and Para çıkışı", () => {
  it(
    "come into the till and the bank, and go out of them",
    () => {
      valueOf(record());
      valueOf(record({ method: "wire_transfer", amount: 40_000 }));
      valueOf(
        record({ direction: "out", amount: 30_000, description: "Kira" })
      );
      expect(held()).toEqual({ cash: 70_000, bank: 40_000, pos: 0 });
      expect(movements()).toHaveLength(3);
    },
    SLOW
  );

  it(
    "ask before more goes out than there is, and go out at a yes",
    () => {
      const out = { direction: "out", amount: 5_000, description: "Elektrik" };
      const { accept } = questionOf(record(out));
      expect(held()).toEqual({ cash: 0, bank: 0, pos: 0 });
      valueOf(record({ ...out, accept: [accept] }));
      expect(held()).toEqual({ cash: -5_000, bank: 0, pos: 0 });
    },
    SLOW
  );

  it(
    "are taken back alone: a customer's payment is cancelled where it was taken",
    () => {
      const { id } = valueOf<{ id: string }>(record());
      valueOf(world.call("billing.cash.takeBack", { movement: id }));
      expect(held()).toEqual({ cash: 0, bank: 0, pos: 0 });
      const account = save(world, "party.account", {
        name: "Ali Can",
        kind: "individual",
        opening_balance: 10_000,
      }).id;
      valueOf(
        world.call("billing.payment.collect", {
          account,
          amount: 10_000,
          method: "cash",
        })
      );
      const [paid] = world.read<{ id: string }>(
        "SELECT id FROM treasury_movement WHERE kind = 'collection'"
      );
      expect(
        refusalOf(world.call("billing.cash.takeBack", { movement: paid?.id }))
      ).toMatchObject({ reason: "notTillEntry" });
      expect(refusalOf(record({ description: " " })).fields).toEqual([
        "description",
      ]);
    },
    SLOW
  );
});
