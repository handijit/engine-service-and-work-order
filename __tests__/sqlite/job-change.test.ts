import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  deliver,
  questionOf,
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
let now: string;
let type: Row;
let carType: Row;
beforeEach(() => {
  now = "2026-11-12T09:00:00.000Z";
  world = createTestWorld({ now: () => Date.parse(now) });
  type = save(world, "workorder.type", { code: "ONR", name: "Onarım" });
  carType = save(world, "asset.type", {
    code: "arac",
    name: "Araç",
    meter_unit: "km",
  });
});
afterEach(() => {
  world.close();
});

type Head = {
  customer: { id: string; name: string };
  object: { id: string; code: string } | null;
  meter: { value: number } | null;
  meterLabel: string | null;
};
type Money = {
  total: number;
  received: number;
  remaining: number;
  toReturn: number;
};
const headOf = (id: string): Head =>
  valueOf<Head>(world.call("workorder.head", { id }));
const moneyOf = (workOrder: string): Money =>
  valueOf<Money>(world.call("workorder.money", { workOrder }));
const change = (workOrder: string, input: object): unknown =>
  world.call("workorder.change", { workOrder, ...input });
const customer = (name: string): Row =>
  save(world, "party.account", { name, kind: "individual" });
const car = (code: string, owner: string): Row =>
  save(world, "asset.object", {
    type: carType.id,
    code,
    status: "active",
    owner,
  });
const intake = (object: string, more: object = {}): string =>
  valueOf<{ workOrder: { id: string } }>(
    world.call("intake.finish", { object, type: type.id, ...more })
  ).workOrder.id;
const balanceOf = (account: string): number =>
  valueOf<{ balance: number }>(world.call("billing.account.state", { account }))
    .balance;
const linesOf = (
  workOrder: string
): {
  isVatIncluded: boolean;
  amount: Record<string, number>;
  discount: object | null;
  lines: { id: string; version: number; kind: string }[];
  money: Money;
} => valueOf(world.call("workorder.line.list", { workOrder }));

