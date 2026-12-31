import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  deliver,
  questionOf,
  refusalOf,
  reportRows,
  rowOf,
  save,
  setLabour,
  SLOW,
  valueOf,
  writer,
} from "../support/world";
import type { Row } from "../support/world";

let world: TestWorld;
let now: string;
beforeEach(() => {
  now = "2026-11-12T09:00:00.000Z";
  world = createTestWorld({ now: () => Date.parse(now) });
});
afterEach(() => {
  world.close();
});

type Money = {
  total: number;
  received: number;
  remaining: number;
  toReturn: number;
  refunded: number;
  places: { name: string; amount: number }[];
};
const moneyOf = (workOrder: string): Money =>
  valueOf<Money>(world.call("workorder.money", { workOrder }));
const orderOf = (id: string): Row =>
  rowOf(world.call("workorder.work-order:get", id));
const step = (id: string, transition: string, more: object = {}): unknown =>
  world.call("workorder.transition", {
    id,
    version: orderOf(id).version,
    transition,
    ...more,
  });
const customer = (name = "Mert Kaya"): Row =>
  save(world, "party.account", { name, kind: "individual" });
const balanceOf = (account: string): number =>
  valueOf<{ balance: number }>(world.call("billing.account.state", { account }))
    .balance;
const typeOf = (code = "ONR", more: object = {}): Row =>
  save(world, "workorder.type", { code, name: "Onarım", ...more });
/** A job of this much labour (kuruş), its VAT in it. */
const job = (account: string, amount: number, more: object = {}): Row => {
  const order = save(world, "workorder.work-order", {
    type: typeOf(`T${String(Math.random()).slice(2, 8)}`).id,
    account,
    ...more,
  });
  setLabour(world, order.id, { unitPrice: amount * 100, workDone: "Onarım" });
  return order;
};
const pay = (input: object): { id: string } =>
  valueOf<{ id: string }>(
    world.call("billing.payment.collect", { method: "cash", ...input })
  );
const tillOf = (kind: string): number =>
  world.read<{ balance: number }>(
    `SELECT COALESCE(SUM(m.amount), 0) AS balance FROM treasury_movement m
       JOIN treasury_account a ON a.id = m.account_id WHERE a.kind = ? AND m.deleted_at IS NULL`,
    kind
  )[0]?.balance as number;

