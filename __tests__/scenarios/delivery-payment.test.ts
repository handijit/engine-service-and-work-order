import { createDataContext } from "@handijitcom/data/sqlite";
import { createPartyStore } from "@handijitcom/domain-party/sqlite";
import type { PartyStore } from "@handijitcom/domain-party/sqlite";
import { createTreasuryService } from "@handijitcom/domain-treasury/sqlite";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { orderSetup, step } from "../support/parts";
import {
  deliver,
  refusalOf,
  rowOf,
  save,
  setLabour,
  SLOW,
  valueOf,
  writer,
} from "../support/world";
import type { Row } from "../support/world";

let now = 0;
let world: TestWorld;
let type: Row;
let account: Row;
beforeEach(() => {
  now = Date.parse("2026-12-24T09:00:00.000Z");
  world = createTestWorld({ now: () => now });
  ({ type, account } = orderSetup(world));
});
afterEach(() => {
  world.close();
});

/** A job of this labour (kuruş), older than the next one. */
const jobOf = (gross: number, deposit = 0): string => {
  const { id } = save(world, "workorder.work-order", {
    type: type.id,
    account: account.id,
  });
  if (deposit > 0)
    valueOf(
      world.call("billing.deposit.take", {
        workOrder: id,
        amount: deposit,
        method: "cash",
      })
    );
  now += 60_000;
  setLabour(world, id, { unitPrice: gross * 100 });
  now += 60_000;
  return id;
};
/** What the job itself still asks, as its page and its Teslim et window say. */
const dueOf = (job: string): number => {
  type Told = { money: { remaining: number } };
  const { money } = valueOf<Told>(
    world.call("workorder.line.list", { workOrder: job })
  );
  const asked = valueOf<Told>(
    world.call("workorder.delivery", { workOrder: job })
  );
  expect(asked.money.remaining).toBe(money.remaining);
  return money.remaining;
};
const balance = (): number =>
  rowOf(world.call("party.account:get", account.id)).balance as number;
const pay = (amount: number) => ({ payment: { amount, method: "cash" } });
const openOf = (invoice: string | undefined): unknown =>
  rowOf(world.call("billing.invoice:get", invoice as string)).open_amount;

// What is paid at Teslim et is the job's own: it closes that job first, what is over closes the
// oldest debt. Tahsil et closes the oldest debt first, as ever.
describe("the payment at Teslim et", () => {
  it(
    "closes its own job: the older open one keeps its 1.800",
    () => {
      const older = jobOf(180_000);
      const job = jobOf(774_000);
      const { invoices } = deliver(world, job, {
        ...pay(774_000),
        invoice: true,
      });
      expect(openOf(invoices[0])).toBe(0);
      expect(dueOf(job)).toBe(0);
      expect(dueOf(older)).toBe(180_000);
      expect(balance()).toBe(180_000);
      // Opened again and raised, the job asks only for what was added.
      step(world, job, "reopen", "Bir iş daha çıktı");
      setLabour(world, job, { unitPrice: 80_000_000 });
      expect(dueOf(job)).toBe(26_000);
      expect(dueOf(older)).toBe(180_000);
      // Its invoice stays as it was issued, and Teslim et says so.
      expect(deliver(world, job, { dueOn: "2027-01-10" }).warnings).toEqual([
        "Bu işin kesilmiş faturası 7.740,00 TL, iş şimdi 8.000,00 TL. Kesilmiş fatura değişmez.",
      ]);
      // The older one is asked for its own at its own delivery.
      deliver(world, older, pay(180_000));
      expect(dueOf(older)).toBe(0);
      expect(balance()).toBe(26_000);
    },
    SLOW
  );

  it(
    "takes a part, and gives what is over to the oldest debt",
    () => {
      const older = jobOf(180_000);
      const part = jobOf(100_000);
      deliver(world, part, { ...pay(40_000), dueOn: "2027-01-10" });
      expect(dueOf(part)).toBe(60_000);
      expect(dueOf(older)).toBe(180_000);
      const over = jobOf(50_000);
      deliver(world, over, pay(80_000));
      expect(dueOf(over)).toBe(0);
      expect(dueOf(older)).toBe(150_000);
      expect(dueOf(part)).toBe(60_000);
      expect(balance()).toBe(210_000);
      // Tahsil et, wherever it is opened: the oldest first.
      valueOf(
        world.call("billing.payment.collect", {
          workOrder: part,
          amount: 160_000,
          method: "cash",
        })
      );
      expect(dueOf(older)).toBe(0);
      expect(dueOf(part)).toBe(50_000);
    },
    SLOW
  );

  it("writes nothing when the payment or its day is refused", () => {
    const job = jobOf(100_000);
    const { version } = valueOf<{ version: number }>(
      world.call("workorder.delivery", { workOrder: job })
    );
    const refused = (input: object) =>
      refusalOf(
        world.call("workorder.deliver", { workOrder: job, version, ...input })
      );
    expect(
      refused({ payment: { amount: 100_000, method: "cheque" } }).code
    ).toBe("INVALID");
    expect(refused({ dueOn: "2026-12-23" }).reason).toBe("dueBeforeToday");
    expect(rowOf(world.call("workorder.work-order:get", job)).status).toBe(
      "in_progress"
    );
    expect(dueOf(job)).toBe(100_000);
  });

  it(
    "counts the job's own deposit first",
    () => {
      const older = jobOf(180_000);
      const job = jobOf(100_000, 30_000);
      expect(dueOf(job)).toBe(70_000);
      expect(dueOf(older)).toBe(180_000);
      deliver(world, job, pay(70_000));
      expect(dueOf(job)).toBe(0);
      expect(balance()).toBe(180_000);
    },
    SLOW
  );

  it(
    "taken back, leaves its own job unpaid and the other as it was",
    () => {
      const older = jobOf(180_000);
      const job = jobOf(100_000);
      const { receipt } = deliver(world, job, pay(100_000));
      const db = writer(world);
      const data = createDataContext(db);
      const link: { party?: PartyStore } = {};
      const treasury = createTreasuryService(data, {
        ledger: () => (link.party as PartyStore).ledger,
      });
      link.party = createPartyStore(data, { cash: treasury.cashBridge });
      treasury.reverseMovement(receipt as never, {
        date: "2026-12-24",
        reason: "Yanlış tutar",
      });
      db.close();
      expect(dueOf(job)).toBe(100_000);
      expect(dueOf(older)).toBe(180_000);
      expect(balance()).toBe(280_000);
      // The next change of the job does not bring the payment back.
      step(world, job, "reopen", "Tahsilat iptal");
      setLabour(world, job, { unitPrice: 9_000_000 });
      expect(dueOf(job)).toBe(90_000);
    },
    SLOW
  );
});