describe("a job corrected on its own screen", () => {
  it(
    "moves to the right customer with its money, and makes them the owner when told",
    () => {
      const wrong = customer("Ali Can");
      const right = customer("Veli Can");
      const { id: plate } = car("34 ABC 123", wrong.id);
      const job = intake(plate);
      setLabour(world, job, { unitPrice: 10_000_000 });
      valueOf(
        world.call("billing.deposit.take", {
          workOrder: job,
          amount: 30_000,
          method: "cash",
        })
      );
      valueOf(change(job, { account: right.id, isOwner: true }));
      expect(headOf(job).customer.name).toBe("Veli Can");
      expect([balanceOf(wrong.id), balanceOf(right.id)]).toEqual([0, 70_000]);
      expect(moneyOf(job)).toMatchObject({
        total: 100_000,
        received: 30_000,
        remaining: 70_000,
      });
      expect(rowOf(world.call("asset.object:get", plate)).owner).toBe(right.id);
      expect(
        world.read(
          "SELECT SUM(amount) AS till FROM treasury_movement WHERE deleted_at IS NULL"
        )
      ).toEqual([{ till: 30_000 }]);
      expect(refusalOf(change(job, { account: "yok" }))).toMatchObject({
        code: "NOT_FOUND",
        fields: ["account"],
      });
    },
    SLOW
  );

  it(
    "keeps its own kilometres, asks of doubtful ones and lets the later ones count again",
    () => {
      const owner = customer("Ali Can");
      const { id: plate } = car("34 ABC 123", owner.id);
      const first = intake(plate, { meter: 705_000 });
      now = "2026-11-20T09:00:00.000Z";
      const second = intake(plate, {
        meter: 71_200,
        accept: ["meter"],
      });
      expect(headOf(first).meter?.value).toBe(705_000);
      expect(headOf(second).meter?.value).toBe(71_200);
      const last = (): unknown =>
        rowOf(world.call("asset.object:get", plate)).last_meter ??
        world.read(
          "SELECT value FROM asset_meter_reading WHERE kind = 'reading' AND voided_by IS NULL AND (flag IS NULL OR confirmed_by IS NOT NULL) ORDER BY read_at DESC LIMIT 1"
        );
      // The first job's typing slip, corrected on it: the second one counts.
      valueOf(change(first, { meter: 70_500 }));
      expect(headOf(first).meter?.value).toBe(70_500);
      expect(JSON.stringify(last())).toContain("71200");

      const doubt = change(second, { meter: 12 }) as {
        fields: ["meter"];
        message: string;
        details: { accept: string };
      };
      expect(refusalOf(doubt).reason).toBe("meterDoubt");
      expect(doubt.message).toBe(
        "Önceki gelişte 70.500 km. Yazdığınız 12 km. Doğru mu?"
      );
      expect(doubt.details.accept).toBe("meter");
      expect(headOf(second).meter?.value).toBe(71_200);
      valueOf(change(second, { meter: 12, accept: ["meter"] }));
      expect(headOf(second).meter?.value).toBe(12);
      // The same again writes nothing; none takes it off.
      valueOf(change(second, { meter: 12 }));
      valueOf(change(second, { meter: null }));
      expect(headOf(second).meter).toBeNull();
      expect(refusalOf(change("yok", { meter: 5 }))).toMatchObject({
        code: "NOT_FOUND",
        reason: "workOrderNotFound",
      });
      // Before the first one: the one after it is named.
      expect((change(first, { meter: 70_500 }) as { ok: boolean }).ok).toBe(
        true
      );
    },
    SLOW
  );

  it(
    "goes to the right vehicle with its kilometres, or to none",
    () => {
      const owner = customer("Ali Can");
      const { id: wrong } = car("34 ABC 123", owner.id);
      const { id: right } = car("34 ABC 124", owner.id);
      const job = intake(wrong, { meter: 50_000 });
      valueOf(change(job, { object: right }));
      expect(headOf(job)).toMatchObject({
        object: { id: right },
        meter: { value: 50_000 },
        meterLabel: "Kilometre",
      });
      expect(
        world.read(
          "SELECT COUNT(*) AS n FROM asset_meter_reading WHERE object_id = ? AND kind = 'reading' AND voided_by IS NULL",
          wrong
        )
      ).toEqual([{ n: 0 }]);
      valueOf(change(job, { object: null }));
      expect(headOf(job)).toMatchObject({ object: null, meter: null });
      expect(refusalOf(change(job, { object: "yok" }))).toMatchObject({
        fields: ["object"],
      });
      valueOf(change(job, { object: wrong, meter: 50_000 }));
      expect(headOf(job).meter?.value).toBe(50_000);
    },
    SLOW
  );

  it(
    "takes another type, its words, its VAT and its discount while it is open",
    () => {
      const owner = customer("Ali Can");
      const { id: plate } = car("34 ABC 123", owner.id);
      const other = save(world, "workorder.type", {
        code: "BKM",
        name: "Bakım",
      });
      const job = intake(plate);
      setLabour(world, job, { unitPrice: 10_000_000 });
      valueOf(
        change(job, { type: other.id, complaint: "Ses", finding: "Balata" })
      );
      expect(rowOf(world.call("workorder.work-order:get", job))).toMatchObject({
        type: other.id,
        complaint: "Ses",
        finding: "Balata",
      });
      valueOf(change(job, { vatIncluded: false }));
      expect(linesOf(job)).toMatchObject({
        isVatIncluded: false,
        amount: { before: 100_000, net: 100_000, vat: 20_000, gross: 120_000 },
        money: { total: 120_000 },
      });
      valueOf(change(job, { discount: { amount: 10_000 } }));
      expect(linesOf(job)).toMatchObject({
        amount: { discount: 10_000, vat: 18_000, gross: 108_000 },
        money: { total: 108_000 },
      });
      // Its delivery keeps what was said here.
      deliver(world, job, { invoice: true });
      expect(moneyOf(job).total).toBe(108_000);
      expect(
        world.read(
          "SELECT payable_amount AS payable, document_discount AS discount FROM commercialdocument_document"
        )
      ).toEqual([{ payable: 108_000, discount: 10_000 }]);
      expect(refusalOf(change(job, { discount: null }))).toMatchObject({
        reason: "jobLocked",
      });
      expect(
        (change(job, { complaint: "Başka" }) as { message: string }).message
      ).toContain("Yeniden aç");
      // Its kilometres and the program's own fields too: opened again, they are written.
      const fields = () =>
        world.call("workorder.fields.save", {
          workOrder: job,
          fields: { aksesuar: "Kumanda" },
        });
      for (const refused of [change(job, { meter: 60_000 }), fields()])
        expect(refusalOf(refused)).toMatchObject({ reason: "jobLocked" });
      const { version } = rowOf(world.call("workorder.work-order:get", job));
      valueOf(
        world.call("workorder.transition", {
          id: job,
          version,
          transition: "reopen",
        })
      );
      valueOf(change(job, { meter: 60_000 }));
      valueOf(fields());
      expect(headOf(job).meter?.value).toBe(60_000);
    },
    SLOW
  );
});