describe("cancelling a job and bringing it back", () => {
  it(
    "asks what became of the money taken, and gives it back out of where it came into",
    () => {
      const account = customer();
      const order = job(account.id, 200_000);
      valueOf(
        world.call("billing.deposit.take", {
          workOrder: order.id,
          amount: 60_000,
          method: "cash",
        })
      );
      valueOf(
        world.call("billing.deposit.take", {
          workOrder: order.id,
          amount: 40_000,
          method: "wire_transfer",
        })
      );
      expect(moneyOf(order.id)).toMatchObject({
        total: 200_000,
        received: 100_000,
        remaining: 100_000,
        toReturn: 0,
      });
      expect(refusalOf(step(order.id, "cancel"))).toMatchObject({
        code: "INVALID",
        reason: "moneyAnswer",
        fields: ["money"],
      });
      expect(orderOf(order.id).status).toBe("in_progress");
      // The answer of the other question is none.
      expect(
        refusalOf(step(order.id, "cancel", { money: "here" })).reason
      ).toBe("moneyAnswer");
      valueOf(step(order.id, "cancel", { money: "refunded" }));
      expect(orderOf(order.id).status).toBe("cancelled");
      expect([tillOf("cash"), tillOf("bank")]).toEqual([0, 0]);
      expect(balanceOf(account.id)).toBe(0);
      expect(moneyOf(order.id)).toMatchObject({
        total: 0,
        received: 0,
        toReturn: 0,
        refunded: 100_000,
      });
      // The timeline says it without a word of its own; the statement names the money given back.
      const { rows } = valueOf<{ rows: { label: string; debit: number }[] }>(
        world.call("billing.statement", { account: account.id })
      );
      expect(
        rows.filter(({ label }) => label.startsWith("Geri verilen para"))
      ).toHaveLength(2);

      // Brought back: was the money given? It asks; it was here all along.
      expect(refusalOf(step(order.id, "restore"))).toMatchObject({
        reason: "moneyAnswer",
      });
      expect(
        refusalOf(step(order.id, "restore", { money: "refunded" })).reason
      ).toBe("moneyAnswer");
      valueOf(step(order.id, "restore", { money: "here" }));
      expect(orderOf(order.id).status).toBe("in_progress");
      expect([tillOf("cash"), tillOf("bank")]).toEqual([60_000, 40_000]);
      expect(moneyOf(order.id)).toMatchObject({
        received: 100_000,
        remaining: 100_000,
        refunded: 0,
      });
    },
    SLOW
  );

  it(
    "keeps the money on the account when told so, to be given back later",
    () => {
      const account = customer();
      const order = job(account.id, 50_000);
      pay({ workOrder: order.id, amount: 50_000, ownFirst: true });
      valueOf(step(order.id, "cancel", { money: "kept", reason: "Vazgeçti" }));
      expect(balanceOf(account.id)).toBe(-50_000);
      expect(moneyOf(order.id)).toMatchObject({
        received: 50_000,
        toReturn: 50_000,
        refunded: 0,
      });
      expect(
        refusalOf(
          world.call("workorder.refund", {
            workOrder: order.id,
            amount: 50_001,
          })
        )
      ).toMatchObject({ reason: "refundTooMuch", fields: ["amount"] });
      valueOf(
        world.call("workorder.refund", { workOrder: order.id, amount: 50_000 })
      );
      expect(balanceOf(account.id)).toBe(0);
      expect(tillOf("cash")).toBe(0);
      // The customer has it: the job comes back with its debt open.
      valueOf(step(order.id, "restore", { money: "given" }));
      expect(moneyOf(order.id)).toMatchObject({
        received: 0,
        remaining: 50_000,
      });
    },
    SLOW
  );

  it(
    "gives back what the customer's other payments closed, and only of this job",
    () => {
      const account = customer();
      const first = job(account.id, 30_000);
      now = "2026-11-12T10:00:00.000Z";
      const second = job(account.id, 50_000);
      now = "2026-11-12T11:00:00.000Z";
      // The oldest debt first: the first job whole, 40.000 of the second.
      pay({ account: account.id, amount: 70_000 });
      expect(moneyOf(first.id).received).toBe(30_000);
      expect(moneyOf(second.id)).toMatchObject({
        received: 40_000,
        remaining: 10_000,
      });
      valueOf(step(first.id, "cancel", { money: "refunded" }));
      expect(moneyOf(first.id)).toMatchObject({ received: 0, toReturn: 0 });
      expect(moneyOf(second.id)).toMatchObject({
        received: 40_000,
        remaining: 10_000,
      });
      expect(tillOf("cash")).toBe(40_000);
      expect(balanceOf(account.id)).toBe(10_000);
    },
    SLOW
  );

  it(
    "cancels a job handed over with its invoice, and brings it back on its own days",
    () => {
      const account = customer();
      const card = save(world, "catalog.product", {
        code: "YF-01",
        name: "Yağ filtresi",
        kind: "stock",
        unit: "adet",
        sale_price: 6_000_000,
        vat_rate: 2000,
      });
      const order = job(account.id, 100_000);
      valueOf(
        world.call("workorder.line.add", {
          workOrder: order.id,
          product: card.id,
          quantity: 10_000,
        })
      );
      const onHand = (): number =>
        world.read<{ q: number }>(
          "SELECT COALESCE(SUM(quantity * direction), 0) AS q FROM stock_movement"
        )[0]?.q as number;
      const { invoices } = deliver(world, order.id, { invoice: true });
      const before = orderOf(order.id);
      expect(before.status).toBe("closed");
      const left = onHand();
      const debt = balanceOf(account.id);

      now = "2026-11-20T09:00:00.000Z";
      valueOf(step(order.id, "cancel"));
      expect(balanceOf(account.id)).toBe(0);
      expect(onHand()).toBe(0);
      expect(
        rowOf(world.call("billing.invoice:get", invoices[0] as string)).status
      ).toBe("cancelled");

      now = "2026-11-21T09:00:00.000Z";
      valueOf(step(order.id, "restore"));
      const after = orderOf(order.id);
      expect(after).toMatchObject({
        status: "closed",
        completed_on: before.completed_on,
        total: before.total,
      });
      expect(balanceOf(account.id)).toBe(debt);
      expect(onHand()).toBe(left);
      // The invoice does not come back: the job can be invoiced again.
      expect(
        rowOf(world.call("billing.invoice:get", invoices[0] as string)).status
      ).toBe("cancelled");
      expect(
        valueOf<unknown[]>(
          world.call("billing.invoice.issueWorkOrder", { workOrder: order.id })
        )
      ).toHaveLength(1);
      // The days told stay: done on the 12th, out on the 20th, in again on the 21st.
      const days = reportRows(world, "R01", {
        period: { from: "2026-11-12", to: "2026-11-21" },
      });
      const of = (day: string) =>
        days.find((row) => row.day === day) as Record<string, number>;
      expect(of("2026-11-12").completed).toBe(1);
      expect(of("2026-11-20")).toMatchObject({ completed: -1, waiting: 0 });
      expect(of("2026-11-21")).toMatchObject({ completed: 1, waiting: 0 });
      // Its history says it was cancelled and brought back, and handed over once.
      const { history, deliveredAt } = valueOf<{
        history: { transition: string | null }[];
        deliveredAt: string;
      }>(world.call("workorder.timeline", { id: order.id }));
      expect(deliveredAt.slice(0, 10)).toBe("2026-11-12");
      expect(
        history.map(({ transition }) => transition).filter(Boolean)
      ).toEqual(["start", "deliver", "cancel", "restore"]);
    },
    SLOW
  );

  it(
    "brings back a job that waited for its parts, or had not begun",
    () => {
      const account = customer();
      const waiting = job(account.id, 10_000);
      valueOf(
        world.call("workorder.partsWaiting.set", {
          workOrder: waiting.id,
          waiting: true,
        })
      );
      valueOf(step(waiting.id, "cancel"));
      valueOf(step(waiting.id, "restore"));
      expect(orderOf(waiting.id).status).toBe("awaiting_parts");
      expect(refusalOf(step(waiting.id, "restore"))).toMatchObject({
        code: "CONFLICT",
      });

      const visit = save(world, "workorder.work-order", {
        type: typeOf("SAHA2", { flow: "field" }).id,
        account: account.id,
      });
      valueOf(step(visit.id, "cancel"));
      expect(moneyOf(visit.id)).toMatchObject({ received: 0, refunded: 0 });
      valueOf(step(visit.id, "restore"));
      expect(orderOf(visit.id).status).toBe("open");
    },
    SLOW
  );

  it(
    "tells a past job entered and cancelled today on its own day",
    () => {
      const account = customer();
      const entered = valueOf<{ workOrder: { id: string } }>(
        world.call("intake.finish", {
          account: account.id,
          object: save(world, "asset.object", {
            type: save(world, "asset.type", { code: "arac", name: "Araç" }).id,
            code: "34 ABC 123",
            status: "active",
            owner: account.id,
          }).id,
          type: typeOf("ESKI").id,
          receivedOn: "2026-11-02",
          deliveredOn: "2026-11-03",
        })
      ).workOrder;
      setLabour(world, entered.id, { unitPrice: 1_000_000 });
      deliver(world, entered.id);
      valueOf(step(entered.id, "cancel"));
      const days = (): Record<string, unknown>[] =>
        reportRows(world, "R01", {
          period: { from: "2026-11-01", to: "2026-11-12" },
        });
      const of = (day: string) => days().find((row) => row.day === day);
      expect(of("2026-11-03")).toMatchObject({ completed: 0, waiting: 0 });
      expect(of("2026-11-12")).toMatchObject({ completed: 0, waiting: 0 });
      valueOf(step(entered.id, "restore"));
      expect(orderOf(entered.id)).toMatchObject({
        status: "closed",
        completed_on: "2026-11-03",
      });
      expect(of("2026-11-03")).toMatchObject({ completed: 1 });
    },
    SLOW
  );

  it(
    "takes money given back on a closed till day again as a payment of today",
    () => {
      const account = customer();
      const order = job(account.id, 50_000);
      pay({ workOrder: order.id, amount: 50_000, ownFirst: true });
      valueOf(step(order.id, "cancel", { money: "refunded" }));
      const session = valueOf<{ session: { id: string } }>(
        world.call("billing.cashSession.current", {})
      ).session;
      valueOf(
        world.call("billing.cashSession.close", {
          session: session.id,
          counted: 0,
        })
      );
      now = "2026-11-13T09:00:00.000Z";
      valueOf(step(order.id, "restore", { money: "here" }));
      expect(tillOf("cash")).toBe(50_000);
      expect(moneyOf(order.id)).toMatchObject({
        received: 50_000,
        remaining: 0,
      });
    },
    SLOW
  );

  it(
    "leaves the invoice an earlier version left on a cancelled job without anything to pay",
    () => {
      const account = customer();
      const order = job(account.id, 50_000);
      const [invoice] = deliver(world, order.id, { invoice: true })
        .invoices as [string];
      const db = writer(world);
      db.exec(
        `UPDATE workorder_work_order SET status = 'cancelled' WHERE id = '${order.id}'`
      );
      db.close();
      // Neither "Ödendi" nor a debt.
      expect(rowOf(world.call("billing.invoice:get", invoice))).toMatchObject({
        status: "final",
        open_amount: null,
      });
    },
    SLOW
  );
});

