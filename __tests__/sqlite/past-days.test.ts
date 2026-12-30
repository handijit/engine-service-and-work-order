import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { orderSetup, step } from "../support/parts";
import { save, setLabour, SLOW, valueOf } from "../support/world";

type Statement = {
  opening: number;
  closing: number;
  rows: { date: string; debit: number; credit: number; balance: number }[];
};

/** A daily report tells no day still to come: what it told on the day of the test. */
const TOLD = { from: "2026-11-01", to: "2026-11-25" };
const NOVEMBER = { from: "2026-11-01", to: "2026-11-30" };
const DECEMBER = { from: "2026-12-01", to: "2026-12-31" };

let now: number;
let world: TestWorld;
let account: string;
let type: string;
const on = (day: string, time = "09:00"): void => {
  now = Date.parse(`${day}T${time}:00.000Z`);
};
beforeEach(() => {
  on("2026-11-25");
  world = createTestWorld({ now: () => now });
  const setup = orderSetup(world);
  account = setup.account.id;
  type = setup.type.id;
});
afterEach(() => {
  world.close();
});

const job = (unitPrice?: number): string => {
  const { id } = save(world, "workorder.work-order", { type, account });
  if (unitPrice !== undefined) labour(id, unitPrice);
  return id;
};
/** The job's one labour amount in lira. */
const labour = (id: string, lira: number): void => {
  setLabour(world, id, { unitPrice: lira * 10_000, workDone: "Onarım" });
};
const statement = (range: object = {}): Statement =>
  valueOf<Statement>(world.call("billing.statement", { account, ...range }));
/** Day, debt and payment of each row. */
const lines = (range?: object): [string, number, number][] =>
  statement(range).rows.map(({ date, debit, credit }) => [date, debit, credit]);
const owed = (range?: object): number => statement(range).closing;
/** A report's rows of a period, ungrouped. */
const reportPageRows = (
  code: string,
  period: typeof NOVEMBER
): Record<string, unknown>[] =>
  valueOf<{ rows: { values: Record<string, unknown> }[] }>(
    world.call("dashboard.report.page", {
      id: `service.${code.toLowerCase()}`,
      request: { filters: { period }, grouping: null },
    })
  ).rows.map(({ values }) => values);
/** A job's debt in kuruş: its price is with the VAT. */
const gross = (lira: number): number => lira * 100;