describe("the discount of a whole job", () => {
  const priced = (unitPrice = 10_000_000, plate = "34 ABC 123"): string => {
    const job = intake(car(plate, customer("Ali Can").id).id);
    setLabour(world, job, { unitPrice });
    return job;
  };
  const part = (job: string, unitPrice: number, more: object = {}): void => {
    valueOf(
      world.call("workorder.line.add", {
        workOrder: job,
        description: "Kapı",
        quantity: 10_000,
        unitPrice,
        ...more,
      })
    );
  };
  const insured = (
    job: string,
    more: { deductible?: number; cap?: number } = {}
  ): Row => {
    const insurer = customer("Güven Sigorta");
    const { version } = rowOf(world.call("workorder.work-order:get", job));
    save(world, "workorder.work-order", {
      id: job,
      version,
      coverage_type: "insurance",
      payer: insurer.id,
      cap_amount: null,
      deductible: null,
      ...more,
    });
    return insurer;
  };

  it(
    "takes a percent again as the lines change, and leaves an amount as it is",
    () => {
      const job = priced();
      valueOf(change(job, { discount: { rate: 1000 } }));
      expect(linesOf(job)).toMatchObject({
        discount: { rate: 1000 },
        amount: { discount: 10_000, discountName: "İskonto (%10)" },
        money: { total: 90_000 },
      });
      part(job, 5_000_000);
      expect(linesOf(job)).toMatchObject({
        amount: { before: 150_000, discount: 15_000, gross: 135_000 },
      });
      valueOf(change(job, { discount: { amount: 10_000 } }));
      part(job, 5_000_000);
      expect(linesOf(job)).toMatchObject({
        discount: { amount: 10_000 },
        amount: { before: 200_000, discountName: "İskonto", gross: 190_000 },
      });
      valueOf(change(job, { discount: null }));
      expect(linesOf(job)).toMatchObject({
        discount: null,
        amount: { discount: 0, gross: 200_000 },
      });
    },
    SLOW
  );

  it(
    "keeps the percent when the rest is let off at the delivery, and adds the two",
    () => {
      const job = priced();
      valueOf(change(job, { discount: { rate: 1000 } }));
      deliver(world, job, {
        payment: { amount: 80_000, method: "cash" },
        letOff: true,
      });
      expect(linesOf(job)).toMatchObject({
        discount: { amount: 20_000 },
        amount: { discount: 20_000, discountName: "İskonto", gross: 80_000 },
        money: { total: 80_000, remaining: 0 },
      });
      expect(
        world.read(
          "SELECT rate, amount FROM service_work_order_discount WHERE deleted_at IS NULL"
        )
      ).toEqual([{ rate: 1000, amount: 10_000 }]);
      // Opened again and worked on: the percent of the whole, and what was let off over it.
      valueOf(
        world.call("workorder.transition", {
          id: job,
          version: rowOf(world.call("workorder.work-order:get", job)).version,
          transition: "reopen",
        })
      );
      part(job, 10_000_000);
      expect(linesOf(job).amount).toMatchObject({
        discount: 30_000,
        gross: 170_000,
      });
    },
    SLOW
  );

  it(
    "is the customer's alone on an insured job, never over their part of it",
    () => {
      // The insurer pays 800,00 of the 1.000,00; the customer 200,00 and nothing is let off over it.
      const job = priced();
      const insurer = insured(job, { deductible: 20_000 });
      expect(refusalOf(change(job, { discount: { amount: 50_000 } }))).toEqual(
        expect.objectContaining({
          reason: "discountTooMuch",
          fields: ["discount"],
        })
      );
      valueOf(change(job, { discount: { rate: 5000 } }));
      expect(linesOf(job)).toMatchObject({
        amount: { before: 100_000, discount: 10_000, gross: 90_000 },
        money: { total: 10_000 },
      });
      expect(balanceOf(insurer.id)).toBe(80_000);
      // The job, its debts and its invoices come to the same.
      deliver(world, job, { invoice: true });
      expect(
        world
          .read<{ payable: number }>(
            "SELECT payable_amount AS payable FROM commercialdocument_document ORDER BY payable_amount"
          )
          .map(({ payable }) => payable)
      ).toEqual([10_000, 80_000]);
    },
    SLOW
  );

  it(
    "is taken off the customer's share of each rate and off what the insurer does not cover",
    () => {
      const job = priced();
      part(job, 5_000_000, { vatRate: 1000 });
      part(job, 2_000_000, { description: "Cila" });
      const file = writer(world);
      file
        .prepare(
          "UPDATE workorder_line SET coverage_included = 0 WHERE description = 'Cila'"
        )
        .run();
      file.close();
      insured(job, { deductible: 30_000 });
      valueOf(change(job, { discount: { rate: 1000 } }));
      // 300,00 of the covered and 200,00 of their own: a tenth of 500,00.
      expect(linesOf(job)).toMatchObject({
        amount: { before: 170_000, discount: 5_000, gross: 165_000 },
        money: { total: 45_000 },
      });
      const {
        labour,
        part: parts,
        net,
      } = linesOf(job).amount as unknown as {
        labour: number;
        part: number;
        net: number;
      };
      expect(labour + parts).toBe(net);
    },
    SLOW
  );

  it("is nothing where the insurer pays all of it", () => {
    const job = priced();
    valueOf(change(job, { discount: { rate: 1000 } }));
    insured(job);
    expect(linesOf(job)).toMatchObject({
      amount: { before: 100_000, discount: 0, gross: 100_000 },
      money: { total: 0 },
    });
  });

  it("is said on the jobs' list, a percent as it was written", () => {
    const percent = priced();
    const amount = priced(undefined, "34 ABC 124");
    valueOf(change(percent, { discount: { rate: 1000 } }));
    valueOf(change(amount, { discount: { amount: 5_000 } }));
    const { rows } = valueOf<{ rows: { id: string; discount: object }[] }>(
      world.call("workorder.view.list", {
        limit: 50,
        from: "2020-01-01",
        to: "2100-01-01",
      })
    );
    const said = new Map(rows.map(({ id, discount }) => [id, discount]));
    expect(said.get(percent)).toEqual({ rate: 1000 });
    expect(said.get(amount)).toEqual({ amount: 5_000 });
  });

  it(
    "takes it off every line, each at its VAT",
    () => {
      const job = priced();
      const { id: product } = save(world, "catalog.product", {
        code: "YAG",
        name: "Yağ",
        kind: "stock",
        unit: "adet",
        vat_rate: 1000,
      });
      part(job, 5_000_000, { product, deductStock: false });
      valueOf(change(job, { vatIncluded: false }));
      valueOf(change(job, { discount: { amount: 10_000 } }));
      // The discount is spread over both, so each takes its own VAT of what is left.
      const { net, vat = 0, gross } = linesOf(job).amount;
      expect([net, gross]).toEqual([140_000, 140_000 + vat]);
      expect(vat).toBeGreaterThan(14_000);
      expect(vat).toBeLessThan(28_000);
      expect(moneyOf(job).total).toBe(gross);
      deliver(world, job, { invoice: true });
      expect(
        world.read(
          "SELECT payable_amount AS payable FROM commercialdocument_document"
        )
      ).toEqual([{ payable: gross }]);
    },
    SLOW
  );

  it("leaves the debt at what was paid to the kuruş, whatever its VAT rounds to", () => {
    const job = priced(39_200);
    for (const [vatRate, unitPrice] of [
      [1000, 29_500],
      [2000, 17_900],
      [100, 1_100],
      [1000, 29_500],
    ] as const)
      part(job, unitPrice, { vatRate });
    deliver(world, job, {
      vatIncluded: false,
      payment: { amount: 282, method: "cash" },
      letOff: true,
    });
    expect(moneyOf(job)).toMatchObject({ total: 282, remaining: 0 });
  });

  it(
    "is never over the job, and says why a job handed over or given up keeps its own",
    () => {
      const job = priced();
      expect(refusalOf(change(job, { discount: { amount: 100_001 } }))).toEqual(
        expect.objectContaining({ reason: "discountTooMuch" })
      );
      for (const wrong of [
        { amount: -1 },
        { amount: 0 },
        { rate: 10_001 },
        { rate: 0 },
      ])
        expect(refusalOf(change(job, { discount: wrong })).code).toBe(
          "INVALID"
        );
      // Every line goes: the discount has nothing left to be of.
      valueOf(change(job, { discount: { rate: 10_000 } }));
      expect(linesOf(job).amount.gross).toBe(0);
      valueOf(
        world.call("workorder.transition", {
          id: job,
          version: rowOf(world.call("workorder.work-order:get", job)).version,
          transition: "cancel",
        })
      );
      expect(
        (change(job, { discount: null }) as { message: string }).message
      ).toContain("İptali geri al");
    },
    SLOW
  );

  it(
    "asks what becomes of the money when it goes under what was taken",
    () => {
      const taken = (): string => {
        const job = priced();
        valueOf(
          world.call("billing.deposit.take", {
            workOrder: job,
            amount: 90_000,
            method: "cash",
          })
        );
        return job;
      };
      const till = (): unknown =>
        world.read(
          "SELECT SUM(amount) AS till FROM treasury_movement WHERE deleted_at IS NULL"
        )[0]?.till;
      const job = taken();
      const less = { discount: { rate: 2000 } };
      expect(change(job, less)).toMatchObject({
        ok: false,
        details: {
          reason: "moneyAnswer",
          accept: "money_refunded",
          refuse: "money_kept",
        },
      });
      // Nothing was written yet.
      expect(linesOf(job).amount.discount).toBe(0);
      valueOf(change(job, { ...less, accept: ["money_refunded"] }));
      expect(moneyOf(job)).toMatchObject({ total: 80_000, toReturn: 0 });
      expect(till()).toBe(80_000);
      // Left on the account; what was over already is not asked of again.
      valueOf(
        change(job, { discount: { rate: 3000 }, accept: ["money_kept"] })
      );
      expect(moneyOf(job)).toMatchObject({ total: 70_000, toReturn: 10_000 });
      expect(till()).toBe(80_000);
      valueOf(change(job, { discount: { rate: 2500 } }));
    },
    SLOW
  );
});

