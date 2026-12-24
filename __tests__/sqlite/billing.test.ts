import { createDataContext } from "@handijitcom/data/sqlite";
import { createCommercialDocumentService } from "@handijitcom/domain-commercial-document/sqlite";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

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

let world: TestWorld;
beforeEach(() => {
  world = createTestWorld({
    now: () => Date.parse("2026-11-12T09:00:00.000Z"),
  });
});
afterEach(() => {
  world.close();
});

type Page = { rows: Row[]; total: number };

/** A completed work order of an account with one line of this price (net of VAT, Price4). */
const completedOrder = (
  unitPrice = 1_000_000,
  coverage: object = {}
): { account: Row; order: Row } => {
  const account = save(world, "party.account", {
    name: "Mert Kaya",
    kind: "individual",
  });
  const type = save(world, "workorder.type", {
    code: `T${String(Math.random()).slice(2, 8)}`,
    name: "Onarım",
  });
  const order = save(world, "workorder.work-order", {
    type: type.id,
    account: account.id,
    ...coverage,
  });
  setLabour(world, order.id, { unitPrice, workDone: "Onarım" });
  deliver(world, order.id, { vatIncluded: false });
  return { account, order };
};
const draftOf = (order: string): Row => {
  const [draft] = valueOf<string[]>(
    world.call("billing.invoice.fromWorkOrder", { workOrder: order })
  );
  return rowOf(world.call("billing.invoice:get", draft as string));
};

describe("billing: the invoice names its work order, its object and its cards", () => {
  it(
    "writes the order's code and plate in the note and each card's code on its line",
    () => {
      const owner = save(world, "party.account", {
        name: "Mert Kaya",
        kind: "individual",
      });
      const car = save(world, "asset.type", { code: "arac", name: "Araç" });
      const object = save(world, "asset.object", {
        type: car.id,
        code: "34 ABC 123",
        name: "Fiat Doblo",
        status: "active",
        owner: owner.id,
      });
      const type = save(world, "workorder.type", {
        code: "ONR",
        name: "Onarım",
      });
      const order = save(world, "workorder.work-order", {
        type: type.id,
        account: owner.id,
        object: object.id,
      });
      const card = save(world, "catalog.product", {
        code: "YF-01",
        name: "Yağ filtresi",
        kind: "stock",
        unit: "adet",
        sale_price: 6_000_000,
        vat_rate: 2000,
      });
      valueOf(
        world.call("workorder.line.add", {
          workOrder: order.id,
          product: card.id,
          quantity: 10_000,
        })
      );
      setLabour(world, order.id, { unitPrice: 1_000_000, workDone: "İşçilik" });
      deliver(world, order.id, { vatIncluded: false });
      const draft = draftOf(order.id);
      expect(draft.note).toBe(
        `İş emri ${String(order.code)} · Cihaz: 34 ABC 123 (Fiat Doblo)`
      );
      expect(
        world.read(
          "SELECT item_code AS code FROM commercialdocument_line WHERE document_id = ? ORDER BY position",
          draft.id
        )
      ).toEqual([{ code: "YF-01" }, { code: null }]);
      // Its receipt names the invoice, the order and the object, and who signs.
      const [issued] = valueOf<{ id: string; number: string }[]>(
        world.call("billing.invoice.issue", {
          invoices: [{ id: draft.id, version: draft.version }],
        })
      );
      const taken = valueOf<{ id: string }>(
        world.call("billing.payment.collect", {
          invoice: draft.id,
          amount: 1_000,
          method: "card",
        })
      );
      const receipt = valueOf<{ html: string }>(
        world.call("outputs.render", {
          output: "receipt",
          record: taken.id,
          layout: "A5-landscape",
        })
      ).html;
      expect(receipt).toContain(
        `${String(issued?.number)} · İş emri ${String(order.code)} · 34 ABC 123`
      );
      expect(receipt).toContain("Ödeyen");
      expect(receipt).toContain("Tahsil eden");
    },
    SLOW
  );
});