// A month the customer or the accountant was told of stays as it was told.
describe("the days before a change", () => {
  it(
    "keep what was owed: a changed amount is written on its own day, the debt keeps its age",
    () => {
      const id = job(10_000);
      const november = statement(NOVEMBER);
      expect(november.closing).toBe(gross(10_000));

      on("2026-12-03");
      labour(id, 14_000);
      expect(statement(NOVEMBER)).toEqual(november);
      expect(lines()).toEqual([
        ["2026-11-25", gross(10_000), 0],
        ["2026-12-03", gross(4_000), 0],
      ]);
      // Changed again that day: one row still.
      labour(id, 13_000);
      expect(lines(DECEMBER)).toEqual([["2026-12-03", gross(3_000), 0]]);
      // Lowered on a later day: the difference goes back that day.
      on("2026-12-05");
      labour(id, 9_000);
      expect(lines()).toEqual([
        ["2026-11-25", gross(10_000), 0],
        ["2026-12-03", gross(3_000), 0],
        ["2026-12-05", 0, gross(4_000)],
      ]);
      expect(statement(NOVEMBER)).toEqual(november);
      expect(owed()).toBe(gross(9_000));
      // The debt is as old as the job.
      expect(
        valueOf<{ oldestOpenDate: string; balance: number }>(
          world.call("billing.account.state", { account })
        )
      ).toMatchObject({
        balance: gross(9_000),
        oldestOpenDate: "2026-11-25",
      });
      expect(
        valueOf<{ rows: { oldestOpenDate: string }[] }>(
          world.call("billing.debtors", {})
        ).rows[0]?.oldestOpenDate
      ).toBe("2026-11-25");
    },
    SLOW
  );

  it(
    "keep the debt of a job that is cancelled later",
    () => {
      const id = job(10_000);
      const november = statement(NOVEMBER);
      on("2026-12-03");
      step(world, id, "cancel", "Vazgeçti");
      expect(statement(NOVEMBER)).toEqual(november);
      expect(lines(DECEMBER)).toEqual([["2026-12-03", 0, gross(10_000)]]);
      expect(owed()).toBe(0);
    },
    SLOW
  );

  it(
    "keep a debt taken to nothing and owed again: the days between owe nothing",
    () => {
      const id = job(10_000);
      const november = statement(NOVEMBER);
      on("2026-12-03");
      labour(id, 0);
      on("2026-12-05");
      labour(id, 6_000);
      expect(statement(NOVEMBER)).toEqual(november);
      expect(owed({ to: "2026-12-04" })).toBe(0);
      expect(owed()).toBe(gross(6_000));
    },
    SLOW
  );

  it(
    "count the changes of the day a debt was written as one, whatever day the job is of",
    () => {
      const id = job(10_000);
      on("2026-11-25", "15:00");
      labour(id, 12_000);
      expect(lines()).toEqual([["2026-11-25", gross(12_000), 0]]);
      // A job of November whose amounts are first typed in December, in two steps.
      const late = job();
      on("2026-12-03");
      labour(late, 1_000);
      labour(late, 2_000);
      expect(lines()).toEqual([
        ["2026-11-25", gross(12_000), 0],
        ["2026-11-25", gross(2_000), 0],
      ]);
    },
    SLOW
  );

  it(
    "keep their collection: a payment cancelled later goes out on the day it is cancelled",
    () => {
      job(10_000);
      const collect = (amount: number): string =>
        valueOf<{ id: string }>(
          world.call("billing.payment.collect", {
            account,
            amount,
            method: "cash",
          })
        ).id;
      const payment = collect(300_000);
      collect(200_000);
      const days = reportPageRows;
      const collected = (day: string): unknown =>
        days("R01", { from: day, to: day })[0]?.collected;
      const november = statement(NOVEMBER);
      const summary = days("R01", TOLD);
      const till = days("R31", NOVEMBER);
      expect(collected("2026-11-25")).toBe(500_000);
      expect(till).toHaveLength(2);

      on("2026-12-03");
      const same = collect(50_000);
      valueOf(world.call("billing.payment.cancel", { payment }));
      expect(days("R01", TOLD)).toEqual(summary);
      expect(days("R31", NOVEMBER)).toEqual(till);
      expect(collected("2026-12-03")).toBe(50_000 - 300_000);
      // Cancelled on the day it was taken: on neither side.
      valueOf(world.call("billing.payment.cancel", { payment: same }));
      expect(collected("2026-12-03")).toBe(-300_000);
      expect(statement(NOVEMBER)).toEqual(november);
      expect(statement(DECEMBER).rows).toEqual([
        expect.objectContaining({
          date: "2026-12-03",
          document: "collection",
          documentId: payment,
          label: expect.stringMatching(/^Tahsilat iptali \S+$/) as string,
          debit: 300_000,
          credit: 0,
        }),
      ]);
      expect(owed()).toBe(gross(10_000) - 200_000);
      expect(days("R31", DECEMBER)).toEqual([
        expect.objectContaining({
          day: "2026-12-03",
          kind_label: "Tahsilat iptali",
          amount: -300_000,
        }),
      ]);
    },
    SLOW
  );

  it(
    "keep the collection of a closed till day too",
    () => {
      job(10_000);
      const session = valueOf<{ id: string }>(
        world.call("billing.cashSession.open", {})
      ).id;
      const payment = valueOf<{ id: string }>(
        world.call("billing.payment.collect", {
          account,
          amount: 300_000,
          method: "cash",
        })
      ).id;
      valueOf(
        world.call("billing.cashSession.close", { session, counted: 300_000 })
      );
      const rows = reportPageRows;
      const summary = rows("R01", TOLD);
      const till = rows("R31", NOVEMBER);
      const november = statement(NOVEMBER);
      on("2026-12-03");
      valueOf(world.call("billing.payment.cancel", { payment }));
      expect(rows("R01", TOLD)).toEqual(summary);
      expect(rows("R31", NOVEMBER)).toEqual(till);
      expect(statement(NOVEMBER)).toEqual(november);
      expect(lines(DECEMBER)).toEqual([["2026-12-03", 300_000, 0]]);
      expect(rows("R31", DECEMBER)).toEqual([
        expect.objectContaining({
          day: "2026-12-03",
          kind_label: "Tahsilat iptali",
          amount: -300_000,
        }),
      ]);
      expect(
        rows("R01", { from: "2026-12-03", to: "2026-12-03" })[0]?.collected
      ).toBe(-300_000);
    },
    SLOW
  );
});
