import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { orderSetup, step } from "../support/parts";
import { rowOf, save, SLOW, valueOf } from "../support/world";
import type { Row } from "../support/world";

type Printed = { html: string };

let now = Date.parse("2026-11-12T09:00:00.000Z");
let world: TestWorld;
let type: Row;
beforeEach(() => {
  now = Date.parse("2026-11-12T09:00:00.000Z");
  world = createTestWorld({ now: () => now });
  ({ type } = orderSetup(world));
});
afterEach(() => {
  world.close();
});

/** A customer, with this devir ("Önceki borcu", kuruş). */
const customerOf = (opening = 0): Row =>
  save(world, "party.account", {
    name: "Selin Kaya",
    kind: "individual",
    phone: "0532 900 00 07",
    ...(opening === 0 ? {} : { opening_balance: opening }),
  });

/** A completed work order of one labour line of this price with VAT (kuruş). */
const completedOrder = (account: string, gross: number, deposit = 0): Row => {
  const order = save(world, "workorder.work-order", { type: type.id, account });
  // A down payment taken at the intake, before any line is owed.
  if (deposit > 0)
    valueOf(
      world.call("billing.deposit.take", {
        workOrder: order.id,
        amount: deposit,
        method: "cash",
      })
    );
  now += 60_000;
  valueOf(
    world.call("workorder.line.add", {
      workOrder: order.id,
      kind: "labour",
      description: "Lastik değişimi",
      quantity: 10_000,
      unitPrice: (gross / 1.2) * 100,
      vatRate: 2000,
    })
  );
  step(world, order.id, "start");
  step(world, order.id, "complete");
  now += 60_000;
  return order;
};

/** Hands the order back, paying this much in cash (none: left on credit), and prints its slip. */
const deliver = (order: Row, paying: number): string => {
  const delivered = valueOf<{ prints: object[] }>(
    world.call("intake.delivery.complete", {
      workOrder: order.id,
      version: rowOf(world.call("workorder.work-order:get", order.id)).version,
      scan: order.code,
      ...(paying === 0
        ? { dueOn: "2026-11-22" }
        : { payment: { amount: paying, method: "cash" } }),
    })
  );
  return valueOf<Printed>(world.call("outputs.render", delivered.prints[0]))
    .html;
};

/** The account line's row of this label, as printed. */
const row = (label: string, amount: string): string =>
  `<tr><td>${label}</td><td class="num">${amount}</td></tr>`;

describe("the printouts' account line (ORTAK §17)", () => {
  it(
    "says what was paid at the delivery, never a credit the customer does not have",
    () => {
      // Paid in cash at the delivery: nothing owed before or after.
      const paid = deliver(completedOrder(customerOf().id, 120_000), 120_000);
      expect(paid).not.toContain("alacaklı");
      expect(paid).toContain(row("Önceki borcunuz", "—"));
      expect(paid).toContain(row("Bu belge", "1.200,00 TL"));
      expect(paid).toContain(row("Ödenen", "1.200,00 TL"));
      expect(paid).toContain(row("Toplam borcunuz", "—"));
      expect(paid).toContain(
        "Önceki borcunuz + Bu belge − Ödenen = Toplam borcunuz"
      );

      // A devir before, a deposit at the intake, the rest at the delivery: the devir stays owed.
      const kept = deliver(
        completedOrder(customerOf(50_000).id, 120_000, 20_000),
        100_000
      );
      expect(kept).toContain(row("Önceki borcunuz", "500,00 TL borçlu"));
      expect(kept).toContain(row("Ödenen", "1.200,00 TL"));
      expect(kept).toContain(row("Toplam borcunuz", "500,00 TL borçlu"));

      // Left on credit: no "Ödenen", the document on top of what was owed.
      const credit = deliver(completedOrder(customerOf().id, 120_000), 0);
      expect(credit).not.toContain("Ödenen");
      expect(credit).toContain(row("Toplam borcunuz", "1.200,00 TL borçlu"));
      expect(credit).toContain("Önceki borcunuz + Bu belge = Toplam borcunuz");
    },
    SLOW
  );

  it(
    "prints an invoice's line from its work order's debt, a later work's debt left to its own slip",
    () => {
      const customer = customerOf();
      const order = completedOrder(customer.id, 120_000);
      deliver(order, 120_000);
      // Another job opened afterwards: its debt is its own slip's, not this invoice's.
      completedOrder(customer.id, 60_000);
      const [draft] = valueOf<string[]>(
        world.call("billing.invoice.fromWorkOrder", { workOrder: order.id })
      );
      const invoice = rowOf(world.call("billing.invoice:get", draft as string));
      valueOf(
        world.call("billing.invoice.issue", {
          invoices: [{ id: invoice.id, version: invoice.version }],
        })
      );
      const printed = valueOf<Printed>(
        world.call("outputs.render", { output: "invoice", record: invoice.id })
      ).html;
      expect(printed).toContain(row("Önceki borcunuz", "—"));
      expect(printed).toContain(row("Ödenen", "1.200,00 TL"));
      expect(printed).toContain(row("Toplam borcunuz", "—"));
      // The intake receipt of a work order with nothing owed yet: the balance as it is.
      const fresh = save(world, "workorder.work-order", {
        type: type.id,
        account: customer.id,
      });
      const receipt = valueOf<Printed>(
        world.call("outputs.render", { output: "work-order", record: fresh.id })
      ).html;
      expect(receipt).toContain(row("Önceki borcunuz", "600,00 TL borçlu"));
      expect(receipt).toContain(row("Toplam borcunuz", "600,00 TL borçlu"));
    },
    SLOW
  );
});