describe("billing: invoice drafts and their issue", () => {
  it(
    "drafts a completed order once, keeps a draft's day and note, removes and brings it back",
    () => {
      const account = save(world, "party.account", {
        name: "Açık İş",
        kind: "individual",
      });
      const type = save(world, "workorder.type", {
        code: "ACIK",
        name: "Açık",
      });
      const open = save(world, "workorder.work-order", {
        type: type.id,
        account: account.id,
      });
      expect(
        refusalOf(
          world.call("billing.invoice.fromWorkOrder", { workOrder: open.id })
        )
      ).toMatchObject({ code: "WRONG_STATUS", reason: "notCompleted" });
      expect(
        refusalOf(
          world.call("billing.invoice.fromWorkOrder", {
            workOrder: "01a26e49-0000-7000-8000-000000000000",
          })
        )
      ).toMatchObject({ code: "NOT_FOUND", reason: "workOrderNotFound" });
      const { order } = completedOrder();
      const draft = draftOf(order.id);
      // 100,00 with 20 % VAT on top: 120,00.
      expect(draft).toMatchObject({ subtotal: 10_000, payable: 12_000 });
      expect(
        refusalOf(
          world.call("billing.invoice.fromWorkOrder", { workOrder: order.id })
        )
      ).toMatchObject({ code: "CONFLICT", reason: "invoiceExists" });
      const noted = save(world, "billing.invoice", {
        id: draft.id,
        version: draft.version,
        note: "Peşin",
        due_date: "2026-11-30",
      });
      expect(noted).toMatchObject({
        note: "Peşin",
        due_date: "2026-11-30",
        date: "2026-11-12",
      });
      const removed = rowOf(
        world.call("billing.invoice:remove", {
          id: noted.id,
          version: noted.version,
        })
      );
      expect(world.call<Page>("billing.invoice:list", {}).total).toBe(0);
      const back = rowOf(
        world.call("billing.invoice:restore", {
          id: noted.id,
          version: removed.version,
        })
      );
      expect(back.status).toBe("draft");
      expect(
        world.call<Page>("billing.invoice:list", {
          search: "mert",
          filters: { status: ["draft"], account: [back.account as string] },
        }).total
      ).toBe(1);
      expect(
        world.call<Page>("billing.invoice:list", {
          filters: { account: [back.account as string, account.id] },
        }).total
      ).toBe(1);
      const [issued] = valueOf<{ number: string }[]>(
        world.call("billing.invoice.issue", {
          invoices: [{ id: back.id, version: back.version }],
        })
      );
      expect(issued?.number).toBe("SFT2026000000001");
      // A final invoice is a document (ORTAK section 2): it no longer changes.
      const final = rowOf(world.call("billing.invoice:get", back.id));
      expect(
        refusalOf(
          world.call("billing.invoice:save", {
            id: final.id,
            version: final.version,
            note: "Sonradan",
          })
        ).code
      ).toBe("WRONG_STATUS");
    },
    SLOW
  );

  it(
    "opens no draft for a free revisit or a free order; splits an insured order to its insurer once",
    () => {
      const { order } = completedOrder(0);
      expect(
        valueOf(
          world.call("billing.invoice.fromWorkOrder", { workOrder: order.id })
        )
      ).toEqual([]);
      const revisit = valueOf<string>(
        world.call("workorder.freeRevisit.create", { source: order.id })
      );
      deliver(world, revisit, { vatIncluded: false });
      expect(
        valueOf(
          world.call("billing.invoice.fromWorkOrder", { workOrder: revisit })
        )
      ).toEqual([]);
      const insurer = save(world, "party.account", {
        name: "Sigorta",
        kind: "insurance",
      });
      const { order: insured } = completedOrder(1_000_000, {
        coverage_type: "insurance",
        payer: insurer.id,
      });
      // The insurer pays all of K (no deductible, no cap): one draft, its own.
      const [toInsurer] = valueOf<string[]>(
        world.call("billing.invoice.fromWorkOrder", { workOrder: insured.id })
      );
      expect(
        rowOf(world.call("billing.invoice:get", toInsurer as string))
      ).toMatchObject({ account: insurer.id, subtotal: 10_000 });
      expect(
        refusalOf(
          world.call("billing.invoice.fromWorkOrder", { workOrder: insured.id })
        )
      ).toMatchObject({ code: "CONFLICT", reason: "invoiceExists" });
    },
    SLOW
  );

  it(
    "issues only a sales invoice",
    () => {
      const account = save(world, "party.account", {
        name: "Sipariş",
        kind: "individual",
      });
      const db = writer(world);
      const service = createCommercialDocumentService(createDataContext(db));
      const bare = service.createDraft({
        type: "sales_invoice",
        date: "2026-11-12",
        lines: [{ description: "Parça", quantity: 10_000 as never }],
      });
      const order = service.createDraft({
        type: "sales_order",
        date: "2026-11-12",
        party: { name: account.name as string },
        lines: [{ description: "Parça", quantity: 10_000 as never }],
      });
      db.close();
      expect(
        refusalOf(
          world.call("billing.invoice.issue", {
            invoices: [{ id: order.id, version: order.version }],
          })
        )
      ).toMatchObject({ code: "WRONG_STATUS", reason: "notInvoice" });
      expect(refusalOf(world.call("billing.invoice:get", order.id)).code).toBe(
        "NOT_FOUND"
      );
      // An invoice made elsewhere, with no party and no work order.
      expect(rowOf(world.call("billing.invoice:get", bare.id))).toMatchObject({
        party_name: null,
        work_order: null,
      });
      expect(
        refusalOf(
          world.call("billing.invoice.issue", {
            invoices: [
              { id: "01a26e49-0000-7000-8000-000000000000", version: 1 },
            ],
          })
        )
      ).toMatchObject({ code: "NOT_FOUND", reason: "invoiceNotFound" });
    },
    SLOW
  );
});