describe("handing a job over", () => {
  const job = (amount: number, vatIncluded = true): [string, Row] => {
    const owner = customer("Ali Can");
    const id = intake(car(`34 T ${String(amount)}`, owner.id).id);
    setLabour(world, id, { unitPrice: amount * 100 });
    if (!vatIncluded) valueOf(change(id, { vatIncluded: false }));
    return [id, owner];
  };

  it(
    "lets the rest off to the kuruş, with the VAT in the prices or on top",
    () => {
      for (const [amount, vatIncluded, paid] of [
        [120_000, true, 100_000],
        [100_000, false, 110_000],
        // No discount comes to this one: its paper says a kuruş more, its debt does not.
        [100_003, false, 100_004],
        [33_333, false, 12_345],
      ] as const) {
        const [id, owner] = job(amount, vatIncluded);
        deliver(world, id, {
          payment: { amount: paid, method: "cash" },
          letOff: true,
          invoice: true,
        });
        expect(balanceOf(owner.id)).toBe(0);
        expect(moneyOf(id)).toMatchObject({
          total: paid,
          received: paid,
          remaining: 0,
          toReturn: 0,
        });
        const { amount: job_ } = linesOf(id);
        expect((job_.gross as number) - paid).toBeGreaterThanOrEqual(0);
        expect((job_.gross as number) - paid).toBeLessThanOrEqual(1);
      }
      // With 10 % on top, the job's own share of VAT says a kuruş too little.
      const [reduced, asked] = job(0, false);
      valueOf(
        world.call("workorder.line.add", {
          workOrder: reduced,
          kind: "service",
          description: "Bakım",
          quantity: 10_000,
          unitPrice: 10_000_000,
          vatRate: 1000,
        })
      );
      deliver(world, reduced, {
        payment: { amount: 55_005, method: "cash" },
        letOff: true,
      });
      expect(balanceOf(asked.id)).toBe(0);
      // Nothing left: nothing is let off.
      const [whole] = job(50_000);
      deliver(world, whole, {
        payment: { amount: 50_000, method: "cash" },
        letOff: true,
      });
      expect(linesOf(whole).amount.discount).toBe(0);
    },
    SLOW
  );

  it(
    "asks what becomes of the money taken over the job",
    () => {
      const [id, owner] = job(100_000);
      valueOf(
        world.call("billing.deposit.take", {
          workOrder: id,
          amount: 130_000,
          method: "cash",
        })
      );
      const { version, money } = valueOf<{ version: number; money: Money }>(
        world.call("workorder.delivery", { workOrder: id })
      );
      expect(money.toReturn).toBe(30_000);
      expect(
        refusalOf(world.call("workorder.deliver", { workOrder: id, version }))
      ).toMatchObject({ reason: "moneyAnswer", fields: ["overpaid"] });
      deliver(world, id, { overpaid: "refunded" });
      expect(balanceOf(owner.id)).toBe(0);
      expect(moneyOf(id)).toMatchObject({ received: 100_000, toReturn: 0 });

      const [kept, other] = job(40_000);
      valueOf(
        world.call("billing.deposit.take", {
          workOrder: kept,
          amount: 50_000,
          method: "cash",
        })
      );
      deliver(world, kept, { overpaid: "kept" });
      expect(balanceOf(other.id)).toBe(-10_000);
    },
    SLOW
  );

  it(
    "takes the old invoice of a changed job back and issues the new one",
    () => {
      const [id] = job(100_000);
      const [old] = deliver(world, id, { invoice: true }).invoices as [string];
      const reopen = (): void => {
        const { version } = rowOf(world.call("workorder.work-order:get", id));
        valueOf(
          world.call("workorder.transition", {
            id,
            version,
            transition: "reopen",
          })
        );
      };
      const oldInvoice = (): unknown =>
        valueOf<{ oldInvoice: unknown }>(
          world.call("workorder.delivery", { workOrder: id })
        ).oldInvoice;
      reopen();
      expect(oldInvoice()).toBeNull();
      setLabour(world, id, { unitPrice: 15_000_000 });
      expect(oldInvoice()).toEqual({ payable: 100_000, hasEDocument: false });
      const again = deliver(world, id, { reissue: true });
      expect(again.invoices).toHaveLength(1);
      expect(again.warnings).toEqual([]);
      const statusOf = (invoice: string): unknown =>
        rowOf(world.call("billing.invoice:get", invoice)).status;
      expect(statusOf(old)).toBe("cancelled");
      // Left as it was at the delivery, it is renewed from the job afterwards.
      reopen();
      setLabour(world, id, { unitPrice: 20_000_000 });
      expect(deliver(world, id).warnings).toHaveLength(1);
      const [renewed] = valueOf<string[]>(
        world.call("workorder.invoice.renew", { workOrder: id })
      ) as [string];
      expect(statusOf(again.invoices[0] as string)).toBe("cancelled");
      expect(rowOf(world.call("billing.invoice:get", renewed)).payable).toBe(
        200_000
      );
      expect(oldInvoice()).toBeNull();
    },
    SLOW
  );
});

