import {
  auditPartyMerge,
  findPartyReferences,
} from "@handijitcom/domain-party/testing";
import { serviceTexts } from "@handijitcom/engine-service-and-work-order";
import { SERVICE_SAMPLE_SCRIPT } from "@handijitcom/engine-service-and-work-order/sqlite";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { orderSetup } from "../support/parts";
import { createServiceWorld } from "../../lib/sqlite/world";
import type { ServiceWorld } from "../../lib/sqlite/world";
import {
  deliver,
  refusalOf,
  rowOf,
  save,
  setLabour,
  SLOW,
  valueOf,
} from "../support/world";

let world: TestWorld;
let engine: ServiceWorld;
beforeEach(() => {
  world = createTestWorld({
    sector: {
      sample: SERVICE_SAMPLE_SCRIPT,
      operations: (opened) => {
        // The same services over the open file, as the host makes them.
        engine = createServiceWorld(opened, {
          isModuleOn: () => true,
          term: (key) => key,
          texts: serviceTexts({}, (key) => key),
          timeZone: "Europe/Istanbul",
          stylesheet: "",
          defaultFlow: "workshop",
          clockShift: () => 0,
        });
        return {};
      },
    },
  });
});
afterEach(() => {
  world.close();
});

const DOCUMENT = "the record the money, the paper or the row came from";
/** Columns whose name could be a card's and never is, each with why. */
const EXEMPT = {
  "access_scope_assignment.value_id": "a user's scope; the programs have none",
  "billingschedule_accrual.source_id": DOCUMENT,
  "billingschedule_charge.base_id": DOCUMENT,
  "billingschedule_due_override.source_id": DOCUMENT,
  "billingschedule_plan.source_id": DOCUMENT,
  "billingschedule_schedule.source_id": "the contract it is the fee of",
  "commercialdocument_document.origin_id": DOCUMENT,
  "commercialdocument_line.origin_id": DOCUMENT,
  "print_job.source_id": "the printer's history: what was printed then",
  "scheduling_allocation.owner_id": "the appointment that takes the slot",
  "service_recall.source_id": "a maintenance plan or a kept set",
  "service_request.converted_id": "the job or the quote it became",
  "service_request.related_id": "never written",
  "stock_reservation.source_id": "a work order's own reservation",
  "treasury_account.owner_id": "a staff member's own till",
  "treasury_deposit.source_id": DOCUMENT,
  "treasury_expected_receipt.source_id": DOCUMENT,
  "treasury_movement.source_id": DOCUMENT,
  "vehicle_damage_mark.source_id": "the job it was seen on",
  "workflow_transition.subject_id": "a work order",
};

/**
 * Every row of the file but the journal's and the ledger's own (it is only added to), without the
 * row's version and its last change. `reminder_item`, a computer's own inbox that is made anew from
 * the reminders and is not journaled, is never written by this engine.
 */
const rowsOfFile = (): Record<string, unknown[]> => {
  const { db } = engine.engine.context;
  const names = db
    .prepare(
      `SELECT name FROM pragma_table_list WHERE schema = 'main' AND type = 'table'
         AND name NOT LIKE 'sqlite~_%' ESCAPE '~' AND name NOT LIKE 'data~_%' ESCAPE '~'
         AND name NOT IN ('party_movement', 'party_allocation', 'party_item_due', 'reminder_item') ORDER BY name`
    )
    .all() as { name: string }[];
  return Object.fromEntries(
    names.map(({ name }) => [
      name,
      (db.prepare(`SELECT * FROM "${name}"`).all() as object[])
        .map((row) =>
          JSON.stringify({ ...row, version: undefined, updated_at: undefined })
        )
        .sort(),
    ])
  );
};

/** Undoes a trial. */
class Undo extends Error {}