describe("a payment typed wrong", () => {
  const closeTill = (): void => {
    const { session } = valueOf<{ session: { id: string } }>(
      world.call("billing.cashSession.current", {})
    );
    valueOf(
      world.call("billing.cashSession.close", {
        session: session.id,
        counted: tillOf("cash"),
      })
    );
  };
  const refund = (workOrder: string, amount: number): void => {
    valueOf(world.call("workorder.refund", { workOrder, amount }));
  };
  const cancel = (payment: string): void => {
    valueOf(world.call("billing.payment.cancel", { payment }));
  };

  it(
    "is asked about when it is more than what is left, and taken once told so",
    () => {
      const account = customer();
      const order = job(account.id, 400_000);
      const typed = {
        workOrder: order.id,
        amount: 4_000_000,
        method: "cash",
        ownFirst: true,
      };
      const asked = world.call("billing.payment.collect", typed);
      expect(questionOf(asked)).toEqual({
        accept: "over_debt",
        message: "Kalan 4.000,00 TL, siz 40.000,00 TL yazdınız.",
      });
      expect(tillOf("cash")).toBe(0);
      pay({ ...typed, accept: ["over_debt"] });
      expect(moneyOf(order.id)).toMatchObject({
        received: 4_000_000,
        toReturn: 3_600_000,
      });
      // The customer's own account is asked of the same way.
      expect(
        questionOf(
          world.call("billing.payment.collect", {
            account: customer("Elif Ak").id,
            amount: 100,
            method: "card",
          })
        ).message
      ).toBe("Kalan 0,00 TL, siz 1,00 TL yazdınız.");
      // A job without a price yet has nothing left to compare with: a deposit.
      const unpriced = save(world, "workorder.work-order", {
        type: typeOf("KAP").id,
        account: account.id,
      });
      pay({ workOrder: unpriced.id, amount: 5_000, ownFirst: true });
    },
    SLOW
  );

  it(
    "goes with what was given back of it, on an open till day and on a closed one",
    () => {
      for (const isClosed of [false, true]) {
        const before = tillOf("cash");
        const order = job(customer().id, 400_000);
        const { id } = pay({
          workOrder: order.id,
          amount: 4_000_000,
          ownFirst: true,
          accept: ["over_debt"],
        });
        refund(order.id, 3_600_000);
        // Tahsilatlar says it of the payment.
        const [row] = valueOf<{ rows: Row[] }>(
          world.call("workorder.view.collections", {})
        ).rows;
        expect(row).toMatchObject({ id, returned: 3_600_000, isCancelled: 0 });
        if (isClosed) {
          closeTill();
          now = "2026-11-13T09:00:00.000Z";
        }
        cancel(id);
        expect(moneyOf(order.id)).toMatchObject({
          received: 0,
          remaining: 400_000,
          toReturn: 0,
          refunded: 0,
        });
        expect(tillOf("cash")).toBe(before);
      }
    },
    SLOW
  );

  it(
    "leaves given back what the same refund gave of another payment",
    () => {
      const order = job(customer().id, 100_000);
      const first = pay({
        workOrder: order.id,
        amount: 60_000,
        ownFirst: true,
      });
      now = "2026-11-12T10:00:00.000Z";
      pay({
        workOrder: order.id,
        amount: 90_000,
        ownFirst: true,
        accept: ["over_debt"],
      });
      setLabour(world, order.id, { unitPrice: 2_000_000 });
      // 150.000 taken, 20.000 left of the job: 130.000 back, out of both payments.
      refund(order.id, 130_000);
      cancel(first.id);
      // Of the 90.000 still taken 70.000 went back: the job is paid.
      expect(tillOf("cash")).toBe(20_000);
      expect(moneyOf(order.id)).toMatchObject({
        received: 20_000,
        remaining: 0,
        toReturn: 0,
      });
    },
    SLOW
  );

  it(
    "stays its payer's when a job it closed in part goes to another customer",
    () => {
      const account = customer().id;
      const order = job(account, 100_000);
      deliver(world, order.id);
      pay({ account, amount: 40_000 });
      valueOf(step(order.id, "reopen", { reason: "Yanlış" }));
      const other = customer("Can Su");
      const move = (accept: string[] = []): unknown =>
        world.call("workorder.change", {
          workOrder: order.id,
          account: other.id,
          accept,
        });
      const asked = move() as { ok: boolean; details?: { accept: string } };
      if (!asked.ok) valueOf(move([asked.details?.accept as string]));
      expect(balanceOf(other.id)).toBe(100_000);
      expect(balanceOf(account)).toBe(-40_000);
    },
    SLOW
  );

  it(
    "counts what an earlier version gave back out of another till",
    () => {
      const order = job(customer().id, 100_000);
      pay({ workOrder: order.id, amount: 100_000, ownFirst: true });
      setLabour(world, order.id, { unitPrice: 8_000_000 });
      refund(order.id, 20_000);
      const bank = pay({
        account: customer("X").id,
        amount: 1,
        method: "wire_transfer",
        accept: ["over_debt"],
      });
      const file = writer(world);
      file
        .prepare(
          `UPDATE treasury_movement SET account_id =
             (SELECT account_id FROM treasury_movement WHERE id = ?) WHERE kind = 'refund'`
        )
        .run(bank.id);
      file.close();
      expect(moneyOf(order.id)).toMatchObject({
        received: 80_000,
        remaining: 0,
      });
    },
    SLOW
  );

  it(
    "is named for what it was in Kasa hareketleri and in the day's report",
    () => {
      const order = job(customer().id, 50_000);
      pay({ workOrder: order.id, amount: 50_000, ownFirst: true });
      valueOf(step(order.id, "cancel", { money: "refunded" }));
      valueOf(step(order.id, "restore", { money: "here" }));
      const kinds = (): unknown[] =>
        valueOf<{ rows: { values: Record<string, unknown> }[] }>(
          world.call("dashboard.report.page", {
            id: "service.r31",
            request: {
              filters: { period: { from: "2026-11-12", to: "2026-11-13" } },
              grouping: null,
            },
          })
        ).rows.map(({ values }) => values.kind_label);
      expect(kinds()).toEqual(["Tahsilat"]);
      now = "2026-11-13T09:00:00.000Z";
      valueOf(step(order.id, "cancel", { money: "refunded" }));
      expect(kinds()).toContain("Para iadesi");
    },
    SLOW
  );
});

