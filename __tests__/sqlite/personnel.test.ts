import { SERVICE_MODULE_CODES } from "@handijitcom/engine-service-and-work-order";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import {
  questionOf,
  refusalOf,
  rowOf,
  save,
  SLOW,
  valueOf,
  writer,
} from "../support/world";

type Summary = {
  month: string;
  rows: {
    id: string;
    name: string;
    title: string;
    monthlySalary: number | null;
    entitlement: number;
    paid: number;
    remaining: number;
  }[];
  counts: { active: number; left: number };
};
type Ledger = {
  opening: number;
  rows: {
    id: string | null;
    version: number | null;
    kind: string;
    kindLabel: string;
    amount: number;
    signed: number;
    remaining: number;
    isRemovable: boolean;
    paymentMethod: string | null;
    expenseType: string;
  }[];
  totals: {
    entitlement: number;
    paid: number;
    businessExpenses: number;
    remaining: number;
  };
};
type Person = {
  card: { id: string; name: string; title: string; status: string };
  salaries: {
    id: string;
    version: number;
    validFrom: string;
    amount: number;
  }[];
  monthlySalary: number | null;
  resource: { id: string; name: string } | null;
  figures: {
    entitlement: number;
    paid: number;
    remaining: number;
    carried: number;
    businessExpenses: number;
  };
};

/** Lira as kuruş. */
const tl = (lira: number): number => lira * 100;

const create = (
  world: TestWorld,
  input: Partial<{
    name: string;
    salary: number;
    hiredOn: string;
    isPlanned: boolean;
    title: string;
  }> = {}
): string =>
  valueOf<{ id: string }>(
    world.call("personnel.staff.create", {
      name: input.name ?? "Cemal Usta",
      title: input.title ?? "Usta",
      phone: "0532 111 22 33",
      hiredOn: input.hiredOn ?? "2026-12-01",
      salary: input.salary ?? tl(30_000),
      isPlanned: input.isPlanned ?? true,
    })
  ).id;

/** The movements of the till and the bank, newest first. */
const movements = (world: TestWorld) =>
  valueOf<{
    rows: {
      account: string;
      accountKind: string;
      kind: string;
      amount: number;
      category: string;
      party: string;
      isReversal: boolean;
    }[];
  }>(world.call("billing.movements", {})).rows;

