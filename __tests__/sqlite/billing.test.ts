import { createDataContext } from "@handijitcom/data/sqlite";
import { createCommercialDocumentService } from "@handijitcom/domain-commercial-document/sqlite";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  refusalOf,
  rowOf,
  save,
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
    stage_set: "standart",
  });
  const order = save(world, "workorder.work-order", {
    type: type.id,
    account: account.id,
    ...coverage,
  });
  valueOf(
    world.call("workorder.line.add", {
      workOrder: order.id,
      kind: "labour",
      description: "Onarım",
      quantity: 10_000,
      unitPrice,
      vatRate: 2000,
      discountRate: 1000,
    })
  );
  for (const transition of ["start", "complete"])
    valueOf(
      world.call("workorder.transition", {
        id: order.id,
        version: rowOf(world.call("workorder.work-order:get", order.id))
          .version,
        transition,
      })
    );
  return { account, order };
};
const draftOf = (order: string): Row => {
  const [draft] = valueOf<string[]>(
    world.call("billing.invoice.fromWorkOrder", { workOrder: order })
  );
  return rowOf(world.call("billing.invoice:get", draft as string));
};

describe("billing: the invoice names its work order, its object and its cards (E31)", () => {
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
        stage_set: "standart",
      });
      const order = save(world, "workorder.work-order", {
        type: type.id,
        account: owner.id,
        object: object.id,
      });
      const card = save(world, "catalog.product", {
        code: "YF-01",
        name: "Yağ filtresi",
        kind: "service",
        unit: "adet",
        sale_price: 6_000_000,
        vat_rate: 2000,
      });
      valueOf(
        world.call("workorder.line.add", {
          workOrder: order.id,
          kind: "service",
          product: card.id,
          quantity: 10_000,
        })
      );
      valueOf(
        world.call("workorder.line.add", {
          workOrder: order.id,
          kind: "labour",
          description: "İşçilik",
          quantity: 10_000,
          unitPrice: 1_000_000,
          vatRate: 2000,
        })
      );
      for (const transition of ["start", "complete"])
        valueOf(
          world.call("workorder.transition", {
            id: order.id,
            version: rowOf(world.call("workorder.work-order:get", order.id))
              .version,
            transition,
          })
        );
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
      // Its receipt names the invoice, the order and the object, and who signs (E30).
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
        stage_set: "standart",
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
      // 100,00 less 10 % is 90,00; with 20 % VAT 108,00.
      expect(draft).toMatchObject({ subtotal: 9_000, payable: 10_800 });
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
      for (const transition of ["start", "complete"])
        valueOf(
          world.call("workorder.transition", {
            id: revisit,
            version: rowOf(world.call("workorder.work-order:get", revisit))
              .version,
            transition,
          })
        );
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
      ).toMatchObject({ account: insurer.id, subtotal: 9_000 });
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
      // D40: the order's lines are the debt before any invoice; a collection closes it.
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
        5_000
      );
      // The 108,00 of the work less the 8,00 and the 50,00 paid: the invoice's unpaid part.
      expect(
        rowOf(world.call("billing.invoice:get", draft.id)).open_amount
      ).toBe(5_000);
      // From the work order too: its customer's account, the rest of its debt.
      valueOf(
        world.call("billing.payment.collect", {
          workOrder: order.id,
          amount: 5_000,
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