describe("Ödenmemiş", () => {
  it(
    "has the job handed over on credit, by the job until it has its invoice",
    () => {
      const account = customer();
      const order = job(account.id, 150_000);
      const unpaid = (search?: string) =>
        valueOf<{ rows: Row[]; total: number }>(
          world.call("billing.unpaid", search === undefined ? {} : { search })
        );
      // Still in the shop: nothing is owed yet that was not asked for.
      expect(unpaid().total).toBe(0);
      deliver(world, order.id);
      expect(unpaid()).toMatchObject({
        total: 1,
        rows: [
          {
            id: order.id,
            code: order.code,
            status: "job",
            open_amount: 150_000,
            party_name: "Mert Kaya",
          },
        ],
      });
      expect(unpaid("mert").total).toBe(1);
      expect(unpaid("yok böyle").total).toBe(0);
      const [invoice] = valueOf<{ id: string }[]>(
        world.call("billing.invoice.issueWorkOrder", { workOrder: order.id })
      );
      expect(unpaid()).toMatchObject({
        total: 1,
        rows: [{ id: invoice?.id, status: "final" }],
      });
      pay({ account: account.id, amount: 150_000 });
      expect(unpaid().total).toBe(0);
    },
    SLOW
  );

  it(
    "lists what a cancelled job left with the shop among the deposits (R26)",
    () => {
      const account = customer();
      const order = job(account.id, 200_000);
      valueOf(
        world.call("billing.deposit.take", {
          workOrder: order.id,
          amount: 30_000,
          method: "cash",
        })
      );
      valueOf(step(order.id, "cancel", { money: "kept" }));
      expect(reportRows(world, "R26")).toEqual([
        expect.objectContaining({
          code: order.code,
          deposit: 30_000,
          unapplied: 30_000,
          remaining: 0,
        }),
      ]);
    },
    SLOW
  );
});