describe("personnel: the staff ledger (tek hesap)", () => {
  it(
    "asks before it pays more than the till holds, and pays once it is answered yes",
    () => {
      const world = createTestWorld({
        now: () => Date.parse("2026-12-23T09:00:00.000Z"),
      });
      try {
        const payment = {
          staff: create(world),
          kind: "salary_payment",
          amount: tl(2_000),
          date: "2026-12-23",
          method: "cash",
        };
        expect(
          questionOf(world.call("personnel.payment.record", payment))
        ).toEqual({
          accept: "insufficient_balance",
          message: expect.stringContaining("Yine de kaydedilsin mi?") as string,
        });
        expect(movements(world)).toEqual([]);
        valueOf(
          world.call("personnel.payment.record", {
            ...payment,
            accept: ["insufficient_balance"],
          })
        );
        expect(
          movements(world).map(({ accountKind, amount }) => [
            accountKind,
            amount,
          ])
        ).toEqual([["cash", -tl(2_000)]]);
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "takes an advance of a closed till day back today; that day stays as counted",
    () => {
      let now = Date.parse("2026-12-23T09:00:00.000Z");
      const world = createTestWorld({ now: () => now });
      try {
        const usta = create(world);
        const customer = save(world, "party.account", { name: "Müşteri" });
        valueOf(
          world.call("billing.payment.collect", {
            account: customer.id,
            amount: tl(10_000),
            method: "cash",
            accept: ["over_debt"],
          })
        );
        valueOf(
          world.call("personnel.payment.record", {
            staff: usta,
            kind: "advance",
            amount: tl(2_000),
            date: "2026-12-23",
            method: "cash",
          })
        );
        valueOf(
          world.call("billing.cashSession.close", {
            session: valueOf<{ session: { id: string } }>(
              world.call("billing.cashSession.current", {})
            ).session.id,
            counted: tl(8_000),
          })
        );
        now = Date.parse("2026-12-24T09:00:00.000Z");
        const { rows } = valueOf<Ledger>(
          world.call("personnel.ledger", { staff: usta, month: "2026-12" })
        );
        const advance = rows.find(({ kind }) => kind === "advance");
        valueOf(
          world.call("personnel.entry.remove", {
            id: advance?.id,
            version: advance?.version,
          })
        );
        expect(
          world.read(
            `SELECT date, SUM(amount) AS net
               FROM treasury_movement WHERE deleted_at IS NULL GROUP BY date ORDER BY date`
          )
        ).toEqual([
          { date: "2026-12-23", net: tl(8_000) },
          { date: "2026-12-24", net: tl(2_000) },
        ]);
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "S34: salary, prim, advance, own and business expenses, salary payment by transfer",
    () => {
      let now = Date.parse("2026-12-01T09:00:00.000Z");
      const world = createTestWorld({ now: () => now });
      const on = (day: string): void => {
        now = Date.parse(`${day}T09:00:00.000Z`);
      };
      try {
        const usta = create(world);
        const person = valueOf<Person>(
          world.call("personnel.person", { staff: usta })
        );
        expect(person.card).toMatchObject({
          name: "Cemal Usta",
          title: "Usta",
        });
        expect(person.monthlySalary).toBe(tl(30_000));
        // Someone who works on the jobs gets an usta in the plan.
        expect(person.resource).toMatchObject({ name: "Cemal Usta" });
        expect(person.figures).toMatchObject({
          entitlement: tl(30_000),
          paid: 0,
          remaining: tl(30_000),
          carried: 0,
        });

        // The till holds the day's collections; the advance and the meal go out of it.
        const customer = save(world, "party.account", { name: "Müşteri" });
        valueOf(
          world.call("billing.payment.collect", {
            account: customer.id,
            amount: tl(10_000),
            method: "cash",
            accept: ["over_debt"],
          })
        );
        on("2026-12-10");
        valueOf(
          world.call("personnel.payment.record", {
            staff: usta,
            kind: "advance",
            amount: tl(5_000),
            date: "2026-12-10",
            method: "cash",
          })
        );
        // Money is not written on a day to come.
        expect(
          refusalOf(
            world.call("personnel.expense.record", {
              staff: usta,
              paidBy: "business",
              expenseType: "meal",
              amount: tl(1_200),
              date: "2026-12-15",
              method: "cash",
            })
          ).fields
        ).toEqual(["date"]);
        on("2026-12-15");
        valueOf(
          world.call("personnel.expense.record", {
            staff: usta,
            paidBy: "staff",
            expenseType: "job",
            amount: tl(400),
            date: "2026-12-12",
            description: "Hırdavat",
          })
        );
        valueOf(
          world.call("personnel.expense.record", {
            staff: usta,
            paidBy: "business",
            expenseType: "meal",
            amount: tl(1_200),
            date: "2026-12-15",
            method: "cash",
          })
        );
        // The month's approved prim, posted by the period (personnel's registration point).
        const prim = save(world, "commission.rule", {
          name: "İşçilik %10",
          method: "percent",
          rate: 1000,
        });
        expect(prim.id).toBeTruthy();
        on("2026-12-31");
        const before = valueOf<Ledger>(
          world.call("personnel.ledger", { staff: usta, month: "2026-12" })
        );
        // 30.000 + 400 − 5.000 = 25.400 before the prim.
        expect(before.totals.remaining).toBe(tl(25_400));
        valueOf(
          world.call("personnel.payment.record", {
            staff: usta,
            kind: "salary_payment",
            amount: tl(25_400),
            date: "2026-12-31",
            method: "transfer",
          })
        );
        const ledger = valueOf<Ledger>(
          world.call("personnel.ledger", { staff: usta, month: "2026-12" })
        );
        expect(ledger.opening).toBe(0);
        expect(
          ledger.rows.map((row) => [row.kind, row.signed, row.remaining])
        ).toEqual([
          ["salary", tl(30_000), tl(30_000)],
          ["advance", -tl(5_000), tl(25_000)],
          ["own_expense", tl(400), tl(25_400)],
          ["business_expense", 0, tl(25_400)],
          ["salary_payment", -tl(25_400), 0],
        ]);
        expect(ledger.rows[0]).toMatchObject({ id: null, isRemovable: false });
        expect(ledger.rows[2]).toMatchObject({ expenseType: "İş masrafı" });
        expect(ledger.rows[3]).toMatchObject({
          expenseType: "Yemek",
          paymentMethod: "Nakit",
        });
        expect(ledger.totals).toEqual({
          entitlement: tl(30_400),
          paid: tl(30_400),
          businessExpenses: tl(1_200),
          remaining: 0,
        });

        // The till paid 6.200 (advance and meal), the bank 25.400; each in category Personel.
        const out = movements(world).filter((row) => row.kind === "expense");
        expect(
          out.map((row) => [row.accountKind, row.amount, row.category])
        ).toEqual([
          ["bank", -tl(25_400), "Personel"],
          ["cash", -tl(1_200), "Personel"],
          ["cash", -tl(5_000), "Personel"],
        ]);
        expect(out[0]?.party).toBe("Cemal Usta");

        // Removing the advance reverses its cash: what is left grows by 5.000 again.
        const advance = ledger.rows[1] as Ledger["rows"][number];
        valueOf(
          world.call("personnel.entry.remove", {
            id: advance.id,
            version: advance.version,
          })
        );
        const after = valueOf<Person>(
          world.call("personnel.person", { staff: usta, month: "2026-12" })
        );
        expect(after.figures).toMatchObject({
          paid: tl(25_400),
          remaining: tl(5_000),
          businessExpenses: tl(1_200),
        });
        const reversal = movements(world).find((row) => row.isReversal);
        expect(reversal).toMatchObject({
          accountKind: "cash",
          amount: tl(5_000),
        });

        // The list's month: entitlement and payments of the month, what is left at its end.
        const summary = valueOf<Summary>(
          world.call("personnel.summary", { month: "2026-12" })
        );
        expect(summary.rows).toEqual([
          {
            id: usta,
            version: expect.any(Number) as number,
            name: "Cemal Usta",
            title: "Usta",
            monthlySalary: tl(30_000),
            entitlement: tl(30_400),
            paid: tl(25_400),
            remaining: tl(5_000),
            jobs: 0,
            work: 0,
            lastJobOn: null,
          },
        ]);
        expect(summary.counts).toEqual({ active: 1, left: 0 });

        // The next month carries the remaining in and accrues the salary again.
        const january = valueOf<Person>(
          world.call("personnel.person", { staff: usta, month: "2027-01" })
        );
        expect(january.figures).toMatchObject({
          carried: tl(5_000),
          entitlement: tl(30_000),
          remaining: tl(35_000),
        });
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "corrects with a signed adjustment, refuses what is wrong and removes a business expense",
    () => {
      const world = createTestWorld({
        now: () => Date.parse("2026-12-15T09:00:00.000Z"),
      });
      try {
        const usta = create(world, { name: "Kalfa", isPlanned: false });
        expect(
          valueOf<Person>(world.call("personnel.person", { staff: usta }))
            .resource
        ).toBeNull();
        // A prorated first month: half the salary taken back.
        valueOf(
          world.call("personnel.adjust", {
            staff: usta,
            month: "2026-12",
            amount: -tl(15_000),
            description: "Kıst maaş: 15 gün",
          })
        );
        expect(
          refusalOf(
            world.call("personnel.adjust", {
              staff: usta,
              month: "2026-12",
              amount: 0,
              description: "Sıfır",
            })
          ).code
        ).toBe("INVALID");
        expect(
          refusalOf(
            world.call("personnel.adjust", {
              staff: usta,
              month: "2026-12",
              amount: 100,
              description: " ",
            })
          ).fields
        ).toEqual(["description"]);
        // A business expense names how it was paid.
        expect(
          refusalOf(
            world.call("personnel.expense.record", {
              staff: usta,
              paidBy: "business",
              expenseType: "travel",
              amount: tl(100),
              date: "2026-12-15",
            })
          ).fields
        ).toEqual(["method"]);
        // An empty till cannot pay cash (domain-treasury's balance check), nothing is written.
        expect(
          refusalOf(
            world.call("personnel.payment.record", {
              staff: usta,
              kind: "advance",
              amount: tl(100),
              date: "2026-12-15",
              method: "cash",
            })
          ).code
        ).toBeTruthy();
        // The bank pays though the program never saw money come in (it does not know the bank).
        const { id: travel } = valueOf<{ id: string; movement: string }>(
          world.call("personnel.expense.record", {
            staff: usta,
            paidBy: "business",
            expenseType: "travel",
            amount: tl(300),
            date: "2026-12-15",
            method: "transfer",
          })
        );
        const ledger = valueOf<Ledger>(
          world.call("personnel.ledger", { staff: usta, month: null })
        );
        expect(ledger.totals).toMatchObject({
          entitlement: tl(15_000),
          paid: 0,
          businessExpenses: tl(300),
          remaining: tl(15_000),
        });
        const row = ledger.rows.find(
          (each) => each.id === travel
        ) as Ledger["rows"][number];
        valueOf(
          world.call("personnel.entry.remove", {
            id: row.id,
            version: row.version,
          })
        );
        expect(
          movements(world).map((each) => [each.amount, each.isReversal])
        ).toEqual([
          [tl(300), true],
          [-tl(300), false],
        ]);
        expect(
          refusalOf(
            world.call("personnel.entry.remove", { id: row.id, version: 2 })
          ).code
        ).toBe("NOT_FOUND");
        expect(
          refusalOf(world.call("personnel.person", { staff: "missing" })).code
        ).toBe("NOT_FOUND");
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "keeps the salary history, lists the ones who left and prints the statement",
    () => {
      const world = createTestWorld({
        now: () => Date.parse("2026-12-15T09:00:00.000Z"),
      });
      try {
        const usta = create(world, { hiredOn: "2026-11-10" });
        const other = create(world, { name: "Ayrılan Usta", salary: 0 });
        valueOf(
          world.call("personnel.pay.set", {
            staff: usta,
            validFrom: "2026-12",
            amount: tl(32_000),
          })
        );
        const person = valueOf<Person>(
          world.call("personnel.person", { staff: usta })
        );
        expect(
          person.salaries.map((each) => [each.validFrom, each.amount])
        ).toEqual([
          ["2026-12", tl(32_000)],
          ["2026-11", tl(30_000)],
        ]);
        expect(person.figures).toMatchObject({
          carried: tl(30_000),
          entitlement: tl(32_000),
          remaining: tl(62_000),
        });
        // The same month again needs the version read.
        expect(
          refusalOf(
            world.call("personnel.pay.set", {
              staff: usta,
              validFrom: "2026-12",
              amount: tl(33_000),
            })
          ).code
        ).toBe("CONFLICT");

        // A card that leaves is listed under Ayrılanlar.
        const card = rowOf(world.call("staff.employee:get", other));
        expect(card).toMatchObject({ hired_on: "2026-12-01", active: true });
        expect(
          save(world, "staff.employee", {
            id: other,
            version: card.version,
            active: false,
          })
        ).toMatchObject({ active: false });
        const left = valueOf<Summary>(
          world.call("personnel.summary", { status: "left" })
        );
        expect(left.rows.map((row) => row.name)).toEqual(["Ayrılan Usta"]);
        expect(left.counts).toEqual({ active: 1, left: 1 });

        // The statement (staff-statement) from the start: two salaries, nothing paid.
        const printed = JSON.stringify(
          valueOf(
            world.call("outputs.render", {
              output: "staff-statement",
              record: usta,
            })
          )
        );
        expect(printed).toContain("Kasım 2026 – Aralık 2026");
        expect(printed).toContain("Kalan alacak");
        const month = JSON.stringify(
          valueOf(
            world.call("outputs.render", {
              output: "staff-statement",
              record: usta,
              params: { month: "2026-12" },
            })
          )
        );
        // Carried in from November, December's salary on its first day.
        expect(month).toContain("Devreden");
        expect(month).toContain("62.000,00 TL");

        // Between two days: a whole month's days are the month, and what is before them is carried.
        const account = (days: object): Ledger =>
          valueOf<Ledger>(
            world.call("personnel.ledger", { staff: usta, ...days })
          );
        const whole = account({ month: "2026-12" });
        const days = account({ from: "2026-12-01", to: "2026-12-31" });
        expect(days.rows).toEqual(whole.rows);
        expect(days.opening).toBe(whole.opening);
        expect(days.totals).toEqual(whole.totals);
        const none = account({ from: "2026-12-02" });
        expect(none.rows).toEqual([]);
        expect(none.opening).toBe(whole.totals.remaining);
        expect(none.totals.remaining).toBe(whole.totals.remaining);
        expect(account({ to: "2026-11-30" }).totals.remaining).toBe(
          whole.opening
        );
        expect(
          JSON.stringify(
            valueOf(
              world.call("outputs.render", {
                output: "staff-statement",
                record: usta,
                params: { from: "2026-12-01", to: "2026-12-15" },
              })
            )
          )
        ).toContain("01.12.2026 – 15.12.2026");
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "posts an approved prim month once to each person and refuses its removal",
    () => {
      const world = createTestWorld({
        now: () => Date.parse("2026-12-20T09:00:00.000Z"),
      });
      try {
        const usta = create(world);
        const posted = valueOf<{
          period: { id: string; version: number };
        }>(
          world.call("commission.period.compute", {
            startsOn: "2026-12-01",
            endsOn: "2026-12-31",
          })
        );
        const month = valueOf<{
          label: string;
          period: { id: string; status: string } | null;
          entries: unknown[];
        }>(world.call("commission.month", { month: "2026-12" }));
        expect(month).toMatchObject({
          label: "Aralık 2026",
          period: { id: posted.period.id, status: "computed" },
          entries: [],
        });
        valueOf(
          world.call("commission.period.approve", {
            id: posted.period.id,
            version: posted.period.version,
          })
        );
        expect(
          valueOf<unknown[]>(
            world.call("personnel.commission", { staff: usta })
          )
        ).toEqual([]);
        expect(
          valueOf<{ period: null }>(
            world.call("commission.month", { month: "2026-11" })
          ).period
        ).toBeNull();
      } finally {
        world.close();
      }
    },
    SLOW
  );
  it(
    "shows a month's prim without writing it, and approves only what was shown",
    () => {
      const world = createTestWorld({
        now: () => Date.parse("2026-12-20T09:00:00.000Z"),
      });
      try {
        create(world);
        const month = (which: string) =>
          world.call("commission.month", { month: which });
        const written = () =>
          world.read(
            "SELECT (SELECT COUNT(*) FROM commission_period) AS periods, (SELECT COUNT(*) FROM data_journal) AS journal"
          );
        const before = written();
        expect(valueOf(month("2026-12"))).toMatchObject({
          period: null,
          totalAmount: 0,
          entries: [],
        });
        expect(written()).toEqual(before);
        const approve = (expected: { staffId: string; amount: number }[]) =>
          world.call("commission.period.approve", {
            month: "2026-12",
            expected,
          });
        expect(
          refusalOf(approve([{ staffId: "gone", amount: 100 }]))
        ).toMatchObject({ code: "CONFLICT", reason: "commissionChanged" });
        expect(written()).toEqual(before);
        valueOf(approve([]));
        expect(valueOf(month("2026-12"))).toMatchObject({
          period: { status: "approved" },
        });
        // Approved once.
        expect(refusalOf(approve([])).code).toBe("PERIOD_LOCKED");
        // Taken back, it is counted from its jobs again and can be approved once more.
        const { id, version } = valueOf<{
          period: { id: string; version: number };
        }>(month("2026-12")).period;
        valueOf(world.call("commission.period.reopen", { id, version }));
        expect(valueOf(month("2026-12"))).toMatchObject({
          period: { status: "computed" },
        });
        valueOf(approve([]));
        // A period of other days covers a part of November: said, not hidden.
        valueOf(
          world.call("commission.period.compute", {
            startsOn: "2026-11-10",
            endsOn: "2026-11-20",
          })
        );
        expect(month("2026-11")).toMatchObject({ ok: false });
      } finally {
        world.close();
      }
    },
    SLOW
  );
  it(
    "covers the edges: skills, no salary, a long service, a debt and an own expense removed",
    () => {
      const world = createTestWorld({
        now: () => Date.parse("2026-12-15T09:00:00.000Z"),
      });
      try {
        const brakes = save(world, "staff.skill", {
          code: "fren",
          name: "Fren",
        });
        const { id: veteran } = valueOf<{ id: string }>(
          world.call("personnel.staff.create", {
            name: "Eski Usta",
            skills: [brakes.id],
            hiredOn: "2000-01-03",
            salary: tl(1_000),
            isPlanned: true,
          })
        );
        const veteranPage = valueOf<
          Person & {
            card: { phone: string; skills: { name: string }[] };
          }
        >(world.call("personnel.person", { staff: veteran }));
        expect(veteranPage.card).toMatchObject({
          title: "",
          phone: "",
          skills: [{ name: "Fren" }],
        });
        // From the start: twenty years at most, what came before carried in.
        const long = valueOf<Ledger & { from: string; to: string }>(
          world.call("personnel.ledger", { staff: veteran })
        );
        expect(long.from).toBe("2007-01");
        expect(long.opening).toBe(tl(1_000) * 84);
        expect(long.rows).toHaveLength(240);

        // A card without a salary or a day of joining: nothing owed, this month alone.
        const bare = save(world, "staff.employee", { name: "Yeni Çırak" });
        expect(
          valueOf<Ledger & { from: string }>(
            world.call("personnel.ledger", { staff: bare.id, month: null })
          )
        ).toMatchObject({ from: "2026-12", opening: 0, rows: [] });
        expect(
          valueOf<Person>(world.call("personnel.person", { staff: bare.id }))
            .monthlySalary
        ).toBeNull();
        expect(
          JSON.stringify(
            valueOf(
              world.call("outputs.render", {
                output: "staff-statement",
                record: bare.id,
              })
            )
          )
        ).toContain("Bu dönemde hareket yok.");

        // An advance beyond what is owed is the person's debt; the statement says so.
        valueOf(
          world.call("personnel.pay.set", {
            staff: bare.id,
            validFrom: "2026-12",
            amount: tl(100),
            note: "Deneme",
          })
        );
        valueOf(
          world.call("personnel.payment.record", {
            staff: bare.id,
            kind: "advance",
            amount: tl(300),
            date: "2026-12-15",
            method: "transfer",
            description: "Acil",
          })
        );
        const debt = valueOf<Person>(
          world.call("personnel.person", { staff: bare.id })
        );
        expect(debt.figures.remaining).toBe(-tl(200));
        expect(
          JSON.stringify(
            valueOf(
              world.call("outputs.render", {
                output: "staff-statement",
                record: bare.id,
                params: { month: "2026-12" },
              })
            )
          )
        ).toContain("Personelin borcu");

        // A skill that is not there is refused; a salary of the same month is replaced with
        // its version; a correction of another month is dated on its first day.
        expect(
          refusalOf(
            world.call("personnel.staff.create", {
              name: "X",
              skills: ["missing"],
              hiredOn: "2026-12-01",
              salary: 0,
              isPlanned: false,
            })
          )
        ).toMatchObject({ code: "NOT_FOUND", reason: "skillNotFound" });
        const december = valueOf<Person>(
          world.call("personnel.person", { staff: bare.id })
        ).salaries[0] as Person["salaries"][number];
        valueOf(
          world.call("personnel.pay.set", {
            staff: bare.id,
            validFrom: "2026-12",
            amount: tl(120),
            version: december.version,
          })
        );
        const { id: november } = valueOf<{ id: string }>(
          world.call("personnel.adjust", {
            staff: bare.id,
            month: "2026-11",
            amount: -tl(10),
            description: "Geçen ay",
          })
        );
        expect(
          valueOf<Ledger>(
            world.call("personnel.ledger", { staff: bare.id, month: "2026-11" })
          ).rows.find((row) => row.id === november)
        ).toMatchObject({ signed: -tl(10) });

        // This month's correction is dated today; an own expense removed moves no money.
        const { id: fix } = valueOf<{ id: string }>(
          world.call("personnel.adjust", {
            staff: bare.id,
            month: "2026-12",
            amount: tl(50),
            description: "Açılış bakiyesi",
          })
        );
        const { id: own } = valueOf<{ id: string; movement: null }>(
          world.call("personnel.expense.record", {
            staff: bare.id,
            paidBy: "staff",
            expenseType: "other",
            amount: tl(20),
            date: "2026-12-14",
          })
        );
        const rows = valueOf<Ledger>(
          world.call("personnel.ledger", { staff: bare.id, month: "2026-12" })
        ).rows;
        expect(rows.find((row) => row.id === fix)).toMatchObject({
          kind: "adjustment",
          signed: tl(50),
        });
        const ownRow = rows.find(
          (row) => row.id === own
        ) as Ledger["rows"][number];
        const before = movements(world).length;
        valueOf(
          world.call("personnel.entry.remove", {
            id: ownRow.id,
            version: ownRow.version,
          })
        );
        expect(movements(world)).toHaveLength(before);

        // A bank account the program made before 7.0 does not go below zero: the first staff
        // payment by transfer lets it.
        const db = writer(world);
        db.prepare(
          "UPDATE treasury_account SET allow_negative = 0 WHERE kind = 'bank'"
        ).run();
        db.close();
        valueOf(
          world.call("personnel.payment.record", {
            staff: bare.id,
            kind: "salary_payment",
            amount: tl(10),
            date: "2026-12-15",
            method: "transfer",
          })
        );
      } finally {
        world.close();
      }
    },
    SLOW
  );
  it(
    "writes the sample's staff only with Personel, the prim only with the commission module",
    () => {
      const without = (...off: string[]) =>
        createTestWorld({
          modules: SERVICE_MODULE_CODES.filter((code) => !off.includes(code)),
        });
      const count = (world: TestWorld, table: string, where = "1"): number =>
        (
          writer(world)
            .prepare(
              `SELECT COUNT(*) AS n FROM ${table} WHERE deleted_at IS NULL AND ${where}`
            )
            .get() as { n: number }
        ).n;
      // Personel without the prim: salaries and payments, no prim entry.
      const noPrim = without("commission");
      try {
        valueOf(noPrim.call("sample.load"));
        expect(count(noPrim, "employee_salary")).toBe(4);
        // Without the prim the person's Prim tab has nothing; the list is searched by name.
        const found = valueOf<Summary>(
          noPrim.call("personnel.summary", { search: "Cemal" })
        );
        expect(found.rows.map((row) => row.name)).toEqual([
          "Cemal Usta (örnek)",
        ]);
        expect(
          valueOf(
            noPrim.call("personnel.commission", {
              staff: (found.rows[0] as Summary["rows"][number]).id,
            })
          )
        ).toEqual([]);
        expect(
          count(noPrim, "employee_ledger_entry", "kind = 'commission'")
        ).toBe(0);
      } finally {
        noPrim.close();
      }
      // The prim without Personel: an approval posts nothing, no staff account is written.
      const noStaff = without("personnel");
      try {
        valueOf(noStaff.call("sample.load"));
        expect(count(noStaff, "employee_salary")).toBe(0);
        const computed = valueOf<{ period: { id: string; version: number } }>(
          noStaff.call("commission.period.compute", {
            startsOn: "2020-01-01",
            endsOn: "2020-01-31",
          })
        );
        valueOf(
          noStaff.call("commission.period.approve", {
            id: computed.period.id,
            version: computed.period.version,
          })
        );
        expect(count(noStaff, "employee_ledger_entry")).toBe(0);
        expect(refusalOf(noStaff.call("personnel.summary", {})).code).toBe(
          "ENGINE_MODULE_OFF"
        );
      } finally {
        noStaff.close();
      }
      // A rule of the user's own is used for the sample's prim; the sample adds none.
      const ruled = createTestWorld();
      try {
        save(ruled, "commission.rule", {
          name: "Kendi kuralım",
          method: "percent",
          rate: 500,
        });
        valueOf(ruled.call("sample.load"));
        expect(count(ruled, "commission_rule")).toBe(1);
        expect(
          count(ruled, "employee_ledger_entry", "kind = 'commission'")
        ).toBeGreaterThan(0);
      } finally {
        ruled.close();
      }
    },
    SLOW
  );

  it(
    "keeps a movement cancelled on a later day on its own, with a row of today that takes it back",
    () => {
      let now = Date.parse("2026-11-20T09:00:00.000Z");
      const world = createTestWorld({ now: () => now });
      try {
        const usta = create(world, { hiredOn: "2026-11-01" });
        for (const method of ["cash", "wire_transfer"])
          valueOf(
            world.call("billing.payment.collect", {
              account: save(world, "party.account", { name: method }).id,
              amount: tl(5_000),
              method,
              accept: ["over_debt"],
            })
          );
        const pay = (
          kind: string,
          amount: number,
          method: string,
          date = "2026-11-20"
        ): string =>
          valueOf<{ id: string }>(
            world.call("personnel.payment.record", {
              staff: usta,
              kind,
              amount: tl(amount),
              date,
              method,
            })
          ).id;
        const spend = (paidBy: string, amount: number): string =>
          valueOf<{ id: string }>(
            world.call("personnel.expense.record", {
              staff: usta,
              paidBy,
              expenseType: "meal",
              amount: tl(amount),
              date: "2026-11-20",
              ...(paidBy === "business" ? { method: "transfer" } : {}),
            })
          ).id;
        const ids = [
          pay("advance", 2_000, "cash"),
          spend("business", 300),
          spend("staff", 100),
        ];
        const ledger = (month: string): Ledger =>
          valueOf<Ledger>(
            world.call("personnel.ledger", { staff: usta, month })
          );
        const remove = (id: string | null | undefined, version = 2) =>
          world.call("personnel.entry.remove", { id, version });
        /** A month as the account, the list, the printout, the cost report and the money say it. */
        const told = (month: string) => ({
          ledger: {
            ...ledger(month),
            rows: ledger(month).rows.map((row) => ({
              ...row,
              isRemovable: null,
              version: null,
            })),
          },
          summary: valueOf<Summary>(world.call("personnel.summary", { month }))
            .rows,
          printed: valueOf<{ html: string }>(
            world.call("outputs.render", {
              output: "staff-statement",
              record: usta,
              params: { month },
            })
          ).html,
          cost: valueOf<{ rows: { values: Record<string, unknown> }[] }>(
            world.call("dashboard.report.page", {
              id: "service.r40",
              request: {
                filters: {
                  period: { from: `${month}-01`, to: `${month}-28` },
                },
                grouping: null,
              },
            })
          ).rows.map(({ values }) => values),
          money: world.read(
            `SELECT a.kind AS account, SUM(m.amount) AS net FROM treasury_movement m
               JOIN treasury_account a ON a.id = m.account_id
              WHERE m.deleted_at IS NULL AND substr(m.date, 1, 7) = ?
              GROUP BY a.kind ORDER BY a.kind`,
            month
          ),
        });
        const november = told("2026-11");

        now = Date.parse("2026-12-10T09:00:00.000Z");
        for (const id of ids) {
          const row = ledger("2026-11").rows.find((each) => each.id === id);
          valueOf(remove(id, row?.version ?? 0));
        }
        expect(told("2026-11")).toEqual(november);
        const december = ledger("2026-12").rows.filter(({ id }) => id !== null);
        expect(
          december.map(({ kindLabel, amount, signed, isRemovable }) => [
            kindLabel,
            amount,
            signed,
            isRemovable,
          ])
        ).toEqual([
          ["Avans / ara ödeme iptali", -tl(2_000), tl(2_000), false],
          ["İşletme masrafı iptali", -tl(300), 0, false],
          ["Kendi cebinden masraf iptali", -tl(100), -tl(100), false],
        ]);
        expect(ledger("2026-11").rows.some((row) => row.isRemovable)).toBe(
          false
        );
        const { cost, money, printed } = told("2026-12");
        expect(cost).toEqual([
          expect.objectContaining({
            paid: -tl(2_000),
            business: -tl(300),
            own: -tl(100),
          }),
        ]);
        expect(money).toEqual([
          { account: "bank", net: tl(300) },
          { account: "cash", net: tl(2_000) },
        ]);
        expect(printed).toContain("Avans / ara ödeme iptali");
        expect(
          movements(world).filter(({ isReversal }) => isReversal)
        ).toHaveLength(2);

        // Neither the movement nor its cancelling is cancelled again, and no money moves.
        for (const { id, version } of [
          ...ledger("2026-11").rows.filter((row) => row.id === ids[0]),
          december[0] as Ledger["rows"][number],
        ])
          expect(refusalOf(remove(id, version ?? 0)).code).toBe("BLOCKED");
        expect(told("2026-12").money).toEqual(money);

        // On its own day it goes without a trace.
        const today = pay("advance", 500, "cash", "2026-12-10");
        valueOf(remove(today));
        expect(
          ledger("2026-12").rows.filter(({ id }) => id !== null)
        ).toHaveLength(3);
      } finally {
        world.close();
      }
    },
    SLOW
  );
});

it(
  "sums what was paid and spent between two days",
  () => {
    const world = createTestWorld({
      now: () => Date.parse("2026-12-20T09:00:00.000Z"),
    });
    try {
      const staff = create(world, { name: "Cemal", salary: tl(40_000) });
      const common = {
        staff,
        date: "2026-12-10",
        method: "cash",
        accept: ["insufficient_balance"],
      };
      valueOf(
        world.call("personnel.payment.record", {
          ...common,
          kind: "advance",
          amount: tl(5_000),
        })
      );
      valueOf(
        world.call("personnel.expense.record", {
          ...common,
          paidBy: "business",
          expenseType: "meal",
          amount: tl(300),
        })
      );
      expect(
        valueOf<Ledger>(
          world.call("personnel.ledger", {
            staff,
            from: "2026-12-05",
            to: "2026-12-15",
          })
        ).totals
      ).toMatchObject({ paid: tl(5_000), businessExpenses: tl(300) });
    } finally {
      world.close();
    }
  },
  SLOW
);
