import { SERVICE_MODULE_CODES } from "@handijitcom/engine-service-and-work-order";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { orderSetup, step } from "../support/parts";
import {
  deliver,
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

type Page = { rows: Row[]; total: number };
type Printed = { html: string; paper: string };
const MISSING = "01a26e49-0000-7000-8000-000000000000";

let world: TestWorld;
let type: Row;
let owner: Row;
beforeEach(() => {
  world = createTestWorld({
    now: () => Date.parse("2026-11-12T09:00:00.000Z"),
  });
  ({ type, account: owner } = orderSetup(world));
});
afterEach(() => {
  world.close();
});

/** An order of a customer with one labour line (K or D); completed unless told otherwise. */
const orderOf = (
  account: string,
  coverage: object = {},
  { complete = true } = {}
): Row => {
  const order = save(world, "workorder.work-order", {
    type: type.id,
    account,
    ...coverage,
  });
  setLabour(world, order.id, { unitPrice: 10_000_000, workDone: "Onarım" });
  if (complete) {
    deliver(world, order.id, { vatIncluded: false });
  }
  return rowOf(world.call("workorder.work-order:get", order.id));
};
const issue = (invoiceId: string): Row => {
  const draft = rowOf(world.call("billing.invoice:get", invoiceId));
  valueOf(
    world.call("billing.invoice.issue", {
      invoices: [{ id: draft.id, version: draft.version }],
    })
  );
  return rowOf(world.call("billing.invoice:get", invoiceId));
};

describe("billing: deposits, the till's session and the day end", () => {
  it(
    "takes a deposit on a work order, prints its receipt and closes the order's debt with it",
    () => {
      const cancelled = orderOf(owner.id, {}, { complete: false });
      step(world, cancelled.id, "cancel", "Müşteri vazgeçti");
      const take = (workOrder: string) =>
        world.call("billing.deposit.take", {
          workOrder,
          amount: 5_000,
          method: "cash",
          description: "Parça kaporası",
        });
      expect(refusalOf(take(cancelled.id))).toMatchObject({
        code: "WRONG_STATUS",
        reason: "cancelled",
      });
      const order = orderOf(owner.id, {}, { complete: false });
      const deposit = valueOf<{ id: string; number: string }>(take(order.id));
      valueOf(
        world.call("billing.deposit.take", {
          workOrder: order.id,
          amount: 1_000,
          method: "card",
        })
      );
      const receipt = valueOf<Printed>(
        world.call("outputs.render", { output: "receipt", record: deposit.id })
      );
      expect(receipt.html).toContain("Parça kaporası");
      // ORTAK §17: the order's line is its debt already; a deposit closes it at once (oldest
      // first).
      deliver(world, order.id, { vatIncluded: false });
      const [draftId] = valueOf<string[]>(
        world.call("billing.invoice.fromWorkOrder", { workOrder: order.id })
      );
      issue(draftId as string);
      valueOf(
        world.call("billing.payment.collect", {
          account: owner.id,
          amount: 1_000,
          method: "card",
        })
      );
      // R26: the order's deposits, none left over, the invoice and what of the work is unpaid
      // (its 1.200,00 less the deposits and the 10,00 card collection).
      expect(reportRows(world, "R26")).toEqual([
        expect.objectContaining({
          code: order.code,
          gross: 120_000,
          deposit: 6_000,
          unapplied: 0,
          invoiced: 120_000,
          remaining: 113_000,
        }),
      ]);
      // The invoice printed as its A4 view, ending with the customer's account.
      const invoice = valueOf<Printed>(
        world.call("outputs.render", { output: "invoice", record: draftId })
      ).html;
      expect(invoice).toContain("İşçilik");
      // It says its own work alone: the customer's account is on the statement.
      expect(invoice).not.toContain("borcunuz");
      const slip = valueOf<Printed>(
        world.call("outputs.render", {
          output: "delivery-receipt",
          record: order.id,
        })
      ).html;
      // Its deposits and the card collection are what was paid for the job.
      expect(slip).toContain(
        '<tr><td>Ödenen</td><td class="num">70,00 TL</td></tr>'
      );
      expect(slip).toContain(
        '<tr><td>Kalan</td><td class="num">1.130,00 TL</td></tr>'
      );
    },
    SLOW
  );

  it(
    "opens a till's session, counts it at the close, prints the report and sums the day",
    () => {
      expect(valueOf(world.call("billing.cashSession.current", {}))).toBeNull();
      expect(
        refusalOf(world.call("billing.cashSession.open", { till: MISSING }))
      ).toMatchObject({ code: "NOT_FOUND", reason: "tillNotFound" });
      const till = (
        world.call<Page>("billing.till:list", { search: "kas" }).rows[0] as Row
      ).id;
      // A count other than what the till holds asks why.
      expect(
        refusalOf(
          world.call("billing.cashSession.open", { till, openingCount: 50_000 })
        )
      ).toMatchObject({ code: "INVALID", reason: "openingDifference" });
      valueOf(
        world.call("billing.cashSession.open", {
          till,
          openingCount: 50_000,
          note: "Bozuk para eklendi",
        })
      );
      expect(
        world.read(
          "SELECT COUNT(*) AS n FROM data_journal WHERE op = 'event' AND reason = 'Bozuk para eklendi'"
        )
      ).toEqual([{ n: 1 }]);
      valueOf(
        world.call("billing.payment.collect", {
          account: owner.id,
          amount: 10_000,
          method: "cash",
          accept: ["over_debt"],
          till,
        })
      );
      // A card goes to the POS, never into the till's cash.
      valueOf(
        world.call("billing.payment.collect", {
          account: owner.id,
          amount: 7_000,
          method: "card",
          accept: ["over_debt"],
        })
      );
      const summary = valueOf<{ session: { id: string }; expected: number }>(
        world.call("billing.cashSession.current", { till })
      );
      expect(summary.expected).toBe(60_000);
      const office = save(world, "billing.till", {
        name: "Merkez kasa",
        code: "MRK",
      });
      const closed = valueOf<{ difference: number; status: string }>(
        world.call("billing.cashSession.close", {
          session: summary.session.id,
          counted: 59_000,
          note: "Bozuk para eksik",
          handoverTill: office.id,
        })
      );
      expect(closed).toMatchObject({ status: "closed", difference: -1_000 });
      const report = valueOf<Printed>(
        world.call("outputs.render", {
          output: "cash-close",
          record: summary.session.id,
          layout: "receipt-80",
        })
      );
      expect(report.paper).toBe("receipt-80");
      expect(report.html).toContain("Eksik 10,00 TL");
      expect(report.html).not.toContain("-10,00");
      // A closed day stays in the list its report is printed again from.
      expect(
        valueOf<unknown[]>(world.call("billing.cashSession.closed", {}))
      ).toEqual([
        {
          id: summary.session.id,
          date: "2026-11-12",
          account: expect.any(String) as string,
          counted: 59_000,
          difference: -1_000,
          removed: 0,
          isLast: 1,
        },
      ]);
      // Cash taken while the till is closed opens its session at what it holds: the next count
      // sees it once.
      valueOf(
        world.call("billing.payment.collect", {
          account: owner.id,
          amount: 5_000,
          method: "cash",
          accept: ["over_debt"],
        })
      );
      const current = valueOf<{
        session: { id: string; openingCount: number };
        expected: number;
      }>(world.call("billing.cashSession.current", {}));
      expect(current.session.openingCount).toBe(0);
      expect(current.expected).toBe(5_000);
      valueOf(
        world.call("billing.cashSession.close", {
          session: current.session.id,
          breakdown: [{ value: 5_000, count: 1 }],
        })
      );
      // Opened without a count: at what the till holds, no difference to explain.
      valueOf(world.call("billing.cashSession.open", {}));
      expect(
        valueOf<{ session: { openingCount: number } }>(
          world.call("billing.cashSession.current", {})
        ).session.openingCount
      ).toBe(5_000);
    },
    SLOW
  );
});

describe("billing: the payers' drafts, the period report and the Settings lists", () => {
  it(
    "drafts a job's invoice for each payer once and prints a fleet's period report",
    () => {
      const fleet = save(world, "party.account", {
        name: "Hızlı Lojistik",
        kind: "corporate",
      });
      const fleetOrder = orderOf(owner.id, {
        coverage_type: "fleet",
        payer: fleet.id,
        cap_amount: 60_000,
      });
      const ownOrder = orderOf(fleet.id);
      // The fleet's cap of the first order and the owner's rest of it, a draft for each payer.
      const drafts = (workOrder: unknown) =>
        valueOf<string[]>(
          world.call("billing.invoice.fromWorkOrder", { workOrder })
        ).map((draft) => {
          const { account, subtotal } = rowOf(
            world.call("billing.invoice:get", draft)
          );
          return [account, subtotal];
        });
      expect(drafts(fleetOrder.id)).toEqual(
        expect.arrayContaining([
          [fleet.id, 60_000],
          [owner.id, 40_000],
        ])
      );
      expect(drafts(ownOrder.id)).toEqual([[fleet.id, 100_000]]);
      expect(
        refusalOf(
          world.call("billing.invoice.fromWorkOrder", {
            workOrder: ownOrder.id,
          })
        )
      ).toMatchObject({ code: "CONFLICT", reason: "invoiceExists" });

      const params = { from: "2026-11-01", to: "2026-11-30" };
      const report = valueOf<Printed>(
        world.call("outputs.render", {
          output: "period-report",
          record: fleet.id,
          params,
        })
      );
      expect(report.paper).toBe("A4-landscape");
      // Without days it is every job there was, and the paper says from when to when.
      expect(
        valueOf<Printed>(
          world.call("outputs.render", {
            output: "period-report",
            record: fleet.id,
            params: {},
          })
        ).html
      ).toContain(fleetOrder.code as string);
      // It names the customer, never its id.
      expect(report.html).not.toContain(fleet.id);
      expect(report.html).toContain(fleetOrder.code as string);
      const excel = valueOf<{
        fileName: string;
        tables: { rows: unknown[] }[];
      }>(
        world.call("outputs.excel", {
          output: "period-report",
          record: fleet.id,
          params,
        })
      );
      expect(excel.fileName).toMatchObject({
        document: "Servis dökümü",
        detail: "2026-11-01-2026-11-30",
      });
      expect(excel.tables[0]?.rows.length).toBeGreaterThanOrEqual(2);
    },
    SLOW
  );

  it(
    "keeps the series and the tills of Settings",
    () => {
      const prefixes = () =>
        world
          .call<Page>("billing.series:list", {})
          .rows.map((row) => row.prefix);
      // The presets, the e-Fatura series among them (ORTAK §13).
      expect(prefixes()).toEqual(["EFT", "SFT", "SAS", "MKB"]);
      const series = save(world, "billing.series", {
        prefix: "FTR",
        name: "İkinci seri",
        document_type: "sales_invoice",
        is_default: false,
      });
      expect(series).toMatchObject({ is_active: true, is_default: false });
      expect(
        save(world, "billing.series", {
          id: series.id,
          version: series.version,
          name: "Şube serisi",
        }).name
      ).toBe("Şube serisi");
      expect(
        refusalOf(
          world.call("billing.series:save", {
            id: series.id,
            version: series.version + 1,
            document_type: "purchase_order",
          })
        )
      ).toMatchObject({ code: "INVALID", reason: "seriesTypeFixed" });
      const current = rowOf(world.call("billing.series:get", series.id));
      rowOf(
        world.call("billing.series:remove", {
          id: series.id,
          version: current.version,
        })
      );
      expect(prefixes()).not.toContain("FTR");
      expect(
        (world.call("billing.series:get", MISSING) as { ok: boolean }).ok
      ).toBe(false);

      const till = save(world, "billing.till", { name: "Atölye kasası" });
      expect(till).toMatchObject({ is_active: true, balance: 0, code: null });
      const renamed = save(world, "billing.till", {
        id: till.id,
        version: till.version,
        name: "Atölye",
        code: "ATL",
      });
      const passive = save(world, "billing.till", {
        id: till.id,
        version: renamed.version,
        is_active: false,
      });
      expect(passive.is_active).toBe(false);
      const active = save(world, "billing.till", {
        id: till.id,
        version: passive.version,
        is_active: true,
      });
      rowOf(
        world.call("billing.till:remove", {
          id: till.id,
          version: active.version,
        })
      );
      expect(rowOf(world.call("billing.till:get", till.id)).is_active).toBe(
        false
      );
      expect(world.call<Page>("billing.till:list", {}).total).toBe(2);
      expect(
        (world.call("billing.till:get", MISSING) as { ok: boolean }).ok
      ).toBe(false);
    },
    SLOW
  );
});

describe("outputs: merged pages and Excel files", () => {
  it(
    "merges one output's records, refuses mixed ones and an output without Excel",
    () => {
      const receipts = [10_000, 20_000].map(
        (amount) =>
          valueOf<{ id: string }>(
            world.call("billing.payment.collect", {
              account: owner.id,
              amount,
              method: "cash",
              accept: ["over_debt"],
            })
          ).id
      );
      const merged = valueOf<Printed>(
        world.call("outputs.merge", {
          items: receipts.map((record) => ({ output: "receipt", record })),
        })
      );
      expect(merged.paper).toBe("A5-landscape");
      expect(
        refusalOf(
          world.call("outputs.merge", {
            items: [
              { output: "receipt", record: receipts[0] },
              { output: "receipt", record: receipts[1], layout: "receipt-80" },
            ],
          })
        )
      ).toMatchObject({ code: "INVALID", reason: "MERGE_MIXED" });
      const order = orderOf(owner.id, {}, { complete: false });
      expect(
        refusalOf(
          world.call("outputs.merge", {
            items: [
              { output: "receipt", record: receipts[0] },
              { output: "work-order", record: order.id },
            ],
          })
        )
      ).toMatchObject({ reason: "MERGE_MIXED" });
      expect(
        refusalOf(
          world.call("outputs.excel", {
            output: "receipt",
            record: receipts[0],
          })
        )
      ).toMatchObject({ code: "INVALID", reason: "EXCEL_UNKNOWN" });
    },
    SLOW
  );
});

describe("work order summaries in other modules", () => {
  it(
    "shows a caller's and a parent account's open orders and an object's history",
    () => {
      const caller = save(world, "party.account", {
        name: "Can Arslan",
        kind: "individual",
        phone: "0532 111 22 33",
      });
      const car = save(world, "vehicle.profile", {
        plate: "34 can 34",
        owner: caller.id,
      });
      const open = save(world, "workorder.work-order", {
        type: type.id,
        account: caller.id,
        object: car.object,
      });
      const done = orderOf(caller.id);
      const [hit] = valueOf<
        {
          openWorkOrders: { id: string }[];
          lastVisit: { id: string } | null;
        }[]
      >(world.call("party.caller.lookup", { phone: "05321112233" }));
      expect(hit?.openWorkOrders.map((order) => order.id)).toEqual([open.id]);
      expect([open.id, done.id]).toContain(hit?.lastVisit?.id);
    },
    SLOW
  );
});

describe("work order summaries without the workorder module", () => {
  it(
    "answers no orders for a caller",
    () => {
      const bare = createTestWorld({
        modules: ["core", "party", "attachments", "asset", "vehicle", "shell"],
      });
      try {
        save(bare, "party.account", {
          name: "Can Arslan",
          kind: "individual",
          phone: "0532 111 22 33",
        });
        expect(
          valueOf(bare.call("party.caller.lookup", { phone: "05321112233" }))
        ).toEqual([
          expect.objectContaining({ openWorkOrders: [], lastVisit: null }),
        ]);
      } finally {
        bare.close();
      }
    },
    SLOW
  );
});

describe("what an invoice's paper says it is for", () => {
  // A device program's: a device may have no number.
  beforeEach(() => {
    world.close();
    world = createTestWorld({
      now: () => Date.parse("2026-11-12T09:00:00.000Z"),
      modules: SERVICE_MODULE_CODES.filter((code) => code !== "vehicle"),
    });
    ({ type, account: owner } = orderSetup(world));
  });
  const typed = (code: string, name: string): string =>
    save(world, "asset.object", {
      type: rowOf(
        world.call("asset.type:save", {
          code: `T${String(name.length)}${code}`,
          name: "Cihaz",
        })
      ).id,
      code,
      name,
      owner: owner.id,
    }).id;
  const invoiceOf = (object?: string): { job: Row; html: () => string } => {
    const job = save(world, "workorder.work-order", {
      type: type.id,
      account: owner.id,
      ...(object === undefined ? {} : { object }),
    });
    setLabour(world, job.id, { unitPrice: 1_000_000 });
    const [invoice] = deliver(world, job.id, { invoice: true }).invoices;
    // An invoice of an earlier version has no note.
    const file = writer(world);
    file
      .prepare(
        "UPDATE commercialdocument_document SET note = NULL WHERE id = ?"
      )
      .run(invoice as string);
    file.close();
    return {
      job,
      html: () =>
        valueOf<Printed>(
          world.call("outputs.render", {
            output: "invoice",
            record: invoice,
            params: {},
          })
        ).html,
    };
  };

  it(
    "is read from the job where an earlier version wrote no note",
    () => {
      const plain = invoiceOf();
      expect(plain.html()).toContain(plain.job.code as string);
      const file = writer(world);
      file
        .prepare(
          "UPDATE commercialdocument_document SET origin_type = NULL, origin_id = NULL"
        )
        .run();
      file.close();
      expect(plain.html()).not.toContain(plain.job.code as string);
      const named = invoiceOf(typed("SN-77", "Arçelik"));
      expect(named.html()).toContain(`SN-77 · ${named.job.code as string}`);
      const nameless = invoiceOf(typed("", "Bosch"));
      expect(nameless.html()).toContain(nameless.job.code as string);
      // A file's name is its customer's where the device has no number.
      expect(
        valueOf<{ fileName: { of: string } }>(
          world.call("outputs.render", {
            output: "work-order",
            record: nameless.job.id,
            params: {},
          })
        ).fileName.of
      ).toBe(rowOf(world.call("party.account:get", owner.id)).name);
    },
    SLOW
  );

  it(
    "is read from the job where its note does not name the device",
    () => {
      const job = save(world, "workorder.work-order", {
        type: type.id,
        account: owner.id,
        object: typed("", "Bosch"),
      });
      setLabour(world, job.id, { unitPrice: 1_000_000 });
      valueOf(
        world.call("workorder.change", {
          workOrder: job.id,
          discount: { rate: 1000 },
        })
      );
      const [invoice] = deliver(world, job.id, { invoice: true }).invoices;
      expect(
        valueOf<Printed>(
          world.call("outputs.render", {
            output: "invoice",
            record: invoice,
            params: {},
          })
        ).html
      ).toContain(job.code as string);
      expect(
        valueOf<{ before: object[] }>(
          world.call("billing.invoice.lines", { invoice })
        ).before.length
      ).toBeGreaterThan(1);
    },
    SLOW
  );

  it("covers no day of a customer who had no job", () => {
    expect(
      valueOf<Printed>(
        world.call("outputs.render", {
          output: "period-report",
          record: owner.id,
          params: {},
        })
      ).html
    ).toContain("12.11.2026");
  });
});

describe("an invoice", () => {
  it("is found by a plate typed without its spaces", () => {
    const car = save(world, "vehicle.profile", {
      plate: "34 ABC 123",
      owner: owner.id,
    }).object as string;
    const job = save(world, "workorder.work-order", {
      type: type.id,
      account: owner.id,
      object: car,
    });
    setLabour(world, job.id, { unitPrice: 1_000_000 });
    deliver(world, job.id, { invoice: true });
    expect(
      (world.call("billing.invoice:list", { search: "34abc123" }) as Page).total
    ).toBe(1);
  });
});

it("prints an invoice's note as it was typed, though it begins as the job's does", () => {
  const order = orderOf(owner.id);
  const [draft] = valueOf<string[]>(
    world.call("billing.invoice.fromWorkOrder", { workOrder: order.id })
  ) as [string];
  const { version } = rowOf(world.call("billing.invoice:get", draft));
  save(world, "billing.invoice", {
    id: draft,
    version,
    note: "İş emri teslim edilirken kontrol edildi",
  });
  expect(
    valueOf<Printed>(
      world.call("outputs.render", { output: "invoice", record: draft })
    ).html
  ).toContain("İş emri teslim edilirken kontrol edildi");
});
