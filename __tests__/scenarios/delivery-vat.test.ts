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

type Amount = {
  labour: number;
  part: number;
  net: number;
  vat: number;
  gross: number;
  before: number;
};
type Delivery = { isVatIncluded: boolean; amount: Amount };

let world: TestWorld;
let type: Row;
let account: Row;
beforeEach(() => {
  world = createTestWorld({
    now: () => Date.parse("2026-12-24T09:00:00.000Z"),
  });
  ({ type, account } = orderSetup(world));
});
afterEach(() => {
  world.close();
});

const order = (): string =>
  save(world, "workorder.work-order", { type: type.id, account: account.id })
    .id;
/** A part of its card at this rate (`Pct2`) and price (`Price4`), this many (`Qty4`). */
const part = (
  job: string,
  code: string,
  vatRate: number,
  unitPrice: number,
  quantity = 10_000
): void => {
  const card = save(world, "catalog.product", {
    code,
    name: code,
    kind: "stock",
    unit: "adet",
    sale_price: unitPrice,
    vat_rate: vatRate,
  });
  valueOf(
    world.call("workorder.line.add", {
      workOrder: job,
      product: card.id,
      quantity,
      deductStock: false,
    })
  );
};
const asked = (job: string): Delivery =>
  valueOf<Delivery>(world.call("workorder.delivery", { workOrder: job }));
/** "KDV hariç" picked at the top of the job. */
const vatOnTop = (job: string): void => {
  valueOf(
    world.call("workorder.change", { workOrder: job, vatIncluded: false })
  );
};
const balance = (): number =>
  rowOf(world.call("party.account:get", account.id)).balance as number;