describe("the odds of a job's own screen", () => {
  it(
    "asks of kilometres above the ones read after it, in the meter's own unit",
    () => {
      const owner = customer("Mert Kaya");
      const object = car("34 AAA 01", owner.id);
      const early = intake(object.id);
      now = "2026-11-20T09:00:00.000Z";
      const late = intake(object.id);
      valueOf(change(late, { meter: 50_000 }));
      const doubted = change(early, { meter: 60_000 });
      expect(refusalOf(doubted).reason).toBe("meterDoubt");
      expect(doubted).toMatchObject({
        message:
          "20.11.2026 günü 50.000 km yazılmış. Yazdığınız 60.000 km. Doğru mu?",
      });
      valueOf(change(early, { meter: 60_000, accept: ["meter"] }));
      expect(headOf(early).meter?.value).toBe(60_000);
      // Not on a job without a vehicle; said the same again, nothing is written.
      const bare = save(world, "workorder.work-order", {
        type: type.id,
        account: owner.id,
      });
      valueOf(change(bare.id, { meter: 5 }));
      expect(headOf(bare.id).meter).toBeNull();
      valueOf(change(early, { meter: 60_000 }));
      valueOf(change(early, { meter: null }));
      expect(headOf(early).meter).toBeNull();
    },
    SLOW
  );

  it(
    "counts the later kilometres of an earlier version again, as far as they go on from it",
    () => {
      const owner = customer("Mert Kaya");
      const object = car("34 AAA 02", owner.id);
      const [first] = [705_000, 71_200, 70_900, 71_900].map((meter, index) => {
        now = `2026-11-${String(12 + index)}T09:00:00.000Z`;
        return intake(object.id, { meter, accept: ["meter"] });
      }) as [string];
      // It wrote doubtful kilometres without asking.
      const file = writer(world);
      file.prepare("UPDATE asset_meter_reading SET confirmed_by = NULL").run();
      file.close();
      valueOf(change(first, { meter: 70_500 }));
      expect(
        world.read<{ value: number; counts: number }>(
          `SELECT value, flag IS NULL OR confirmed_by IS NOT NULL AS counts FROM asset_meter_reading
            WHERE voided_by IS NULL AND kind = 'reading' ORDER BY read_at`
        )
      ).toEqual([
        { value: 70_500, counts: 1 },
        { value: 71_200, counts: 1 },
        { value: 70_900, counts: 0 },
        { value: 71_900, counts: 1 },
      ]);
    },
    SLOW
  );

  it("leaves another customer's address behind", () => {
    const first = customer("Mert Kaya");
    const second = customer("Elif Ak");
    const { id: location } = save(world, "party.location", {
      account: first.id,
      label: "Ev",
      kind: "home",
      address: "Gül Sokak 3",
      city: "İstanbul",
      district: "Kadıköy",
    });
    const order = save(world, "workorder.work-order", {
      type: type.id,
      account: first.id,
      location,
    });
    const placeOf = (): unknown =>
      world.read<{ place: string | null }>(
        "SELECT location_id AS place FROM workorder_work_order WHERE id = ?",
        order.id
      )[0]?.place;
    expect(placeOf()).toBe(location);
    valueOf(change(order.id, { account: first.id }));
    expect(placeOf()).toBe(location);
    valueOf(change(order.id, { account: second.id }));
    expect(placeOf()).toBeNull();
  });

  it(
    "gives money back out of each place it was taken into, the older debts' own payments untouched",
    () => {
      const account = customer("Elif Ak");
      const jobs = [30_000, 50_000].map((amount) => {
        const { id } = save(world, "workorder.work-order", {
          type: type.id,
          account: account.id,
        });
        setLabour(world, id, { unitPrice: amount * 100 });
        return id;
      }) as [string, string];
      // One payment for both jobs, another for the rest of the second.
      for (const [amount, method] of [
        [60_000, "cash"],
        [20_000, "wire_transfer"],
      ] as const)
        valueOf(
          world.call("billing.payment.collect", {
            account: account.id,
            amount,
            method,
          })
        );
      expect(moneyOf(jobs[1])).toMatchObject({
        received: 50_000,
        remaining: 0,
        balance: 0,
      });
      const { version } = rowOf(
        world.call("workorder.work-order:get", jobs[1])
      );
      valueOf(
        world.call("workorder.transition", {
          id: jobs[1],
          version,
          transition: "cancel",
          money: "refunded",
        })
      );
      expect(moneyOf(jobs[1])).toMatchObject({ received: 0, toReturn: 0 });
      expect(
        world.read<{ method: string; amount: number }>(
          "SELECT method, amount FROM treasury_movement WHERE kind = 'refund' ORDER BY method"
        )
      ).toEqual([
        { method: "cash", amount: -30_000 },
        { method: "wire_transfer", amount: -20_000 },
      ]);
      expect(moneyOf(jobs[0])).toMatchObject({
        received: 30_000,
        remaining: 0,
      });
      expect(balanceOf(account.id)).toBe(0);
    },
    SLOW
  );

  it(
    "gives back a part of what is over, out of the last place it came into",
    () => {
      const account = customer("Elif Ak");
      const { id } = save(world, "workorder.work-order", {
        type: type.id,
        account: account.id,
      });
      setLabour(world, id, { unitPrice: 5_000_000 });
      for (const [amount, method] of [
        [30_000, "cash"],
        [20_000, "wire_transfer"],
      ] as const)
        valueOf(
          world.call("billing.payment.collect", {
            workOrder: id,
            ownFirst: true,
            amount,
            method,
          })
        );
      setLabour(world, id, { unitPrice: 1_000_000 });
      const { toReturn } = moneyOf(id);
      expect(toReturn).toBeGreaterThan(0);
      valueOf(world.call("workorder.refund", { workOrder: id, amount: 5_000 }));
      expect(
        world.read(
          "SELECT COUNT(*) AS n, SUM(amount) AS amount FROM treasury_movement WHERE kind = 'refund'"
        )
      ).toEqual([{ n: 1, amount: -5_000 }]);
      expect(moneyOf(id).toReturn).toBe(toReturn - 5_000);
    },
    SLOW
  );

  it(
    "gives back out of the till a credit no till took",
    () => {
      const account = customer("Elif Ak");
      const { id } = save(world, "workorder.work-order", {
        type: type.id,
        account: account.id,
      });
      setLabour(world, id, { unitPrice: 5_000_000 });
      valueOf(
        world.call("billing.payment.collect", {
          account: account.id,
          amount: 50_000,
          method: "wire_transfer",
        })
      );
      // As an earlier version's file has it: the credit alone.
      const file = writer(world);
      file
        .prepare("UPDATE treasury_movement SET party_movement_id = NULL")
        .run();
      file.close();
      expect(moneyOf(id).received).toBe(50_000);
      const cancel = {
        id,
        version: rowOf(world.call("workorder.work-order:get", id)).version,
        transition: "cancel",
        money: "refunded",
      };
      // The till holds none of it: asked, and written once it is answered yes.
      expect(questionOf(world.call("workorder.transition", cancel))).toEqual({
        accept: "insufficient_balance",
        message: expect.stringContaining("Yine de kaydedilsin mi?") as string,
      });
      expect(moneyOf(id).received).toBe(50_000);
      valueOf(
        world.call("workorder.transition", {
          ...cancel,
          accept: ["insufficient_balance"],
        })
      );
      expect(
        world.read(
          `SELECT a.kind AS till, m.amount AS amount FROM treasury_movement m
             JOIN treasury_account a ON a.id = m.account_id WHERE m.kind = 'refund'`
        )
      ).toEqual([{ till: "cash", amount: -50_000 }]);
      expect(balanceOf(account.id)).toBe(0);
    },
    SLOW
  );

  it(
    "leaves the customer's other payments with them as it moves",
    () => {
      const wrong = customer("Ali Can");
      const right = customer("Veli Can");
      const { id } = save(world, "workorder.work-order", {
        type: type.id,
        account: wrong.id,
      });
      setLabour(world, id, { unitPrice: 5_000_000 });
      valueOf(
        world.call("billing.payment.collect", {
          account: wrong.id,
          amount: 20_000,
          method: "cash",
        })
      );
      valueOf(change(id, { account: right.id }));
      expect([balanceOf(wrong.id), balanceOf(right.id)]).toEqual([
        -20_000, 50_000,
      ]);
    },
    SLOW
  );

  it(
    "renews an invoice to another one, or takes it back when the whole job is let off",
    () => {
      const account = customer("Elif Ak");
      const firm = save(world, "party.account", {
        name: "Ak Tekstil",
        kind: "corporate",
      });
      const jobs = [0, 1].map(() => {
        const { id } = save(world, "workorder.work-order", {
          type: type.id,
          account: account.id,
        });
        setLabour(world, id, { unitPrice: 10_000_000 });
        deliver(world, id, { invoice: true });
        valueOf(
          world.call("workorder.transition", {
            id,
            version: rowOf(world.call("workorder.work-order:get", id)).version,
            transition: "reopen",
          })
        );
        return id;
      }) as [string, string];
      setLabour(world, jobs[0], { unitPrice: 12_000_000 });
      const [renewed] = deliver(world, jobs[0], {
        reissue: true,
        recipients: [{ payer: account.id, account: firm.id }],
      }).invoices as [string];
      expect(rowOf(world.call("billing.invoice:get", renewed))).toMatchObject({
        payable: 120_000,
        account: firm.id,
      });
      valueOf(change(jobs[1], { discount: { amount: 100_000 } }));
      expect(deliver(world, jobs[1], { reissue: true }).invoices).toEqual([]);
      expect(balanceOf(account.id)).toBe(120_000);
    },
    SLOW
  );

  it(
    "renews an invoice to whom the old one was made out",
    () => {
      const account = customer("Elif Ak");
      const firm = save(world, "party.account", {
        name: "Ak Tekstil",
        kind: "corporate",
      });
      const { id } = save(world, "workorder.work-order", {
        type: type.id,
        account: account.id,
      });
      setLabour(world, id, { unitPrice: 10_000_000 });
      deliver(world, id, {
        invoice: true,
        recipients: [{ payer: account.id, account: firm.id }],
      });
      const { version } = rowOf(world.call("workorder.work-order:get", id));
      valueOf(
        world.call("workorder.transition", {
          id,
          version,
          transition: "reopen",
        })
      );
      setLabour(world, id, { unitPrice: 12_000_000 });
      const [renewed] = deliver(world, id, { reissue: true }).invoices as [
        string,
      ];
      expect(rowOf(world.call("billing.invoice:get", renewed))).toMatchObject({
        payable: 120_000,
        account: firm.id,
        payer: account.id,
      });
    },
    SLOW
  );
});

