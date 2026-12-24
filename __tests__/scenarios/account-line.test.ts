import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { orderSetup } from "../support/parts";
import { deliver, save, setLabour, SLOW, valueOf } from "../support/world";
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

/** A work order of this labour, the VAT in it (kuruş). */
const orderOf = (account: string, gross: number, deposit = 0): Row => {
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
  setLabour(world, order.id, { unitPrice: gross * 100 });
  now += 60_000;
  return order;
};

/** Hands the order back, paying this much in cash (none: left on credit); the answer. */
const handOver = (order: Row, paying: number, invoice = false) =>
  deliver(world, order.id, {
    invoice,
    ...(paying === 0
      ? { dueOn: "2026-11-22" }
      : { payment: { amount: paying, method: "cash" } }),
  });
/** The slip of that delivery, as printed. */
const slipOf = (order: Row, paying: number): string =>
  valueOf<Printed>(
    world.call("outputs.render", handOver(order, paying).prints[0])
  ).html;

/** The account line's row of this label, as printed. */
const row = (label: string, amount: string): string =>
  `<tr><td>${label}</td><td class="num">${amount}</td></tr>`;

describe("the printouts' account line (ORTAK §17)", () => {
  it(
    "says what was paid at the delivery, never a credit the customer does not have",
    () => {
      // Paid in cash at the delivery: nothing owed before or after.
      const paid = slipOf(orderOf(customerOf().id, 120_000), 120_000);
      expect(paid).not.toContain("alacaklı");
      expect(paid).toContain(row("Önceki borcunuz", "—"));
      expect(paid).toContain(row("Bu belge", "1.200,00 TL"));
      expect(paid).toContain(row("Ödenen", "1.200,00 TL"));
      expect(paid).toContain(row("Toplam borcunuz", "—"));
      expect(paid).toContain(
        "Önceki borcunuz + Bu belge − Ödenen = Toplam borcunuz"
      );

      // A devir before, a deposit at the intake, the rest at the delivery: the devir stays owed.
      const kept = slipOf(
        orderOf(customerOf(50_000).id, 120_000, 20_000),
        100_000
      );
      expect(kept).toContain(row("Önceki borcunuz", "500,00 TL borçlu"));
      expect(kept).toContain(row("Ödenen", "1.200,00 TL"));
      expect(kept).toContain(row("Toplam borcunuz", "500,00 TL borçlu"));

      // Left on credit: no "Ödenen", the document on top of what was owed.
      const credit = slipOf(orderOf(customerOf().id, 120_000), 0);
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
      const order = orderOf(customer.id, 120_000);
      const [invoice] = handOver(order, 120_000, true).invoices;
      // Another job opened afterwards: its debt is its own slip's, not this invoice's.
      orderOf(customer.id, 60_000);
      const printed = valueOf<Printed>(
        world.call("outputs.render", { output: "invoice", record: invoice })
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
