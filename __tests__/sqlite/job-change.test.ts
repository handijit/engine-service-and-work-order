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
      valueOf(change(job, { discount: 10_000 }));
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
      expect(refusalOf(change(job, { discount: 0 }))).toMatchObject({
        reason: "jobLocked",
      });
      expect(
        (change(job, { complaint: "Başka" }) as { message: string }).message
      ).toContain("Yeniden aç");
      // The kilometres are the vehicle's: corrected on a job handed over too.
      valueOf(change(job, { meter: 60_000 }));
      expect(headOf(job).meter?.value).toBe(60_000);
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
});