describe("billing: collections", () => {
  it(
    "collects against an invoice, on an account and into a named till; refuses one without an account",
    () => {
      const { account, order } = completedOrder();
      const draft = draftOf(order.id);
      // ORTAK §17: the order's lines are the debt before any invoice; a collection closes it.
      const early = valueOf<{ id: string }>(
        world.call("billing.payment.collect", {
          invoice: draft.id,
          amount: 800,
          method: "card",
          description: "Kapora yerine",
        })
      );
      expect(early.id).toHaveLength(36);
      valueOf(
        world.call("billing.invoice.issue", {
          invoices: [{ id: draft.id, version: draft.version }],
        })
      );
      const till = world.read<{ id: string }>(
        "SELECT id FROM treasury_account WHERE kind = 'cash'"
      );
      expect(till).toHaveLength(1);
      valueOf(
        world.call("billing.payment.collect", {
          account: account.id,
          amount: 5_000,
          method: "wire_transfer",
          till: (till[0] as { id: string }).id,
        })
      );
      expect(rowOf(world.call("party.account:get", account.id)).balance).toBe(
        6_200
      );
      // The 120,00 of the work less the 8,00 and the 50,00 paid: the invoice's unpaid part.
      expect(
        rowOf(world.call("billing.invoice:get", draft.id)).open_amount
      ).toBe(6_200);
      // From the work order too: its customer's account, the rest of its debt.
      valueOf(
        world.call("billing.payment.collect", {
          workOrder: order.id,
          amount: 6_200,
          method: "cash",
        })
      );
      expect(rowOf(world.call("party.account:get", account.id)).balance).toBe(
        0
      );
      expect(
        rowOf(world.call("billing.invoice:get", draft.id)).open_amount
      ).toBe(0);
      expect(
        refusalOf(
          world.call("billing.payment.collect", { amount: 100, method: "cash" })
        )
      ).toMatchObject({ code: "INVALID", fields: ["account"] });
    },
    SLOW
  );
});