// "KDV dahil" at the top of the job: one choice for its lines, the debt, the collection and the invoice; the three always
// come to the same kuruş.
describe("the VAT of a job, chosen once at its top", () => {
  it(
    "is in the prices or on top of them: 4.500 is 3.750 and 750, or 5.400",
    () => {
      const inside = order();
      setLabour(world, inside, { unitPrice: 45_000_000 });
      expect(asked(inside)).toMatchObject({
        isVatIncluded: true,
        amount: { net: 375_000, vat: 75_000, gross: 450_000 },
      });
      const first = deliver(world, inside, {
        invoice: true,
        payment: { amount: 450_000, method: "cash" },
      });
      expect(
        rowOf(world.call("billing.invoice:get", first.invoices[0] as string))
      ).toMatchObject({
        subtotal: 375_000,
        vat_total: 75_000,
        payable: 450_000,
        open_amount: 0,
      });
      expect(balance()).toBe(0);

      const onTop = order();
      setLabour(world, onTop, { unitPrice: 45_000_000 });
      vatOnTop(onTop);
      expect(asked(onTop)).toMatchObject({
        isVatIncluded: false,
        amount: { net: 450_000, vat: 90_000, gross: 540_000 },
      });
      const second = deliver(world, onTop, {
        invoice: true,
        payment: { amount: 540_000, method: "cash" },
      });
      expect(
        rowOf(world.call("billing.invoice:get", second.invoices[0] as string))
      ).toMatchObject({
        subtotal: 450_000,
        vat_total: 90_000,
        payable: 540_000,
        open_amount: 0,
      });
      expect(balance()).toBe(0);
      expect(asked(onTop).isVatIncluded).toBe(false);
    },
    SLOW
  );

  it(
    "takes each part's rate from its card; the window, the debt and the invoice agree to the kuruş",
    () => {
      let at = 0;
      let owed = 0;
      for (const prices of [
        [3_333_300, 1_999_900, 777_700],
        [100, 100, 100],
        [12_345_600, 9_876_500, 1_234_500],
        [99_999_900, 333_300, 666_600],
      ])
        for (const vatIncluded of [true, false]) {
          at += 1;
          const job = order();
          setLabour(world, job, { unitPrice: prices[0] as number });
          part(job, `A${at}`, 2000, prices[1] as number, 30_000);
          part(job, `B${at}`, 1000, prices[2] as number, 15_000);
          part(job, `C${at}`, 100, prices[1] as number);
          if (!vatIncluded) vatOnTop(job);
          const window = asked(job).amount;
          expect(window.net + window.vat).toBe(window.gross);
          expect(window.labour + window.part).toBe(window.net);
          // With the VAT in the prices the customer pays the Toplam that is under the job.
          expect(vatIncluded ? window.gross : window.net).toBe(window.before);
          const { invoices } = deliver(world, job, {
            invoice: true,
            dueOn: "2027-01-15",
          });
          expect(
            rowOf(world.call("billing.invoice:get", invoices[0] as string))
          ).toMatchObject({
            subtotal: window.net,
            vat_total: window.vat,
            payable: window.gross,
            open_amount: window.gross,
          });
          owed += window.gross;
          expect(balance()).toBe(owed);
        }
    },
    SLOW
  );

  it(
    "on top of the prices, says the same 7.740 on the job, the list, the slip, the account and the invoice",
    () => {
      // Another job of the customer's, older and still open: the payment is this one's.
      const older = order();
      setLabour(world, older, { unitPrice: 18_000_000 });
      const job = order();
      setLabour(world, job, { unitPrice: 15_000_000 });
      part(job, "BALATA", 2000, 11_500_000);
      part(job, "DISK", 2000, 19_000_000, 20_000);
      const { invoices } = deliver(world, job, {
        vatIncluded: false,
        invoice: true,
        payment: { amount: 774_000, method: "cash" },
      });
      // The page: its prices as typed, the VAT on top, and nothing left to collect of it.
      expect(
        valueOf(world.call("workorder.line.list", { workOrder: job }))
      ).toMatchObject({
        isVatIncluded: false,
        amount: { before: 645_000, vat: 129_000, gross: 774_000 },
        money: { received: 774_000, remaining: 0 },
      });
      expect(
        valueOf<{ rows: { id: string; total: number }[] }>(
          world.call("workorder.view.list", {})
        ).rows.find((row) => row.id === job)?.total
      ).toBe(774_000);
      for (const output of ["delivery-receipt", "work-order", "service-report"])
        expect(
          valueOf<{ html: string }>(
            world.call("outputs.render", { output, record: job })
          ).html,
          output
        ).toContain("7.740,00");
      const { rows, closing } = valueOf<{
        rows: { documentId: string; debit: number; credit: number }[];
        closing: number;
      }>(world.call("billing.statement", { account: account.id }));
      expect(rows.find((row) => row.documentId === job)?.debit).toBe(774_000);
      expect(rows.map((row) => row.credit)).toContain(774_000);
      expect(closing).toBe(180_000);
      expect(
        rowOf(world.call("billing.invoice:get", invoices[0] as string))
      ).toMatchObject({
        subtotal: 645_000,
        vat_total: 129_000,
        payable: 774_000,
        open_amount: 0,
      });
      // The older one, not paid for, still asks its own.
      expect(
        valueOf(world.call("workorder.line.list", { workOrder: older }))
      ).toMatchObject({
        isVatIncluded: true,
        money: { total: 180_000, received: 0, remaining: 180_000 },
      });
    },
    SLOW
  );

  it(
    "invoiced later, a job handed over without one comes to what the customer owes",
    () => {
      const job = order();
      setLabour(world, job, { unitPrice: 33_333_300 });
      part(job, "FLT", 1000, 1_234_500);
      deliver(world, job, { vatIncluded: false });
      const debt = balance();
      const [draft] = valueOf<string[]>(
        world.call("billing.invoice.fromWorkOrder", { workOrder: job })
      );
      expect(
        rowOf(world.call("billing.invoice:get", draft as string)).payable
      ).toBe(debt);
    },
    SLOW
  );
});
