import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, expect, it } from "vitest";

import { orderSetup } from "../support/parts";
import { deliver, save, setLabour, SLOW, valueOf } from "../support/world";

let world: TestWorld;
let today: string;
beforeEach(() => {
  today = "2023-11-12";
  world = createTestWorld({ now: () => Date.parse(`${today}T09:00:00.000Z`) });
});
afterEach(() => {
  world.close();
});

type Money = {
  readonly amount: number;
  readonly account: string;
  readonly balance: number;
  readonly customerId: string | null;
};
const list = <T = Record<string, unknown>>(
  channel: string,
  input: object = {}
): T[] => valueOf<{ rows: T[] }>(world.call(channel, input)).rows;

it(
  "lists the papers and the money of every year, and sums what is asked for",
  () => {
    const { type, account } = orderSetup(world);
    const job = (price: number, invoice: boolean): void => {
      const { id } = save(world, "workorder.work-order", {
        type: type.id,
        account: account.id,
      });
      setLabour(world, id, { unitPrice: price * 10_000, workDone: "Onarım" });
      deliver(world, id, { invoice });
    };
    const collect = (amount: number, method: string): void => {
      valueOf(
        world.call("billing.payment.collect", {
          account: account.id,
          amount,
          method,
        })
      );
    };
    job(1_000, true);
    collect(40_000, "cash");
    today = "2026-11-12";
    job(500, true);
    job(200, false);
    collect(10_000, "wire_transfer");
    collect(5_000, "cash");

    const now = { from: today, to: today };
    const { rows } = world.call("billing.invoice:list", {}) as {
      rows: { date: string }[];
    };
    expect(rows.map(({ date }) => date)).toEqual([today, "2023-11-12"]);
    expect(
      world.call("billing.invoice:list", { filters: { date: now } })
    ).toMatchObject({ rows: [{ date: today }] });
    // The oldest debt is closed first: 550,00 TL of 1.000,00 TL.
    expect(valueOf(world.call("billing.invoiceTotals", {}))).toEqual({
      count: 2,
      amount: 150_000,
      cancelled: 0,
      open: 95_000,
    });
    expect(valueOf(world.call("billing.invoiceTotals", now))).toEqual({
      count: 1,
      amount: 50_000,
      cancelled: 0,
      open: 50_000,
    });
    expect(list("billing.unpaid")).toHaveLength(3);
    expect(list("billing.unpaid", now)).toHaveLength(2);
    expect(valueOf(world.call("billing.unpaidTotals", {}))).toEqual({
      count: 3,
      amount: 170_000,
      open: 115_000,
    });
    expect(valueOf(world.call("billing.unpaidTotals", now))).toEqual({
      count: 2,
      amount: 70_000,
      open: 70_000,
    });

    // A tab's one search box finds what it says: a job's number, a customer's name.
    const { code } = list<{ code?: string }>("billing.unpaid").find(
      (row) => row.code !== undefined
    ) as { code: string };
    expect(list("billing.unpaid", { search: code })).toHaveLength(1);
    for (const channel of ["billing.unpaid", "workorder.view.collections"])
      expect(list(channel, { search: "yok böyle biri" })).toEqual([]);
    expect(
      list("workorder.view.collections", { search: account.name })
    ).toHaveLength(3);
    expect(list("billing.movements", { search: account.name })).toHaveLength(3);

    // Each row says what its own till or bank held after it, whatever is left out of the list.
    const money = list<Money>("billing.movements");
    expect(money.map((row) => [row.amount, row.balance])).toEqual([
      [5_000, 45_000],
      [10_000, 10_000],
      [40_000, 40_000],
    ]);
    expect(money[0]?.customerId).toBe(account.id);
    expect(
      list<Money>("billing.movements", now).map((row) => row.balance)
    ).toEqual([45_000, 10_000]);
    expect(valueOf(world.call("billing.movementTotals", now))).toEqual({
      count: 2,
      in: 15_000,
      out: 0,
    });
    valueOf(
      world.call("billing.cash.record", {
        direction: "out",
        amount: 15_000,
        description: "Kira",
        date: today,
        method: "cash",
      })
    );
    expect(list<Money>("billing.movements")[0]).toMatchObject({
      amount: -15_000,
      balance: 30_000,
      customerId: null,
    });
    expect(
      valueOf(world.call("billing.movementTotals", { search: "kira" }))
    ).toEqual({ count: 1, in: 0, out: 15_000 });
    // The month's figure on Raporlar leaves out a payment that was taken back.
    const { id } = list<{ id: string }>(
      "workorder.view.collections",
      now
    )[0] as {
      id: string;
    };
    valueOf(world.call("billing.payment.cancel", { payment: id }));
    const { count, ...real } = valueOf<Record<string, number>>(
      world.call("billing.movementTotals", { ...now, isReal: true })
    );
    expect(count).toBe(2);
    expect(real.out).toBe(15_000);
    expect([5_000, 10_000]).toContain(real.in);
    // One taken back stays in the list: it is counted apart, its amount in no sum.
    const [newest] = rows as unknown as { id: string }[];
    valueOf(world.call("billing.invoice.cancel", { invoice: newest?.id }));
    expect(valueOf(world.call("billing.invoiceTotals", now))).toEqual({
      count: 0,
      amount: 0,
      cancelled: 1,
      open: 0,
    });
  },
  SLOW
);
