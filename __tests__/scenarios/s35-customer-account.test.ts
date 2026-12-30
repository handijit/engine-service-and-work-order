import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { orderSetup, step } from "../support/parts";
import {
  deliver,
  refusalOf,
  rowOf,
  save,
  SLOW,
  valueOf,
} from "../support/world";
import type { Row } from "../support/world";

type Printed = { html: string };
type State = {
  balance: number;
  dueDate: string | null;
  overdueDays: number;
  oldestOpenDate: string | null;
  workshop: number;
  delivered: number;
  opening: number;
};
type Line = {
  document: string;
  documentId: string;
  label: string;
  debit: number;
  credit: number;
  balance: number;
  date: string;
};
type Statement = { opening: number; rows: Line[]; closing: number };
type Debtors = {
  rows: { account: string; balance: number; overdueDays: number }[];
  total: number;
};

const DAY = 86_400_000;
let now = Date.parse("2026-11-12T09:00:00.000Z");
let world: TestWorld;
let type: Row;
let customer: Row;
beforeEach(() => {
  now = Date.parse("2026-11-12T09:00:00.000Z");
  world = createTestWorld({ now: () => now });
  ({ type } = orderSetup(world));
  customer = save(world, "party.account", {
    name: "Kemal Aktaş",
    kind: "individual",
    phone: "0532 900 00 04",
    opening_balance: 50_000,
  });
});
afterEach(() => {
  world.close();
});

/** A part of no card at this price, the VAT in it (kuruş). */
const line = (order: string, gross: number, description = "Parça"): string =>
  valueOf<string>(
    world.call("workorder.line.add", {
      workOrder: order,
      description,
      quantity: 10_000,
      unitPrice: gross * 100,
    })
  );
const orderOf = (account: string, coverage: object = {}): Row =>
  save(world, "workorder.work-order", { type: type.id, account, ...coverage });
const stateOf = (account: string): State =>
  valueOf<State>(world.call("billing.account.state", { account }));
const statementOf = (account: string, range: object = {}): Statement =>
  valueOf<Statement>(world.call("billing.statement", { account, ...range }));
const balanceOf = (account: string): number =>
  rowOf(world.call("party.account:get", account)).balance as number;
const lineRef = (id: string) => {
  const found = world.read<{ version: number }>(
    "SELECT version FROM workorder_line WHERE id = ?",
    id
  )[0] as { version: number };
  return { id, version: found.version };
};