describe("billing: an invoice and a payment taken back", () => {
  /** An invoiced job of 120,00 TL paid in cash. */
  const paidOrder = () => {
    const { account, order } = completedOrder();
    const draft = draftOf(order.id);
    valueOf(
      world.call("billing.invoice.issue", {
        invoices: [{ id: draft.id, version: draft.version }],
      })
    );
    const payment = valueOf<{ id: string }>(
      world.call("billing.payment.collect", {
        workOrder: order.id,
        amount: 12_000,
        method: "cash",
      })
    );
    return { account, order, invoice: draft, payment };
  };
  const balanceOf = (account: string): unknown =>
    rowOf(world.call("party.account:get", account)).balance;
  const tillHolds = (): number =>
    world.read<{ sum: number }>(
      `SELECT COALESCE(SUM(m.amount), 0) AS sum FROM treasury_movement m
       JOIN treasury_account a ON a.id = m.account_id WHERE a.kind = 'cash'`
    )[0]?.sum ?? 0;
  const collections = () =>
    valueOf<Page>(world.call("workorder.view.collections", {})).rows;

  it(
    "cancels the invoice alone: the job, its debt and its payment stay, and it is invoiced again",
    () => {
      const { account, order, invoice } = paidOrder();
      const before = rowOf(world.call("workorder.work-order:get", order.id));
      valueOf(world.call("billing.invoice.cancel", { invoice: invoice.id }));
      expect(
        rowOf(world.call("billing.invoice:get", invoice.id))
      ).toMatchObject({ status: "cancelled", open_amount: null });
      expect(
        rowOf(world.call("workorder.work-order:get", order.id)).status
      ).toBe(before.status);
      expect(balanceOf(account.id)).toBe(0);
      expect(tillHolds()).toBe(12_000);
      expect(
        refusalOf(world.call("billing.invoice.cancel", { invoice: invoice.id }))
          .code
      ).toBe("CONFLICT");
      const again = draftOf(order.id);
      const [made] = valueOf<{ number: string }[]>(
        world.call("billing.invoice.issue", {
          invoices: [{ id: again.id, version: again.version }],
        })
      );
      expect(made?.number).not.toBe(
        rowOf(world.call("billing.invoice:get", invoice.id)).number
      );
      // Both stay in the list; the cancelled one is in no report.
      expect(
        (world.call("billing.invoice:list", {}) as Page).rows.map(
          ({ status }) => status
        )
      ).toHaveLength(2);
      expect(
        valueOf<{ rows: Row[] }>(
          world.call("dashboard.report.page", {
            id: "service.r26",
            request: { filters: {} },
          })
        ).rows
      ).toMatchObject([{ values: { invoiced: 12_000 } }]);
      expect(balanceOf(account.id)).toBe(0);
    },
    SLOW
  );

  it(
    "cancels a payment: out of the till, back on the customer's debt, the invoice unpaid",
    () => {
      const { account, invoice, payment } = paidOrder();
      valueOf(world.call("billing.payment.cancel", { payment: payment.id }));
      expect(balanceOf(account.id)).toBe(12_000);
      expect(tillHolds()).toBe(0);
      expect(
        rowOf(world.call("billing.invoice:get", invoice.id))
      ).toMatchObject({ open_amount: 12_000 });
      expect(collections()).toMatchObject([
        { id: payment.id, amount: 12_000, isCancelled: 1 },
      ]);
      expect(
        world.call("billing.payment.cancel", { payment: payment.id })
      ).toMatchObject({ ok: false });
      const reversal = world.read<{ id: string }>(
        "SELECT id FROM treasury_movement WHERE reversal_of IS NOT NULL"
      )[0] as { id: string };
      expect(
        world.call("billing.payment.cancel", { payment: reversal.id })
      ).toMatchObject({ ok: false });
    },
    SLOW
  );

  it(
    "cancels a payment of a closed till day by money out today; that day stays as counted",
    () => {
      const { account, payment } = paidOrder();
      valueOf(
        world.call("billing.cashSession.close", {
          session: valueOf<{ session: { id: string } }>(
            world.call("billing.cashSession.current", {})
          ).session.id,
          counted: 12_000,
        })
      );
      valueOf(world.call("billing.payment.cancel", { payment: payment.id }));
      expect(balanceOf(account.id)).toBe(12_000);
      expect(tillHolds()).toBe(0);
      expect(collections()).toMatchObject([{ id: payment.id, isCancelled: 1 }]);
    },
    SLOW
  );

  it(
    "counts a deposit in the day's collections beside what is collected (Bugünkü tahsilat)",
    () => {
      const { account, order } = completedOrder();
      const collected = () =>
        valueOf<{
          figures: { id: string; result: { rows: { values: object }[] } }[];
        }>(world.call("dashboard.tiles")).figures.find(
          ({ id }) => id === "billing.collected"
        )?.result.rows[0]?.values;
      valueOf(
        world.call("billing.deposit.take", {
          workOrder: order.id,
          amount: 4_000,
          method: "cash",
        })
      );
      expect(collected()).toEqual({ amount: 4_000 });
      valueOf(
        world.call("billing.payment.collect", {
          account: account.id,
          amount: 5_000,
          method: "cash",
        })
      );
      expect(collected()).toEqual({ amount: 9_000 });
    },
    SLOW
  );

  it(
    "gives a cancelled deposit's debt what the customer has over",
    () => {
      const { account, order } = completedOrder();
      const deposit = valueOf<{ id: string }>(
        world.call("billing.deposit.take", {
          workOrder: order.id,
          amount: 12_000,
          method: "card",
        })
      );
      valueOf(
        world.call("billing.payment.collect", {
          account: account.id,
          amount: 5_000,
          method: "cash",
        })
      );
      valueOf(world.call("billing.payment.cancel", { payment: deposit.id }));
      expect(balanceOf(account.id)).toBe(7_000);
      expect(
        valueOf<{ delivered: number }>(
          world.call("billing.account.state", { account: account.id })
        ).delivered
      ).toBe(7_000);
    },
    SLOW
  );

  it(
    "cancels a job opened again with its invoice, or leaves the invoice when told so",
    () => {
      const reopened = () => {
        const { account, order } = completedOrder(10_000);
        const [invoice] = valueOf<{ id: string }[]>(
          world.call("billing.invoice.issueWorkOrder", { workOrder: order.id })
        ) as [{ id: string }];
        const step = (transition: string, more: object = {}): unknown =>
          world.call("workorder.transition", {
            id: order.id,
            version: rowOf(world.call("workorder.work-order:get", order.id))
              .version,
            transition,
            reason: "Müşteri vazgeçti",
            ...more,
          });
        const statusOf = (): unknown =>
          rowOf(world.call("billing.invoice:get", invoice.id)).status;
        valueOf(step("reopen"));
        return { account, order, step, statusOf };
      };

      const both = reopened();
      const standing = both.statusOf();
      // Refused as a whole: the invoice is not taken back without the job.
      refusalOf(both.step("cancel", { cancelInvoices: true, version: 1 }));
      expect(both.statusOf()).toBe(standing);
      valueOf(both.step("cancel", { cancelInvoices: true }));
      expect(both.statusOf()).toBe("cancelled");
      expect(balanceOf(both.account.id)).toBe(0);
      expect(
        rowOf(world.call("workorder.work-order:get", both.order.id)).status
      ).toBe("cancelled");

      // An invoice dated ahead is taken back too, on its own day.
      const ahead = completedOrder(10_000);
      const later = draftOf(ahead.order.id);
      const dated = save(world, "billing.invoice", {
        id: later.id,
        version: later.version,
        date: "2026-11-20",
      });
      valueOf(
        world.call("billing.invoice.issue", {
          invoices: [{ id: dated.id, version: dated.version }],
        })
      );
      valueOf(world.call("billing.invoice.cancel", { invoice: later.id }));
      expect(rowOf(world.call("billing.invoice:get", later.id)).status).toBe(
        "cancelled"
      );

      // A draft is no invoice yet.
      const { order } = completedOrder(10_000);
      const draft = draftOf(order.id);
      const cancelJob = (): void => {
        for (const transition of ["reopen", "cancel"])
          valueOf(
            world.call("workorder.transition", {
              id: order.id,
              version: rowOf(world.call("workorder.work-order:get", order.id))
                .version,
              transition,
              reason: "Müşteri vazgeçti",
              cancelInvoices: true,
            })
          );
      };
      cancelJob();
      expect(rowOf(world.call("billing.invoice:get", draft.id)).status).toBe(
        "draft"
      );

      const left = reopened();
      valueOf(left.step("cancel"));
      expect(left.statusOf()).toBe(standing);
      expect(balanceOf(left.account.id)).toBe(0);
    },
    SLOW
  );

  it(
    "is made out to somebody else: the debt and the payment stay with the job's payer",
    () => {
      const { account, order, invoice } = paidOrder();
      const right = save(world, "party.account", {
        name: "Ayşe Demir",
        kind: "individual",
      });
      valueOf(world.call("billing.invoice.cancel", { invoice: invoice.id }));
      expect(
        valueOf(world.call("billing.invoice.payers", { workOrder: order.id }))
      ).toEqual([{ account: account.id, name: "Mert Kaya" }]);
      const [made] = valueOf<{ id: string }[]>(
        world.call("billing.invoice.issueWorkOrder", {
          workOrder: order.id,
          recipients: [{ payer: account.id, account: right.id }],
        })
      ) as [{ id: string }];
      const row = () => rowOf(world.call("billing.invoice:get", made.id));
      expect(row()).toMatchObject({
        account: right.id,
        payer: account.id,
        party_name: "Ayşe Demir",
        open_amount: 0,
      });
      expect(String(row().note)).toContain("İşin ödeyeni: Mert Kaya");
      expect(balanceOf(account.id)).toBe(0);
      expect(balanceOf(right.id)).toBe(0);
      // The job is invoiced: not once more to its payer.
      expect(
        refusalOf(
          world.call("billing.invoice.fromWorkOrder", { workOrder: order.id })
        ).code
      ).toBe("CONFLICT");
      // The paper says nothing of an account the recipient does not have.
      expect(
        valueOf<{ html: string }>(
          world.call("outputs.render", { output: "invoice", record: made.id })
        ).html
      ).not.toContain("Toplam borcunuz");
      // Unpaid again, it is asked of the payer.
      const payment = collections().find((each) => each.isCancelled !== 1);
      valueOf(world.call("billing.payment.cancel", { payment: payment?.id }));
      expect(balanceOf(account.id)).toBe(12_000);
      expect(balanceOf(right.id)).toBe(0);
      expect(
        valueOf<Page>(world.call("billing.invoice.unpaid", {})).rows
      ).toMatchObject([{ id: made.id, open_amount: 12_000 }]);
      valueOf(
        world.call("billing.payment.collect", {
          invoice: made.id,
          amount: 12_000,
          method: "cash",
        })
      );
      expect(balanceOf(account.id)).toBe(0);
      expect(balanceOf(right.id)).toBe(0);
    },
    SLOW
  );
});
