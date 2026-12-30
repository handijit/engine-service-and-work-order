import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { partLine } from "../support/parts";
import {
  deliver,
  refusalOf,
  save,
  setLabour,
  SLOW,
  valueOf,
} from "../support/world";
import type { Row } from "../support/world";

let world: TestWorld;
let now: string;
let ali: Row;
beforeEach(() => {
  now = "2026-11-12T09:00:00.000Z";
  world = createTestWorld({ now: () => Date.parse(now) });
  ali = save(world, "party.account", { name: "Ali Can", kind: "individual" });
});
afterEach(() => {
  world.close();
});

type Before = {
  account: string;
  amount: number;
  date: string;
  description: string;
};
const charge = (more: object = {}): string =>
  valueOf(
    world.call("party.charge", {
      account: ali.id,
      amount: 50_000,
      date: "2026-11-10",
      description: "Eski çekici ücreti",
      ...more,
    })
  );
const change = (id: string, more: object = {}) =>
  world.call("party.charge.change", {
    charge: id,
    amount: 50_000,
    date: "2026-11-10",
    description: "Eski çekici ücreti",
    ...more,
  });
const pay = (amount: number): void => {
  valueOf(
    world.call("billing.payment.collect", {
      account: ali.id,
      amount,
      method: "cash",
    })
  );
};
const statement = (account = ali.id) =>
  valueOf<{ rows: Record<string, unknown>[] }>(
    world.call("billing.statement", { account })
  ).rows;
const balance = (id = ali.id): number =>
  valueOf<{ balance: number }>(
    world.call("billing.account.state", { account: id })
  ).balance;
type Figures = {
  id: string;
  overdue: number;
  turnover: number;
  codes: string[];
  lastJob: { work: string | null; day: string; total: number | null } | null;
  lastPayment: { day: string; amount: number } | null;
};
const seen = (id = ali.id): Figures =>
  valueOf<{ rows: Figures[] }>(world.call("party.accounts.view", { id }))
    .rows[0] as Figures;