describe("a vehicle's history", () => {
  it(
    "tells each visit's kilometres, what was done and whose it was then",
    () => {
      const seller = save(world, "party.account", {
        name: "Eski Sahibi",
        kind: "individual",
      });
      const buyer = save(world, "party.account", {
        name: "Yeni Sahibi",
        kind: "individual",
      });
      const object = save(world, "vehicle.profile", {
        plate: "34 KLM 45",
        owner: seller.id,
      }).object as string;
      const type = save(world, "workorder.type", {
        code: "GCMS",
        name: "Bakım",
      }).id;
      const visit = (account: string, meter: number | null): string => {
        const { id } = save(world, "workorder.work-order", {
          type,
          account,
          object,
          complaint: "Yağ yakıyor",
        });
        if (meter !== null)
          valueOf(world.call("workorder.change", { workOrder: id, meter }));
        return id;
      };
      const first = visit(seller.id, 70_800);
      setLabour(world, first, {
        unitPrice: 1_000_000,
        workDone: "Yağ değişti",
      });
      valueOf(
        world.call("workorder.line.add", {
          workOrder: first,
          description: "Yağ filtresi",
          quantity: 10_000,
          unitPrice: 500_000,
        })
      );
      const second = visit(buyer.id, null);
      expect(valueOf(world.call("workorder.history", { object }))).toEqual([
        expect.objectContaining({
          id: second,
          meter: null,
          // What it came in with is not told as done.
          done: "",
          customer: "Yeni Sahibi",
          gross: 0,
        }),
        expect.objectContaining({
          id: first,
          meter: 70_800,
          done: "Yağ değişti, Yağ filtresi",
          customer: "Eski Sahibi",
          gross: 15_000,
        }),
      ]);
      // Labour alone, without a word of what was done.
      setLabour(world, second, { unitPrice: 1_000_000 });
      expect(
        valueOf<{ done: string }[]>(
          world.call("workorder.history", { object })
        )[0]?.done
      ).toBe("İşçilik");
    },
    SLOW
  );

  it("takes the words, the program's own fields and the fault code at once, or none of them", () => {
    const owner = customer("Ayşe Yılmaz");
    const job = intake(car("34 ABC 1", owner.id).id, {});
    const code = save(world, "catalog.fault-code", {
      code: "F.77",
      description: "Fan dönmüyor",
    }).id;
    const read = () => [
      rowOf(world.call("workorder.work-order:get", job)).finding,
      valueOf(world.call("workorder.fields.get", { workOrder: job })),
      valueOf<{ faultCode: { code: string } | null }>(
        world.call("workorder.fault.get", { workOrder: job })
      ).faultCode?.code ?? null,
    ];
    expect(
      refusalOf(
        change(job, {
          finding: "Fan yanık",
          fields: { lock: "1234" },
          faultCode: "gone",
        })
      ).code
    ).toBe("NOT_FOUND");
    expect(read()).toEqual([null, {}, null]);
    valueOf(
      change(job, {
        finding: "Fan yanık",
        fields: { lock: "1234" },
        faultCode: code,
      })
    );
    expect(read()).toEqual(["Fan yanık", { lock: "1234" }, "F.77"]);
    valueOf(change(job, { faultCode: null }));
    expect(read()).toEqual(["Fan yanık", { lock: "1234" }, null]);
  });
});
