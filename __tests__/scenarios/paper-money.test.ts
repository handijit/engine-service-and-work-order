import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { orderSetup } from "../support/parts";
import {
  deliver,
  rowOf,
  save,
  setLabour,
  SLOW,
  valueOf,
} from "../support/world";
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
      ? { dueOn: "2026-12-31" }
      : { payment: { amount: paying, method: "cash" } }),
  });
/** The slip of that delivery, as printed. */
const slipOf = (order: Row, paying: number): string =>
  valueOf<Printed>(
    world.call("outputs.render", handOver(order, paying).prints[0])
  ).html;

/** The total block's row of this label, as printed. */
const row = (label: string, amount: string): string =>
  `<tr><td>${label}</td><td class="num">${amount}</td></tr>`;

/** A paper of this job (or this invoice), as printed. */
const paperOf = (output: string, record: string): string =>
  valueOf<Printed>(world.call("outputs.render", { output, record })).html;
const pay = (account: string, amount: number): string =>
  valueOf<{ id: string }>(
    world.call("billing.payment.collect", { account, amount, method: "cash" })
  ).id;

describe("the job's own money on its papers", () => {
  it(
    "says what was paid of the job and what is left of it, never another debt",
    () => {
      // Paid in cash at the delivery.
      const paid = slipOf(orderOf(customerOf().id, 120_000), 120_000);
      expect(paid).toContain(row("Toplam", "1.200,00 TL"));
      expect(paid).toContain(row("Ödenen", "1.200,00 TL"));
      expect(paid).toContain(row("Kalan", "0,00 TL"));

      // An older debt, a deposit at the intake, the rest at the delivery: the older one is not said.
      const older = orderOf(customerOf(50_000).id, 120_000, 20_000);
      const kept = slipOf(older, 100_000);
      expect(kept).toContain(row("Ödenen", "1.200,00 TL"));
      expect(kept).toContain(row("Kalan", "0,00 TL"));
      expect(kept).not.toMatch(/borc|borç|500,00/u);

      // Left on credit: nothing paid.
      const credit = orderOf(customerOf().id, 120_000);
      const slip = slipOf(credit, 0);
      expect(slip).not.toContain("Ödenen</td>");
      expect(slip).toContain(row("Toplam", "1.200,00 TL"));
      // The total says it: what is left is not written a second time.
      expect(slip).not.toContain("Kalan</td>");
      expect(paperOf("work-order", credit.id)).not.toContain("Kalan</td>");
    },
    SLOW
  );

  it(
    "writes the discount between the lines and the total, the VAT in the prices or on top",
    () => {
      const order = orderOf(customerOf().id, 120_000);
      const change = (input: object) =>
        valueOf(
          world.call("workorder.change", { workOrder: order.id, ...input })
        );
      change({ discount: { amount: 20_000 } });
      const inside = paperOf("work-order", order.id);
      expect(inside).toContain(row("Ara toplam", "1.200,00 TL"));
      expect(inside).toContain(row("İskonto", "-200,00 TL"));
      expect(inside).toContain(row("Toplam", "1.000,00 TL"));
      change({ discount: { rate: 1000 } });
      expect(paperOf("work-order", order.id)).toContain(
        row("İskonto (%10)", "-120,00 TL")
      );
      change({ discount: { amount: 20_000 } });
      change({ vatIncluded: false });
      const onTop = paperOf("work-order", order.id);
      expect(onTop).toContain(row("KDV", "200,00 TL"));
      expect(onTop).toContain(row("Genel toplam", "1.200,00 TL"));
      const [invoice] = handOver(order, 120_000, true).invoices;
      expect(
        world.read(
          "SELECT payable_base AS payable FROM commercialdocument_document WHERE id = ?",
          invoice as string
        )
      ).toEqual([{ payable: 120_000 }]);
    },
    SLOW
  );

  it(
    "says what is to be given back, and why a job asks nothing",
    () => {
      const order = orderOf(customerOf().id, 100_000, 130_000);
      const paper = paperOf("work-order", order.id);
      expect(paper).toContain(row("Ödenen", "1.300,00 TL"));
      expect(paper).toContain(row("Geri verilecek", "300,00 TL"));
      expect(paper).not.toContain("Kalan</td>");

      const revisit = valueOf<string>(
        world.call("workorder.freeRevisit.create", {
          source: order.id,
          note: "Ses devam ediyor",
        })
      );
      expect(paperOf("work-order", revisit)).toContain(
        "Ücretsiz tekrar; müşteriden ücret alınmaz."
      );
      for (const [coverage, words] of [
        ["warranty", "Garanti kapsamında; müşteriden ücret alınmaz."],
        ["contract", "Sözleşme kapsamında; müşteriden ücret alınmaz."],
      ] as const) {
        const customer = customerOf();
        const free = save(world, "workorder.work-order", {
          type: type.id,
          account: customer.id,
        });
        setLabour(world, free.id, { unitPrice: 5_000_000 });
        save(world, "workorder.work-order", {
          id: free.id,
          version: rowOf(world.call("workorder.work-order:get", free.id))
            .version,
          coverage_type: coverage,
          payer: customerOf().id,
        });
        expect(paperOf("work-order", free.id), coverage).toContain(words);
      }
    },
    SLOW
  );

  it(
    "leaves the customer's account off the invoice, and keeps a slip as it was given",
    () => {
      const customer = customerOf(50_000);
      const order = orderOf(customer.id, 120_000, 10_000);
      const { prints, invoices } = handOver(order, 40_000, true);
      const slip = (): string =>
        valueOf<Printed>(world.call("outputs.render", prints[0])).html;
      valueOf(world.call("outputs.keep", { items: [prints[0]] }));
      const given = slip();
      expect(given).toContain(row("Ödenen", "500,00 TL"));
      expect(given).toContain(row("Kalan", "700,00 TL"));
      expect(paperOf("invoice", invoices[0] as string)).not.toContain(
        "borcunuz"
      );
      now = Date.parse("2026-12-03T09:00:00.000Z");
      pay(customer.id, 120_000);
      expect(paperOf("work-order", order.id)).toContain(
        row("Kalan", "0,00 TL")
      );
      expect(slip()).toBe(given);
    },
    SLOW
  );
});