describe("a debt written by hand", () => {
  it(
    "is one row of the statement and owed like any other, and is nobody's turnover, money or VAT",
    () => {
      const id = charge();
      expect(balance()).toBe(50_000);
      expect(statement()).toEqual([
        expect.objectContaining({
          document: "charge",
          documentId: id,
          type: "Borç",
          description: "Eski çekici ücreti",
          date: "2026-11-10",
          debit: 50_000,
          credit: 0,
          balance: 50_000,
        }),
      ]);
      const debtors = valueOf<{ rows: { account: string; balance: number }[] }>(
        world.call("billing.debtors", {})
      ).rows;
      expect(debtors).toEqual([
        expect.objectContaining({ account: ali.id, balance: 50_000 }),
      ]);
      expect(seen()).toMatchObject({ turnover: 0, lastJob: null, overdue: 0 });
      expect(valueOf(world.call("billing.cash.balances", {}))).toEqual({
        cash: 0,
        bank: 0,
        pos: 0,
      });
      for (const table of [
        "commercialdocument_document",
        "stock_movement",
        "treasury_movement",
      ])
        expect(
          world.read<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`)[0]?.n
        ).toBe(0);
      pay(20_000);
      expect(balance()).toBe(30_000);
      expect(statement()).toHaveLength(2);
    },
    SLOW
  );

  it(
    "is corrected, deleted and put back as it was",
    () => {
      const id = charge();
      expect(
        valueOf(change(id, { amount: 70_000, description: "Çekici" }))
      ).toEqual<Before>({
        account: ali.id,
        amount: 50_000,
        date: "2026-11-10",
        description: "Eski çekici ücreti",
      });
      expect(balance()).toBe(70_000);
      expect(
        statement()
          .filter((row) => row.document === "charge")
          .at(0)
      ).toMatchObject({ description: "Çekici", debit: 70_000 });
      const { amount, date, description } = valueOf<Before>(
        world.call("party.charge.reverse", { charge: id })
      );
      expect(balance()).toBe(0);
      valueOf(change(id, { amount, date, description }));
      expect(balance()).toBe(70_000);
    },
    SLOW
  );

  it("is read as it stands now, whichever of its rows it is opened from", () => {
    const id = charge();
    const read = (): unknown =>
      valueOf(world.call("party.charge.get", { charge: id }));
    now = "2026-11-20T09:00:00.000Z";
    valueOf(change(id, { amount: 70_000 }));
    // The day it was written and the day it was corrected: both rows name it.
    const rows = statement();
    expect(rows.length).toBeGreaterThan(1);
    expect(new Set(rows.map((row) => row.documentId))).toEqual(new Set([id]));
    // Corrected on a later day it is that day's debt: the days before keep what was owed.
    expect(read()).toMatchObject({ amount: 70_000, date: "2026-11-20" });
    valueOf(world.call("party.charge.reverse", { charge: id }));
    expect(read()).toBeNull();
  });

  it(
    "asks before what was collected of it becomes the customer's money",
    () => {
      const id = charge();
      pay(30_000);
      // Down to what was collected nothing has to be asked.
      valueOf(change(id, { amount: 30_000 }));
      expect(balance()).toBe(0);
      const asked = world.call("party.charge.reverse", { charge: id });
      expect(asked).toMatchObject({
        ok: false,
        details: { reason: "chargeCollected", accept: "collected" },
        message: expect.stringContaining("300,00 TL") as string,
      });
      expect(balance()).toBe(0);
      valueOf(
        world.call("party.charge.reverse", {
          charge: id,
          accept: ["collected"],
        })
      );
      expect(balance()).toBe(-30_000);
    },
    SLOW
  );

  it(
    "leaves a day that is over as it was when it is changed later",
    () => {
      const id = charge();
      now = "2026-11-20T09:00:00.000Z";
      valueOf(world.call("party.charge.reverse", { charge: id }));
      expect(balance()).toBe(0);
      expect(
        valueOf<{ closing: number }>(
          world.call("billing.statement", { account: ali.id, to: "2026-11-15" })
        ).closing
      ).toBe(50_000);
      expect(statement().map((row) => [row.date, row.type])).toEqual([
        ["2026-11-10", "Borç"],
        ["2026-11-20", "Borç düzeltmesi"],
      ]);
    },
    SLOW
  );

  it(
    "goes with the customer into the one they are merged with, and holds their removal",
    () => {
      const id = charge();
      const veli = save(world, "party.account", {
        name: "Veli Can",
        kind: "individual",
      });
      valueOf(
        world.call("party.duplicates.merge", {
          keep: veli.id,
          merge: ali.id,
          version: ali.version,
        })
      );
      expect(balance(veli.id)).toBe(50_000);
      valueOf(change(id, { amount: 40_000 }));
      expect(balance(veli.id)).toBe(40_000);
    },
    SLOW
  );

  it("is refused without an amount, for a day to come and for one that is not there", () => {
    expect(
      refusalOf(
        world.call("party.charge", {
          account: ali.id,
          amount: 0,
          date: "2026-11-10",
          description: "",
        })
      ).code
    ).toBe("INVALID");
    expect(
      refusalOf(
        world.call("party.charge", {
          account: ali.id,
          amount: 1000,
          date: "2026-11-13",
          description: "",
        })
      )
    ).toMatchObject({ reason: "chargeAhead" });
    expect(refusalOf(change(ali.id))).toMatchObject({
      reason: "chargeNotFound",
    });
  });
});

describe("what the lists say of a customer and their vehicle", () => {
  it(
    "says the last job, the last payment, the turnover and what is owed, as the statement does",
    () => {
      const work = save(world, "workorder.type", { code: "B", name: "Bakım" });
      save(world, "asset.type", {
        code: "arac",
        name: "Araç",
        meter_unit: "km",
      });
      const { object } = save(world, "vehicle.profile", {
        plate: "34 ABC 123",
        owner: ali.id,
        model_year: 2019,
      });
      const { workOrder } = valueOf<{ workOrder: { id: string } }>(
        world.call("intake.finish", {
          object,
          card: {
            code: "34 ABC 123",
            isVehicle: true,
            make: "",
            model: "",
            name: "",
            owner: { name: "", phone: "" },
          },
          type: work.id,
          meter: 48_250,
        })
      );
      setLabour(world, workOrder.id, {
        unitPrice: 10_000_000,
        name: "Motor indirme",
      });
      const gasket = save(world, "catalog.product", {
        code: "CNT",
        name: "Conta",
        kind: "stock",
        unit: "adet",
        sale_price: 5_000,
      });
      partLine(world, workOrder.id, gasket.id, 10_000);
      deliver(world, workOrder.id);
      const total = balance();
      pay(25_000);
      charge();
      expect(seen()).toMatchObject({
        codes: ["34 ABC 123"],
        turnover: total,
        // The list says the first of them on one line; the whole is under the pointer.
        lastJob: {
          work: "Conta +1",
          workAll: "Conta, Motor indirme",
          day: "2026-11-12",
          total,
        },
        lastPayment: { day: "2026-11-12", amount: 25_000 },
      });
      const { rows } = valueOf<{ rows: Record<string, unknown>[] }>(
        world.call("workorder.view.objects", { owner: ali.id })
      );
      expect(rows).toEqual([
        expect.objectContaining({
          year: 2019,
          meter: 48_250,
          spent: total,
          remaining: total - 25_000,
        }),
      ]);
      // A payment of nobody's job today is in today's sum, and leaves it when it is cancelled.
      expect(
        valueOf(
          world.call("workorder.view.collectionTotals", {
            from: "2026-11-12",
            to: "2026-11-12",
          })
        )
      ).toEqual({ count: 1, amount: 25_000 });
      expect(
        valueOf(
          world.call("workorder.view.collectionTotals", { to: "2026-11-11" })
        )
      ).toEqual({ count: 0, amount: 0 });
    },
    SLOW
  );

  it("counts a part under its least stock, as the list it opens shows it", () => {
    const part = (name: string, min: number | null): Row =>
      save(world, "catalog.product", {
        code: name,
        name,
        kind: "stock",
        unit: "adet",
        sale_price: 100,
        ...(min === null ? {} : { min_stock: min }),
      });
    part("Balata", 20_000);
    part("Yağ", null);
    part("Buji", 0);
    // More used than there was: it runs out whatever its least is.
    const lamp = part("Ampul", null);
    const order = save(world, "workorder.work-order", {
      type: save(world, "workorder.type", { code: "AMP", name: "Ampul" }).id,
      account: save(world, "party.account", {
        name: "Ali Kaya",
        kind: "individual",
      }).id,
    });
    partLine(world, order.id, lamp.id, 10_000);
    deliver(world, order.id);
    const { rows, total } = world.call("catalog.product:list", {
      filters: { "low-stock": true },
    }) as { rows: Row[]; total: number };
    expect(total).toBe(2);
    expect(rows.map((row) => row.name)).toEqual(["Ampul", "Balata"]);
  });
});