describe("S35: Güncel borç and the collection (ORTAK §17)", () => {
  it(
    "owes the lines from the moment they are added, never the invoice again, and pays the oldest first",
    () => {
      // The devir of the new customer: "Önceki borcu" 500,00.
      expect(stateOf(customer.id)).toMatchObject({
        balance: 50_000,
        opening: 50_000,
        workshop: 0,
        delivered: 0,
      });
      expect(rowOf(world.call("party.account:get", customer.id))).toMatchObject(
        { balance: 50_000, opening_balance: 50_000 }
      );
      const order = orderOf(customer.id);
      line(order.id, 90_000, "Fren bakımı");
      const extra = line(order.id, 30_000, "Silecek");
      expect(balanceOf(customer.id)).toBe(170_000);
      expect(stateOf(customer.id)).toMatchObject({ workshop: 120_000 });
      valueOf(world.call("workorder.line.remove", lineRef(extra)));
      expect(balanceOf(customer.id)).toBe(140_000);
      // 400,00 in cash: the oldest debt first, the devir.
      valueOf(
        world.call("billing.payment.collect", {
          account: customer.id,
          amount: 40_000,
          method: "cash",
        })
      );
      expect(stateOf(customer.id)).toMatchObject({
        balance: 100_000,
        opening: 10_000,
        workshop: 90_000,
      });
      // At the delivery: 900,00 of this job is unpaid; left on credit ten days, with its invoice.
      expect(
        valueOf(world.call("workorder.delivery", { workOrder: order.id }))
      ).toMatchObject({
        money: {
          total: 90_000,
          received: 0,
          remaining: 90_000,
          balance: 100_000,
        },
        dueOn: null,
      });
      const delivered = deliver(world, order.id, {
        dueOn: "2026-11-22",
        invoice: true,
      });
      // The invoice is a document of the work: the debt does not change.
      expect(balanceOf(customer.id)).toBe(100_000);
      const invoice = rowOf(
        world.call("billing.invoice:get", delivered.invoices[0] as string)
      );
      expect(invoice.open_amount).toBe(90_000);
      expect(delivered.status).toBe("closed");
      expect(stateOf(customer.id)).toMatchObject({
        delivered: 90_000,
        workshop: 0,
        dueDate: "2026-11-22",
        overdueDays: 0,
      });
      const slip = valueOf<Printed>(
        world.call("outputs.render", delivered.prints[0])
      ).html;
      // The job's own 900,00 alone; the devir and what was paid of it are on the statement.
      const job = valueOf<Printed>(
        world.call("outputs.render", {
          output: "work-order",
          record: order.id,
        })
      ).html;
      for (const paper of [slip, job]) {
        // Nothing was paid of it: the total is not said again as what is left.
        expect(paper).toMatch(/>Toplam<\/td><td class="num">900,00 TL</);
        expect(paper).not.toContain("<td>Kalan</td>");
        expect(paper).not.toContain("borcunuz");
      }
      // Eleven days later: one day overdue, among the debtors and Bugün's receivables.
      now += 11 * DAY;
      expect(stateOf(customer.id)).toMatchObject({ overdueDays: 1 });
      const debtors = valueOf<Debtors>(world.call("billing.debtors", {}));
      expect(debtors.rows).toEqual([
        expect.objectContaining({
          account: customer.id,
          name: "Kemal Aktaş",
          balance: 100_000,
          overdueDays: 1,
          dueDate: "2026-11-22",
          oldestOpenDate: "2026-11-12",
        }),
      ]);
      expect(
        valueOf(
          world.call("billing.debtors", {
            search: "kemal",
            overdueOnly: true,
            offset: 0,
            limit: 10,
          })
        )
      ).toMatchObject({ total: 1 });
      expect(
        valueOf<Debtors>(world.call("billing.debtors", { search: " " })).total
      ).toBe(1);
      expect(valueOf(world.call("billing.receivables", {}))).toEqual({
        count: 1,
        amount: 100_000,
        overdue: { count: 1, amount: 100_000 },
      });
      // The statement: the devir, the work order with its invoice, the collection as it was paid.
      const statement = statementOf(customer.id);
      expect(
        statement.rows.map((row) => [
          row.document,
          row.label,
          row.debit,
          row.credit,
          row.balance,
        ])
      ).toEqual([
        ["opening", "Devir", 50_000, 0, 50_000],
        [
          "workOrder",
          `İş emri ${String(order.code)} · Fatura ${String(rowOf(world.call("billing.invoice:get", invoice.id)).number)}`,
          90_000,
          0,
          140_000,
        ],
        [
          "collection",
          expect.stringMatching(/^Tahsilat · Nakit · \S+$/u),
          0,
          40_000,
          100_000,
        ],
      ]);
      expect(statement.closing).toBe(100_000);
      // A range: the balance before it is carried in.
      expect(
        statementOf(customer.id, { from: "2026-11-13", to: "2026-12-31" })
      ).toMatchObject({ opening: 100_000, rows: [], closing: 100_000 });
      expect(
        refusalOf(
          world.call("billing.statement", {
            account: customer.id,
            from: "2026-12-01",
            to: "2026-11-01",
          })
        )
      ).toMatchObject({ code: "INVALID", reason: "periodDays" });
      // Printed and written to Excel for a range, or from the start.
      const printed = valueOf<Printed>(
        world.call("outputs.render", {
          output: "account-statement",
          record: customer.id,
          params: { from: "2026-11-01", to: "2026-11-30" },
        })
      ).html;
      expect(printed).toContain("Kalan borç");
      expect(printed).toContain("1.000,00 TL borçlu");
      expect(printed).toContain("01.11.2026 – 30.11.2026");
      // A range has what came before it; the last line says what is owed.
      expect(printed).toContain("Devreden");
      expect(printed).toMatch(
        /Toplam borcunuz<\/td><td class="num">1\.000,00 TL/u
      );
      expect(
        valueOf<Printed>(
          world.call("outputs.render", {
            output: "account-statement",
            record: customer.id,
            params: { from: "2026-11-01" },
          })
        ).html
      ).toContain("01.11.2026 – 23.11.2026");
      expect(
        valueOf<Printed>(
          world.call("outputs.render", {
            output: "account-statement",
            record: customer.id,
            params: { to: "2026-11-30" },
          })
        ).html
      ).toContain("… – 30.11.2026");
      expect(
        valueOf<Printed>(
          world.call("outputs.render", {
            output: "account-statement",
            record: customer.id,
          })
        ).html
      ).toMatch(/Başlangıçtan bugüne(?![\s\S]*Devreden)/u);
      const excel = valueOf<{
        fileName: unknown;
        tables: { rows: unknown[][] }[];
      }>(
        world.call("outputs.excel", {
          output: "account-statement",
          record: customer.id,
        })
      );
      expect(excel.fileName).toEqual({
        of: "Kemal Aktaş",
        document: "Hesap dökümü",
        detail: "2026-11-23",
      });
      // Every movement: nothing is carried into it.
      expect(excel.tables[0]?.rows[0]?.[1]).toBe("Devir");
      expect(excel.tables[0]?.rows.at(-1)?.at(-1)).toBe(1_000);
      expect(
        valueOf<{ fileName: unknown }>(
          world.call("outputs.excel", {
            output: "account-statement",
            record: customer.id,
            params: { from: "2026-11-01", to: "2026-11-30" },
          })
        ).fileName
      ).toMatchObject({ detail: "2026-11-01-2026-11-30" });
      expect(
        refusalOf(
          world.call("outputs.excel", {
            output: "account-statement",
            record: "01a26e49-0000-7000-8000-000000000000",
          })
        )
      ).toMatchObject({ code: "NOT_FOUND", reason: "accountNotFound" });
      // The invoice says its own work alone.
      const printedInvoice = valueOf<Printed>(
        world.call("outputs.render", { output: "invoice", record: invoice.id })
      ).html;
      expect(printedInvoice).not.toContain("borcunuz");
      // Paid in full from the work order: the account is closed.
      valueOf(
        world.call("billing.payment.collect", {
          workOrder: order.id,
          amount: 100_000,
          method: "wire_transfer",
        })
      );
      expect(stateOf(customer.id)).toMatchObject({
        balance: 0,
        dueDate: null,
        overdueDays: 0,
      });
      expect(
        valueOf<Debtors>(world.call("billing.debtors", undefined)).total
      ).toBe(0);
      expect(
        rowOf(world.call("billing.invoice:get", invoice.id)).open_amount
      ).toBe(0);
      // A second job invoiced: each job names its own invoice.
      const second = orderOf(customer.id);
      line(second.id, 12_000);
      const [next] = deliver(world, second.id, { invoice: true }).invoices;
      expect(
        statementOf(customer.id)
          .rows.filter((row) => row.document === "workOrder")
          .map((row) => row.label.split(" · Fatura ")[1])
      ).toEqual(
        [invoice.id, next as string].map(
          (id) => rowOf(world.call("billing.invoice:get", id)).number
        )
      );
    },
    SLOW
  );

  it(
    "follows the payer, the customer, a removed line, a cancel and a removed order",
    () => {
      const fleet = save(world, "party.account", {
        name: "Kaya Lojistik",
        kind: "fleet",
      });
      const other = save(world, "party.account", {
        name: "Merve Koç",
        kind: "individual",
      });
      const order = orderOf(customer.id);
      const first = line(order.id, 60_000);
      line(order.id, 12_000);
      expect(stateOf(customer.id).workshop).toBe(72_000);
      // The fleet pays the covered lines: the debt moves to it.
      save(world, "workorder.work-order", {
        id: order.id,
        version: rowOf(world.call("workorder.work-order:get", order.id))
          .version,
        coverage_type: "fleet",
        payer: fleet.id,
      });
      expect(balanceOf(fleet.id)).toBe(72_000);
      expect(balanceOf(customer.id)).toBe(50_000);
      // The record's coverage fields too: back to paid by the customer.
      save(world, "workorder.work-order", {
        id: order.id,
        version: rowOf(world.call("workorder.work-order:get", order.id))
          .version,
        coverage_type: "paid",
        payer: null,
      });
      expect(balanceOf(fleet.id)).toBe(0);
      expect(balanceOf(customer.id)).toBe(122_000);
      // Another customer: the work's debt goes with it.
      save(world, "workorder.work-order", {
        id: order.id,
        version: rowOf(world.call("workorder.work-order:get", order.id))
          .version,
        account: other.id,
      });
      expect(balanceOf(other.id)).toBe(72_000);
      expect(balanceOf(customer.id)).toBe(50_000);
      // A removed line, then a cancel: nothing is owed for it.
      valueOf(world.call("workorder.line.remove", lineRef(first)));
      expect(balanceOf(other.id)).toBe(12_000);
      step(world, order.id, "cancel", "Vazgeçti");
      expect(balanceOf(other.id)).toBe(0);
      // A field job not begun, removed with its lines, takes its debt along.
      const removed = save(world, "workorder.work-order", {
        type: save(world, "workorder.type", {
          code: "SAHA",
          name: "Saha",
          flow: "field",
        }).id,
        account: other.id,
      });
      line(removed.id, 24_000);
      expect(balanceOf(other.id)).toBe(24_000);
      valueOf(
        world.call("workorder.work-order:remove", {
          id: removed.id,
          version: rowOf(world.call("workorder.work-order:get", removed.id))
            .version,
        })
      );
      expect(balanceOf(other.id)).toBe(0);
      // A customer without a phone: the statement prints a dash.
      expect(
        valueOf<Printed>(
          world.call("outputs.render", {
            output: "account-statement",
            record: other.id,
          })
        ).html
      ).toContain("Merve Koç");
      // A fleet that pays for its own order owes both parts once.
      const own = orderOf(fleet.id, {
        coverage_type: "fleet",
        payer: fleet.id,
        cap_amount: 5_000,
      });
      line(own.id, 12_000);
      expect(balanceOf(fleet.id)).toBe(12_000);
    },
    SLOW
  );

  it(
    "keeps the devir's day and takes it off at 0",
    () => {
      // "Önceki borcu" changed later keeps its first day; 0 takes it off.
      now += 3 * DAY;
      const card = rowOf(world.call("party.account:get", customer.id));
      save(world, "party.account", {
        id: customer.id,
        version: card.version,
        opening_balance: 70_000,
      });
      expect(
        statementOf(customer.id).rows.find((row) => row.document === "opening")
      ).toMatchObject({ date: "2026-11-12", debit: 70_000 });
      save(world, "party.account", {
        id: customer.id,
        version: rowOf(world.call("party.account:get", customer.id)).version,
        opening_balance: null,
      });
      expect(stateOf(customer.id).opening).toBe(0);
      expect(
        refusalOf(
          world.call("billing.account.state", {
            account: "01a26e49-0000-7000-8000-000000000000",
          })
        )
      ).toMatchObject({ code: "NOT_FOUND" });
      expect(
        refusalOf(
          world.call("billing.payment.collect", {
            workOrder: "01a26e49-0000-7000-8000-000000000000",
            amount: 100,
            method: "cash",
          })
        )
      ).toMatchObject({ code: "NOT_FOUND" });
    },
    SLOW
  );

  it(
    "sums every debtor, more than one page of them",
    () => {
      for (let index = 0; index < 2000; index += 1)
        save(world, "party.account", {
          name: `Borçlu ${String(index)}`,
          kind: "individual",
          opening_balance: 100,
        });
      // The devir of the customer above, and 2,000 debts more.
      expect(valueOf(world.call("billing.receivables", {}))).toMatchObject({
        count: 2001,
        amount: 50_000 + 2000 * 100,
      });
    },
    SLOW
  );
});