describe("two cards of one customer", () => {
  // Every table of the chain: a package missing in `world.ts`, or a new column that names a
  // card, fails here. A column that never names one is exempt, with the reason (ORTAK §17).
  it(
    "moves every column that names a card",
    () => {
      const { checked, problems } = auditPartyMerge({
        data: engine.engine.context.data,
        party: engine.services.party,
        exempt: EXEMPT,
      });
      expect(problems).toEqual([]);
      expect(checked.length).toBeGreaterThan(20);
    },
    SLOW
  );

  // The same columns, each with a row of its own: taking the merge back leaves the file as it was.
  // A mover that does not write what it moved to the journal fails here.
  it(
    "gives every row back to its card when the merge is taken back",
    () => {
      const { data } = engine.engine.context;
      const { party } = engine.services;
      const lost: string[] = [];
      let tried = 0;
      auditPartyMerge({
        data,
        exempt: EXEMPT,
        party: {
          accounts: party.accounts,
          contacts: {
            ...party.contacts,
            merge: (input) => {
              const before = rowsOfFile();
              const answer = party.contacts.merge(input);
              try {
                data.transaction(() => {
                  party.contacts.unmerge({ mergeId: input.mergeId });
                  const after = rowsOfFile();
                  tried += 1;
                  for (const table of Object.keys(before))
                    if (String(before[table]) !== String(after[table]))
                      lost.push(table);
                  throw new Undo();
                });
              } catch (error) {
                if (!(error instanceof Undo)) lost.push(String(error));
              }
              return answer;
            },
          },
        },
      });
      expect(lost).toEqual([]);
      expect(tried).toBeGreaterThan(20);
    },
    SLOW
  );

  const card = (name: string, more: object = {}) =>
    save(world, "party.account", { name, kind: "individual", ...more });
  const balanceOf = (account: string): number =>
    valueOf<{ balance: number }>(
      world.call("billing.account.state", { account })
    ).balance;
  const find = (query: object) =>
    valueOf<{ id: string; reasons: string[] }[]>(
      world.call("party.duplicates.find", query)
    );

  it(
    "names the customers with the phone or the tax number being typed, never the card itself or a staff member",
    () => {
      const veli = card("Veli Can", { phone: "0532 111 22 33" });
      const firm = card("Can Otomotiv", {
        kind: "corporate",
        tax_number: "1234567890",
      });
      valueOf(
        world.call("personnel.staff.create", {
          name: "Usta Can",
          title: "Usta",
          phone: "0533 111 22 33",
          hiredOn: "2026-11-01",
          salary: 3_000_000,
          isPlanned: false,
        })
      );
      expect(find({ phone: "0532 111 22 33" })).toMatchObject([
        { id: veli.id, name: "Veli Can", phone: "+905321112233" },
      ]);
      expect(find({ taxNumber: "1234567890" })).toMatchObject([
        { id: firm.id },
      ]);
      expect(find({ phone: "0532 111 22 33", exclude: veli.id })).toEqual([]);
      expect(find({ phone: "0533 111 22 33" })).toEqual([]);
      expect(find({ phone: "0555 000 00 00" })).toEqual([]);
      expect(find({ name: "Veli Can" })).toMatchObject([{ id: veli.id }]);
    },
    SLOW
  );

  it(
    "leaves one card with both cards' vehicles, jobs, debt and payments",
    () => {
      const keep = card("Veli Can", { opening_balance: 10_000 });
      const gone = card("Veli C.", { opening_balance: 5_000 });
      const contact = String(gone["contact_id"]);
      const { type } = orderSetup(world);
      const kind = save(world, "asset.type", { code: "arac", name: "Araç" });
      const car = save(world, "asset.object", {
        type: kind.id,
        code: "34 VC 001",
        name: "Fiat Doblo",
        status: "active",
        owner: gone.id,
      });
      const order = save(world, "workorder.work-order", {
        type: type.id,
        account: gone.id,
        object: car.id,
      });
      setLabour(world, order.id, { unitPrice: 1_000_000, workDone: "Bakım" });
      valueOf(
        world.call("billing.deposit.take", {
          workOrder: order.id,
          amount: 4_000,
          method: "cash",
        })
      );
      const before = balanceOf(keep.id) + balanceOf(gone.id);
      const { version } = rowOf(world.call("party.account:get", gone.id));
      expect(
        valueOf(
          world.call("party.duplicates.merge", {
            keep: keep.id,
            merge: gone.id,
            version,
          })
        )
      ).toMatchObject({ id: keep.id, name: "Veli Can" });

      expect(balanceOf(keep.id)).toBe(before);
      expect(world.call("party.account:get", gone.id)).toMatchObject({
        ok: false,
      });
      expect(rowOf(world.call("asset.object:get", car.id))["owner"]).toBe(
        keep.id
      );
      expect(
        rowOf(world.call("workorder.work-order:get", order.id))["account"]
      ).toBe(keep.id);
      for (const id of [gone.id, contact])
        expect(findPartyReferences(engine.engine.context.db, id)).toEqual([]);

      // The job goes on under the card that stays: its debt follows its lines.
      setLabour(world, order.id, { unitPrice: 2_000_000 });
      expect(balanceOf(keep.id)).toBe(before + 10_000);
      expect(
        valueOf<{ journal: { ok: boolean } }>(
          world.call("transfer.integrity", {})
        ).journal.ok
      ).toBe(true);
    },
    SLOW
  );

  const merge = (keep: string, gone: string) =>
    valueOf(
      world.call("party.duplicates.merge", {
        keep,
        merge: gone,
        version: rowOf(world.call("party.account:get", gone)).version,
      })
    );
  const merged = (account: string) =>
    valueOf<{ id: string; name: string } | null>(
      world.call("party.duplicates.merged", { account })
    );

  it(
    "opens the card that went again, both with their own jobs, papers, debt and payments",
    () => {
      valueOf(world.call("sample.load"));
      // The two customers of the sample with the most work.
      const [keep, gone] = world
        .read<{ id: string }>(
          `SELECT customer_account_id AS id FROM workorder_work_order WHERE deleted_at IS NULL
            GROUP BY customer_account_id ORDER BY COUNT(*) DESC, customer_account_id LIMIT 2`
        )
        .map(({ id }) => id) as [string, string];
      const { name } = rowOf(world.call("party.account:get", gone));
      const pages = () =>
        [keep, gone].map((account) => [
          valueOf(world.call("billing.account.state", { account })),
          valueOf<{ rows: { date: string; balance: number }[] }>(
            world.call("billing.statement", {
              account,
              from: "2000-01-01",
              to: "2100-01-01",
            })
          ).rows.map(({ date, balance }) => [date, balance]),
        ]);
      const before = { file: rowsOfFile(), pages: pages() };
      merge(keep, gone);
      expect(rowsOfFile()).not.toEqual(before.file);
      const went = merged(keep) as { id: string; name: string };
      expect(went.name).toBe(name);
      expect(
        valueOf(world.call("party.duplicates.unmerge", { merge: went.id }))
      ).toMatchObject({ id: gone, name });
      expect(merged(keep)).toBeNull();
      expect(rowsOfFile()).toEqual(before.file);
      expect(pages()).toEqual(before.pages);
      expect(
        valueOf<{ journal: { ok: boolean } }>(
          world.call("transfer.integrity", {})
        ).journal.ok
      ).toBe(true);
    },
    SLOW
  );

  it(
    "adds the two cards' previous debts, keeps the sum when the card is saved, and gives each its own back",
    () => {
      const keep = card("Veli Can", { opening_balance: 50_000 });
      const gone = card("Veli C.", { opening_balance: 30_000 });
      const read = (id: string) => rowOf(world.call("party.account:get", id));
      const debts = (id: string) => {
        const { balance, opening_balance: opening } = read(id);
        return { balance, opening };
      };
      const whole = { balance: 80_000, opening: 80_000 };
      merge(keep.id, gone.id);
      expect(debts(keep.id)).toEqual(whole);
      const { rows } = valueOf<{
        rows: { document: string; debit: number; balance: number }[];
      }>(
        world.call("billing.statement", {
          account: keep.id,
          from: "2000-01-01",
          to: "2100-01-01",
        })
      );
      expect(rows.map(({ debit }) => debit).sort()).toEqual([30_000, 50_000]);
      expect(rows.every(({ document }) => document === "opening")).toBe(true);
      expect(
        valueOf(world.call("billing.account.state", { account: keep.id }))
      ).toMatchObject({ balance: 80_000, opening: 80_000 });

      const went = merged(keep.id) as { id: string };
      valueOf(world.call("party.duplicates.unmerge", { merge: went.id }));
      expect(debts(keep.id)).toEqual({ balance: 50_000, opening: 50_000 });
      expect(debts(gone.id)).toEqual({ balance: 30_000, opening: 30_000 });

      merge(keep.id, gone.id);
      // The edit form sends the amount it showed; the ledger is not written for it.
      const { id, version, name, kind } = read(keep.id);
      save(world, "party.account", {
        id,
        version,
        name,
        kind,
        opening_balance: read(keep.id)["opening_balance"],
      });
      expect(debts(keep.id)).toEqual(whole);
      valueOf(world.call("party.duplicates.unmerge", { merge: went.id }));
      expect(debts(keep.id)).toEqual({ balance: 50_000, opening: 50_000 });
      expect(debts(gone.id)).toEqual({ balance: 30_000, opening: 30_000 });

      // Deleted after a merge, the customer goes with both.
      merge(keep.id, gone.id);
      const asked = { type: "account", id: keep.id };
      const { token } = valueOf<{ token: string }>(
        world.call("records.removal.read", asked)
      );
      valueOf(world.call("records.removal.run", { ...asked, token }));
      expect(
        world.read(
          "SELECT id FROM party_movement WHERE account_id IN (?, ?)",
          keep.id,
          gone.id
        )
      ).toEqual([]);
    },
    SLOW
  );

  it(
    "keeps a job of two payers whole when they become one: its debt, its payments, its payment day and its papers",
    () => {
      const keep = card("Veli Can");
      const gone = card("Güven Sigorta", { kind: "corporate" });
      const { type } = orderSetup(world);
      const { id: order } = save(world, "workorder.work-order", {
        type: type.id,
        account: keep.id,
        coverage_type: "insurance",
        payer: gone.id,
        deductible: 30_000,
      });
      setLabour(world, order, { unitPrice: 10_000_000, workDone: "Kaporta" });
      const pay = (amount: number) =>
        valueOf(
          world.call("billing.payment.collect", {
            workOrder: order,
            amount,
            method: "cash",
            ownFirst: true,
          })
        );
      const job = () => {
        const { vatIncluded, dueOn } = valueOf<{
          vatIncluded: { due: number };
          dueOn: string | null;
        }>(world.call("workorder.delivery", { workOrder: order }));
        return { due: vatIncluded.due, dueOn };
      };
      const state = (account: string) => {
        const { balance, workshop } = valueOf<{
          balance: number;
          workshop: number;
        }>(world.call("billing.account.state", { account }));
        return { balance, workshop };
      };
      const apart = () => {
        expect(job().due).toBe(20_000);
        expect(state(keep.id)).toEqual({ balance: 20_000, workshop: 20_000 });
        expect(state(gone.id)).toEqual({ balance: 70_000, workshop: 70_000 });
      };
      pay(10_000);
      apart();

      merge(keep.id, gone.id);
      const went = merged(keep.id) as { id: string };
      const whole = { balance: 90_000, workshop: 90_000 };
      expect(job().due).toBe(90_000);
      expect(state(keep.id)).toEqual(whole);
      const slip = valueOf<{ html: string }>(
        world.call("outputs.render", { output: "work-order", record: order })
      ).html;
      expect(slip).toContain("900,00 TL borçlu");
      expect(slip).toContain("1.000,00 TL");
      // Saved with nothing changed: the ledger is not written, so the merge still comes back.
      setLabour(world, order, { workDone: "Kaporta onarımı" });
      expect(state(keep.id)).toEqual(whole);
      valueOf(world.call("party.duplicates.unmerge", { merge: went.id }));
      apart();

      merge(keep.id, gone.id);
      // More than the first part is taken for the job itself: it closes both parts.
      pay(50_000);
      expect(job().due).toBe(40_000);
      setLabour(world, order, { unitPrice: 12_000_000 });
      expect(job().due).toBe(60_000);
      expect(state(keep.id)).toEqual({ balance: 60_000, workshop: 60_000 });
      expect(
        refusalOf(world.call("party.duplicates.unmerge", { merge: went.id }))
          .code
      ).toBe("BLOCKED");
    },
    SLOW
  );

  it(
    "delivers a job of two payers that became one on credit, both parts due on the day, its invoices paid oldest first",
    () => {
      const keep = card("Veli Can");
      const gone = card("Güven Sigorta", { kind: "corporate" });
      const { type } = orderSetup(world);
      const { id: order } = save(world, "workorder.work-order", {
        type: type.id,
        account: keep.id,
        coverage_type: "insurance",
        payer: gone.id,
        deductible: 30_000,
      });
      setLabour(world, order, { unitPrice: 10_000_000, workDone: "Kaporta" });
      merge(keep.id, gone.id);
      const { version } = valueOf<{ version: number }>(
        world.call("workorder.delivery", { workOrder: order })
      );
      const { invoices } = valueOf<{ invoices: string[] }>(
        world.call("workorder.deliver", {
          workOrder: order,
          version,
          dueOn: "2099-01-31",
          invoice: true,
        })
      );
      expect(
        world.read<{ day: string }>(
          "SELECT due_on AS day FROM party_item_due WHERE deleted_at IS NULL"
        )
      ).toEqual([{ day: "2099-01-31" }, { day: "2099-01-31" }]);
      const open = () =>
        invoices
          .map(
            (id) =>
              rowOf(world.call("billing.invoice:get", id))[
                "open_amount"
              ] as number
          )
          .sort((a, b) => a - b);
      expect(open()).toEqual([30_000, 70_000]);
      valueOf(
        world.call("billing.payment.collect", {
          account: keep.id,
          amount: 30_000,
          method: "cash",
        })
      );
      expect(open().reduce((sum, amount) => sum + amount, 0)).toBe(70_000);
      for (const record of invoices)
        expect(
          valueOf<{ html: string }>(
            world.call("outputs.render", { output: "invoice", record })
          ).html
        ).toMatch(/Toplam borcunuz[^]{0,80}700,00 TL borçlu/);
      // The later invoice cancelled, the other one asks for what is still owed, up to its own amount.
      const [first, second] = invoices as [string, string];
      const amountOf = (id: string, field: string) =>
        rowOf(world.call("billing.invoice:get", id))[field] as number;
      valueOf(world.call("billing.invoice.cancel", { invoice: second }));
      expect(amountOf(second, "open_amount")).toBeFalsy();
      expect(amountOf(first, "open_amount")).toBeGreaterThan(0);
    },
    SLOW
  );

  /** A delivered job of 1.000,00 TL that a customer (300,00) and an insurer (700,00) pay; its invoices. */
  const insuredJob = ({ deductible = 30_000, first = 10_000_000 } = {}) => {
    const keep = card("Veli Can").id;
    const gone = card("Güven Sigorta", { kind: "corporate" }).id;
    const { id: order } = save(world, "workorder.work-order", {
      type: orderSetup(world).type.id,
      account: keep,
      coverage_type: "insurance",
      payer: gone,
      deductible,
    });
    setLabour(world, order, { unitPrice: first, workDone: "Kaporta" });
    if (first !== 10_000_000)
      setLabour(world, order, { unitPrice: 10_000_000 });
    const invoices = deliver(world, order, { invoice: true }).invoices;
    const of = (account: string): string =>
      invoices.find(
        (id) =>
          rowOf(world.call("billing.invoice:get", id))["account"] === account
      ) as string;
    return { keep, gone, order, own: of(keep), insurers: of(gone) };
  };
  const cancel = (invoice: string) =>
    valueOf(world.call("billing.invoice.cancel", { invoice }));
  const issue = (workOrder: string) =>
    world.call("billing.invoice.issueWorkOrder", { workOrder, recipients: [] });
  const payersOf = (workOrder: string) =>
    valueOf<{ account: string }[]>(
      world.call("billing.invoice.payers", { workOrder })
    ).map(({ account }) => account);

  it.each([
    ["the customer's", "own", 30_000],
    ["the insurer's", "insurers", 70_000],
  ] as const)(
    "invoices %s part of a job whose payers became one, once, the other part's invoice standing",
    (_name, part, amount) => {
      const job = insuredJob();
      cancel(job[part]);
      merge(job.keep, job.gone);
      expect(payersOf(job.order)).toEqual([job.keep]);
      const [made, ...more] = valueOf<{ id: string }[]>(issue(job.order));
      expect(more).toEqual([]);
      expect(
        rowOf(world.call("billing.invoice:get", String(made?.id)))["payable"]
      ).toBe(amount);
      expect(payersOf(job.order)).toEqual([]);
      expect(refusalOf(issue(job.order))).toMatchObject({
        code: "CONFLICT",
        reason: "invoiceExists",
      });
    },
    SLOW
  );

  it.each([
    ["the customer's", "own", "insurers", 30_000, 70_000],
    ["the insurer's", "insurers", "own", 70_000, 30_000],
  ] as const)(
    "tells what is unpaid of an invoice from its own part, %s paid and the other's not invoiced",
    (_name, part, other, amount, rest) => {
      const job = insuredJob();
      const account = part === "own" ? job.keep : job.gone;
      cancel(job[other]);
      const openOf = (invoice: string) =>
        rowOf(world.call("billing.invoice:get", invoice))["open_amount"];
      const unpaid = () =>
        valueOf<{ rows: { id: string }[] }>(
          world.call("billing.invoice.unpaid", {})
        ).rows.map(({ id }) => id);
      const collect = (from: string, sum: number) =>
        valueOf(
          world.call("billing.payment.collect", {
            account: from,
            amount: sum,
            method: "cash",
          })
        );
      // The other part is paid first: this one is owed whole, before the merge and after it.
      collect(part === "own" ? job.gone : job.keep, rest);
      merge(job.keep, job.gone);
      expect(openOf(job[part])).toBe(amount);
      const went = merged(job.keep) as { id: string };
      valueOf(world.call("party.duplicates.unmerge", { merge: went.id }));
      expect(openOf(job[part])).toBe(amount);

      // Paid itself, nothing of it is open, whatever is owed for the other.
      collect(account, amount);
      merge(job.keep, job.gone);
      expect(openOf(job[part])).toBe(0);
      expect(unpaid()).toEqual([]);
    },
    SLOW
  );

  it.each(["own", "insurers"] as const)(
    "tells what is unpaid of an invoice whose own part is paid and the other owed (%s)",
    (part) => {
      const job = insuredJob();
      cancel(job[part === "own" ? "insurers" : "own"]);
      valueOf(
        world.call("billing.payment.collect", {
          account: part === "own" ? job.keep : job.gone,
          amount: part === "own" ? 30_000 : 70_000,
          method: "cash",
        })
      );
      merge(job.keep, job.gone);
      const open = (id: string) =>
        rowOf(world.call("billing.invoice:get", id))["open_amount"];
      expect(open(job[part])).toBe(0);
      const [made] = valueOf<{ id: string }[]>(issue(job.order));
      expect(open(job[part])).toBe(0);
      expect(open(String(made?.id))).toBe(part === "own" ? 70_000 : 30_000);
    },
    SLOW
  );

  it(
    "keeps a paid part's invoice paid when the job changed after its payers became one",
    () => {
      const job = insuredJob();
      cancel(job.insurers);
      valueOf(
        world.call("billing.payment.collect", {
          account: job.keep,
          amount: 30_000,
          method: "cash",
        })
      );
      merge(job.keep, job.gone);
      valueOf(
        world.call("workorder.transition", {
          id: job.order,
          version: rowOf(world.call("workorder.work-order:get", job.order))
            .version,
          transition: "reopen",
          reason: "Eksik iş",
        })
      );
      setLabour(world, job.order, { unitPrice: 12_000_000 });
      deliver(world, job.order);
      const open = (id: string) =>
        rowOf(world.call("billing.invoice:get", id))["open_amount"];
      expect(open(job.own)).toBe(0);
      const [made] = valueOf<{ id: string }[]>(issue(job.order));
      expect(open(job.own)).toBe(0);
      expect(open(String(made?.id))).toBe(90_000);
    },
    SLOW
  );

  const reopen = (order: string): void => {
    valueOf(
      world.call("workorder.transition", {
        id: order,
        version: rowOf(world.call("workorder.work-order:get", order)).version,
        transition: "reopen",
        reason: "Eksik iş",
      })
    );
  };

  it(
    "tells the parts by their invoices once the shares changed after the merge, the older paid first",
    () => {
      const job = insuredJob();
      cancel(job.own);
      cancel(job.insurers);
      merge(job.keep, job.gone);
      reopen(job.order);
      save(world, "workorder.work-order", {
        id: job.order,
        version: rowOf(world.call("workorder.work-order:get", job.order))
          .version,
        deductible: 50_000,
      });
      // The debts are still the 300,00 and the 700,00 of the merge; the parts are 500,00 each.
      deliver(world, job.order);
      const made = valueOf<{ id: string }[]>(issue(job.order));
      const open = () =>
        made.map(
          ({ id }) =>
            rowOf(world.call("billing.invoice:get", id))["open_amount"]
        );
      expect(open()).toEqual([50_000, 50_000]);
      valueOf(
        world.call("billing.payment.collect", {
          account: job.keep,
          amount: 50_000,
          method: "cash",
        })
      );
      expect(open()).toEqual([0, 50_000]);
    },
    SLOW
  );

  it(
    "puts only the part still owed on credit",
    () => {
      const job = insuredJob();
      valueOf(
        world.call("billing.payment.collect", {
          account: job.keep,
          amount: 30_000,
          method: "cash",
        })
      );
      merge(job.keep, job.gone);
      reopen(job.order);
      deliver(world, job.order, { dueOn: "2099-01-31" });
      expect(
        world.read(
          "SELECT m.amount AS amount FROM party_item_due d JOIN party_movement m ON m.id = d.movement_id WHERE d.due_on = '2099-01-31' AND d.deleted_at IS NULL"
        )
      ).toEqual([{ amount: 70_000 }]);
    },
    SLOW
  );

  it(
    "invoices nothing more of a job invoiced whole before an insurer took a part and became the customer",
    () => {
      const keep = card("Veli Can").id;
      const gone = card("Güven Sigorta", { kind: "corporate" }).id;
      const { id: order } = save(world, "workorder.work-order", {
        type: orderSetup(world).type.id,
        account: keep,
      });
      setLabour(world, order, { unitPrice: 10_000_000, workDone: "Kaporta" });
      const [whole] = deliver(world, order, { invoice: true }).invoices;
      reopen(order);
      save(world, "workorder.work-order", {
        id: order,
        version: rowOf(world.call("workorder.work-order:get", order)).version,
        coverage_type: "insurance",
        payer: gone,
        // The insurer pays 700,00 at most: the customer's part is what is over it.
        cap_amount: 70_000,
      });
      deliver(world, order);
      merge(keep, gone);
      expect(payersOf(order)).toEqual([]);
      const open = (id: string) =>
        rowOf(world.call("billing.invoice:get", id))["open_amount"];
      expect(open(String(whole))).toBe(100_000);
      cancel(String(whole));
      const made = valueOf<{ id: string; payable: number }[]>(issue(order));
      expect(made.map(({ id }) => open(id)).toSorted()).toEqual([
        30_000, 70_000,
      ]);
    },
    SLOW
  );

  // Whose half a debt is cannot be told from its amount, nor from which was written first.
  it.each([
    ["insurers", "customer", "together"],
    ["insurers", "customer", "insurer's later"],
    ["insurers", "insurer", "together"],
    ["insurers", "insurer", "insurer's later"],
    ["own", "customer", "together"],
    ["own", "customer", "insurer's later"],
    ["own", "insurer", "together"],
    ["own", "insurer", "insurer's later"],
  ] as const)(
    "tells two equal halves apart: %s invoiced, the %s's card stays, the debts written %s",
    (part, stays, written) => {
      const job = insuredJob({
        deductible: 50_000,
        first: written === "together" ? 10_000_000 : 8_000_000,
      });
      const other = part === "own" ? "insurers" : "own";
      const [mine, theirs] =
        part === "own" ? [job.keep, job.gone] : [job.gone, job.keep];
      cancel(job[other]);
      const [keep, gone] =
        stays === "customer" ? [job.keep, job.gone] : [job.gone, job.keep];
      const open = (id: string) =>
        rowOf(world.call("billing.invoice:get", id))["open_amount"];
      const pay = (account: string) =>
        valueOf(
          world.call("billing.payment.collect", {
            account,
            amount: 50_000,
            method: "cash",
          })
        );
      const balances = () => [balanceOf(mine), balanceOf(theirs)];

      // The other half paid: this invoice is still owed whole.
      pay(theirs);
      merge(keep, gone);
      expect(open(job[part])).toBe(50_000);
      const went = merged(keep) as { id: string };
      const back = () =>
        world.call("party.duplicates.unmerge", { merge: went.id });
      valueOf(back());
      expect(balances()).toEqual([50_000, 0]);
      expect(open(job[part])).toBe(50_000);

      // Merged once more, into a third card, each half is still its own.
      merge(keep, gone);
      const third = card("Üçüncü Kart").id;
      merge(third, keep);
      expect(open(job[part])).toBe(50_000);
      const last = merged(third) as { id: string };
      valueOf(world.call("party.duplicates.unmerge", { merge: last.id }));
      expect(open(job[part])).toBe(50_000);

      const [made, ...more] = valueOf<{ id: string }[]>(issue(job.order));
      expect(more).toEqual([]);
      const second = String(made?.id);
      expect(open(job[part])).toBe(50_000);
      expect(open(second)).toBe(0);
      expect(refusalOf(issue(job.order)).reason).toBe("invoiceExists");
      pay(keep);
      expect([open(job[part]), open(second)]).toEqual([0, 0]);
      // An invoice and a payment written since: whose they are nobody can tell.
      expect(refusalOf(back()).code).toBe("BLOCKED");
    },
    SLOW
  );

  it(
    "never invoices a job for more than it comes to",
    () => {
      const job = insuredJob();
      cancel(job.own);
      valueOf(
        world.call("workorder.transition", {
          id: job.order,
          version: rowOf(world.call("workorder.work-order:get", job.order))
            .version,
          transition: "reopen",
          reason: "Muafiyet yanlış",
        })
      );
      // The customer now pays 500,00, the insurer's invoice still says 700,00.
      const { version } = rowOf(
        world.call("workorder.work-order:get", job.order)
      );
      save(world, "workorder.work-order", {
        id: job.order,
        version,
        deductible: 50_000,
      });
      deliver(world, job.order);
      expect(refusalOf(issue(job.order))).toMatchObject({
        code: "CONFLICT",
        reason: "invoiceOverJob",
      });
      cancel(job.insurers);
      expect(valueOf<unknown[]>(issue(job.order))).toHaveLength(2);
    },
    SLOW
  );

  it(
    "deletes a customer whose job was owed in two parts with both, and nothing points at them",
    () => {
      const job = insuredJob();
      merge(job.keep, job.gone);
      const asked = { type: "account", id: job.keep };
      const { token } = valueOf<{ token: string }>(
        world.call("records.removal.read", asked)
      );
      valueOf(world.call("records.removal.run", { ...asked, token }));
      for (const table of [
        "party_movement WHERE account_id IN (?, ?)",
        "party_balance WHERE account_id IN (?, ?) AND debit <> credit",
        "workorder_work_order WHERE customer_account_id IN (?, ?)",
      ])
        expect(
          world.read(`SELECT 1 FROM ${table}`, job.keep, job.gone)
        ).toEqual([]);
      expect(world.read("PRAGMA foreign_key_check")).toEqual([]);
      expect(
        valueOf<{ journal: { ok: boolean } }>(
          world.call("transfer.integrity", {})
        ).journal.ok
      ).toBe(true);
    },
    SLOW
  );

  it(
    "does not take a merge back once the card that stayed has a new record, and says why",
    () => {
      const [keep, gone] = [card("Veli Can"), card("Veli C.")];
      merge(keep.id, gone.id);
      const went = merged(keep.id) as { id: string };
      save(world, "workorder.work-order", {
        type: orderSetup(world).type.id,
        account: keep.id,
      });
      const answer = world.call("party.duplicates.unmerge", { merge: went.id });
      expect(refusalOf(answer).code).toBe("BLOCKED");
      expect((answer as { message: string }).message).toContain(
        "Birleştirmeden sonra yeni kayıt yazıldı"
      );
    },
    SLOW
  );

  /** Two cards, each with a car whose maintenance is due; the cards and each car's reminders. */
  const dueCars = () => {
    const kind = save(world, "asset.type", { code: "arac", name: "Araç" }).id;
    const cards = ["Veli Can", "Veli C."].map((name, index) => {
      const { id } = card(name);
      const object = save(world, "asset.object", {
        type: kind,
        code: `34 VC 00${String(index + 1)}`,
        name: "Fiat Doblo",
        status: "active",
        owner: id,
      }).id;
      save(world, "asset.plan", {
        object,
        name: "Yağ değişimi",
        interval_unit: "month",
        interval_every: 12,
        start_on: "2020-01-01",
        reminder_days: 15,
      });
      return id;
    }) as [string, string];
    const reminders = () =>
      (
        world.call("recall.recall:list", {}) as {
          rows: {
            id: string;
            version: number;
            customer: string;
            status: string;
          }[];
        }
      ).rows;
    const told = () =>
      reminders()
        .map(({ customer, status }) => `${customer}: ${status}`)
        .sort();
    return { cards, reminders, told };
  };

  it(
    "takes a merge back after the nightly scan, each card with its own reminders, a dismissed one still dismissed",
    () => {
      const { cards, reminders, told } = dueCars();
      const [keep, gone] = cards;
      merge(keep, gone);
      const went = merged(keep) as { id: string };
      expect(valueOf(world.call("recall.scan"))).toEqual({ added: 2 });
      expect(told()).toEqual(["Veli Can: listed", "Veli Can: listed"]);
      valueOf(world.call("party.duplicates.unmerge", { merge: went.id }));
      expect(told()).toEqual(["Veli C.: listed", "Veli Can: listed"]);
      expect(valueOf(world.call("recall.scan"))).toEqual({ added: 0 });

      const own = reminders().find(({ customer }) => customer === "Veli C.");
      save(world, "recall.recall", {
        id: own?.id,
        version: own?.version,
        status: "dismissed",
      });
      merge(keep, gone);
      valueOf(world.call("recall.scan"));
      valueOf(world.call("party.duplicates.unmerge", { merge: went.id }));
      expect(told()).toEqual(["Veli C.: dismissed", "Veli Can: listed"]);
    },
    SLOW
  );

  it(
    "does not take a merge back once a reminder the scan listed since was called",
    () => {
      const { cards, reminders } = dueCars();
      merge(...cards);
      const went = merged(cards[0]) as { id: string };
      valueOf(world.call("recall.scan"));
      const [row] = reminders();
      valueOf(
        world.call("recall.markInvited", { id: row?.id, version: row?.version })
      );
      expect(
        refusalOf(world.call("party.duplicates.unmerge", { merge: went.id }))
          .code
      ).toBe("BLOCKED");
    },
    SLOW
  );

  it(
    "offers nothing for a merge the journal does not tell of, nor once the customer was deleted",
    () => {
      const [keep, gone] = [card("Veli Can"), card("Veli C.")];
      expect(merged(keep.id)).toBeNull();
      merge(keep.id, gone.id);
      const went = merged(keep.id) as { id: string };
      const { journal } = engine.engine.context.data;
      // An earlier version's merge: the map names it, the journal has no event of it.
      const { read } = journal;
      journal.read = (query) => read(query).filter(({ op }) => op !== "event");
      expect(merged(keep.id)).toBeNull();
      journal.read = read;

      const asked = { type: "account", id: keep.id };
      const { token } = valueOf<{ token: string }>(
        world.call("records.removal.read", asked)
      );
      valueOf(world.call("records.removal.run", { ...asked, token }));
      expect(
        world.call("party.duplicates.merged", { account: keep.id })
      ).toMatchObject({ ok: false });
      expect(
        world.call("party.duplicates.unmerge", { merge: went.id })
      ).toMatchObject({ ok: false });
      expect(world.call("party.account:get", gone.id)).toMatchObject({
        ok: false,
      });
    },
    SLOW
  );

  it("asks for two different cards, the one that goes as it was read", () => {
    const keep = card("Veli Can");
    const gone = card("Veli C.");
    const merge = (input: object) =>
      refusalOf(
        world.call("party.duplicates.merge", {
          keep: keep.id,
          merge: gone.id,
          version: gone.version,
          ...input,
        })
      );
    expect(merge({ merge: keep.id })).toMatchObject({
      code: "INVALID",
      reason: "mergeSameCard",
      fields: ["merge"],
    });
    save(world, "party.account", {
      id: gone.id,
      version: gone.version,
      name: "Veli Ca.",
    });
    expect(merge({}).code).toBe("VERSION_CONFLICT");
  });
});
