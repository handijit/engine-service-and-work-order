import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import {
  deliver,
  refusalOf,
  reportRows,
  save,
  setLabour,
  SLOW,
  valueOf,
} from "../support/world";

type Line = {
  staffId: string;
  kind: string;
  amount: number;
  baseAmount: number | null;
  jobId: string | null;
  note: string;
};
type Computed = {
  period: {
    id: string;
    version: number;
    label: string;
    totalAmount: number;
    status: string;
  };
  lines: Line[];
  warnings: { code: string }[];
};

/** A TL amount as a line's unit price (`price4`). */
const price = (lira: number): number => lira * 10_000;

// S15 (engine document section 9): domain-commission's P1–P8 through the engine's work orders,
// across November and December 2026 (and January for the carried deduction).
describe("S15: a prim period from the work orders", () => {
  it(
    "pays the job's labour to its one usta, takes a return back, rounds once, carries and locks",
    () => {
      let now = Date.parse("2026-11-05T09:00:00.000Z");
      const world = createTestWorld({ now: () => now });
      const on = (day: string): void => {
        now = Date.parse(`${day}T09:00:00.000Z`);
      };
      try {
        const customer = save(world, "party.account", {
          name: "Filo Müşterisi",
          kind: "corporate",
        });
        const car = save(world, "vehicle.profile", {
          plate: "34 PRM 15",
          owner: customer.id,
        });
        const [a, b, c] = ["Usta A", "Usta B", "Usta C"].map((name) =>
          save(world, "staff.employee", { name })
        ) as unknown as [{ id: string }, { id: string }, { id: string }];
        const type = (code: string) =>
          save(world, "workorder.type", {
            code,
            name: code,
          });
        const mechanic = type("MEKANIK");
        const tyres = type("LASTIK");
        const electric = type("ELEKTRIK");
        // A rule without its number says which one is missing.
        for (const [method, field] of [
          ["percent", "rate"],
          ["per_job", "amount"],
        ])
          expect(
            refusalOf(
              world.call("commission.rule:save", { name: "Boş", method })
            ).fields
          ).toEqual([field]);
        save(world, "commission.rule", {
          name: "İşçilik %10",
          method: "percent",
          rate: 1000,
          return_window_days: 30,
        });
        const perJob = save(world, "commission.rule", {
          name: "Lastik iş başı",
          method: "per_job",
          amount: 10_000,
          repair_types: [tyres.id],
        });
        expect(perJob).toMatchObject({ rate: null, repair_types: [tyres.id] });
        save(world, "commission.rule", {
          name: "Elektrik %12,5",
          method: "percent",
          rate: 1250,
          repair_types: [electric.id],
        });

        /** A job of one labour (staff, lira) handed over today, its VAT on top. */
        const job = (
          typeId: string,
          employee: string,
          lira: number
        ): string => {
          const order = save(world, "workorder.work-order", {
            type: typeId,
            account: customer.id,
            object: car.object,
          });
          setLabour(world, order.id, { unitPrice: price(lira), employee });
          deliver(world, order.id, { vatIncluded: false });
          return order.id;
        };
        /** A return job of an earlier one, opened and confirmed today, its labour done. */
        const returnOf = (earlier: string, employee: string): string => {
          const order = save(world, "workorder.work-order", {
            type: mechanic.id,
            account: customer.id,
            object: car.object,
          });
          const linked = valueOf<number>(
            world.call("workorder.repeat.link", {
              id: order.id,
              version: order.version,
              repeatOf: earlier,
            })
          );
          valueOf(
            world.call("workorder.returnJob.confirm", {
              id: order.id,
              version: linked,
              returnJob: true,
            })
          );
          setLabour(world, order.id, { unitPrice: price(1_000), employee });
          deliver(world, order.id, { vatIncluded: false });
          return order.id;
        };

        // November.
        on("2026-11-05");
        const j1 = job(mechanic.id, a.id, 2_000);
        on("2026-11-12");
        // P1: 40.000 of labour (VAT left out): 4.000.
        const j3 = job(mechanic.id, b.id, 40_000);
        // P3's job: 38.000, 3.800.
        job(mechanic.id, a.id, 38_000);
        // P7: a tyre job's 100, whatever its labour.
        const tyreJob = job(tyres.id, a.id, 1_500);
        // P6's earlier job.
        on("2026-11-20");
        const j0 = job(mechanic.id, c.id, 2_000);
        // P2, P3: j1 comes back; the return's own labour is neither a base nor a job.
        on("2026-11-21");
        returnOf(j1, a.id);

        on("2026-12-01");
        const november = valueOf<Computed>(
          world.call("commission.period.compute", {
            startsOn: "2026-11-01",
            endsOn: "2026-11-30",
            label: "Kasım 2026",
          })
        );
        expect(november.warnings).toEqual([]);
        const sum = (lines: Line[], staffId: string, kind?: string) =>
          lines
            .filter(
              (line) =>
                line.staffId === staffId &&
                (kind === undefined || line.kind === kind)
            )
            .reduce((total, line) => total + line.amount, 0);
        const forJob = (lines: Line[], jobId: string) =>
          lines
            .filter((line) => line.jobId === jobId)
            .map((line) => line.amount);
        expect(forJob(november.lines, j3)).toEqual([400_000]);
        expect(forJob(november.lines, tyreJob)).toEqual([10_000]);
        expect(
          november.lines.find((line) => line.kind === "deduction")
        ).toMatchObject({ staffId: a.id, amount: -20_000, jobId: j1 });
        // A: 200 + 3.800 − 200 (P3) and the tyre job's 100.
        expect(sum(november.lines, a.id) - 10_000).toBe(380_000);
        expect(sum(november.lines, c.id)).toBe(20_000);
        // Computing again changes nothing; the approval locks the month.
        const again = valueOf<Computed>(
          world.call("commission.period.compute", {
            id: november.period.id,
            version: november.period.version,
          })
        );
        expect(again.period.totalAmount).toBe(november.period.totalAmount);
        const approved = valueOf<{ version: number; status: string }>(
          world.call("commission.period.approve", {
            id: november.period.id,
            version: again.period.version,
          })
        );
        expect(approved.status).toBe("approved");

        // December: j0 comes back (P4, P6: deducted here though November is locked), P8.
        on("2026-12-02");
        returnOf(j0, c.id);
        on("2026-12-10");
        job(mechanic.id, c.id, 1_500);
        // P8: 12,5 % of 1.234,60 is 154,325, rounded once to 154,33.
        const wire = job(electric.id, b.id, 1_234.6);
        on("2027-01-02");
        const december = valueOf<Computed>(
          world.call("commission.period.compute", {
            startsOn: "2026-12-01",
            endsOn: "2026-12-31",
          })
        );
        // A period without a name is named in Turkish: the month, or its days.
        expect(december.period.label).toBe("Aralık 2026");
        expect(forJob(december.lines, wire)).toEqual([15_433]);
        expect(sum(december.lines, c.id, "deduction")).toBe(-20_000);
        expect(sum(december.lines, c.id, "carry_out")).toBe(5_000);
        expect(sum(december.lines, c.id)).toBe(0);
        valueOf(
          world.call("commission.period.approve", {
            id: december.period.id,
            version: december.period.version,
          })
        );
        const january = valueOf<Computed>(
          world.call("commission.period.compute", {
            startsOn: "2027-01-01",
            endsOn: "2027-01-31",
          })
        );
        expect(
          january.lines.filter((line) => line.kind === "carry_in")
        ).toMatchObject([
          {
            staffId: c.id,
            amount: -5_000,
            note: "Aralık 2026 döneminden devreden kesinti",
          },
        ]);

        // A locked period refuses a new computation; it is printed. Its payables are in each
        // person's account (Personel, 7.0): November's, posted on its last day.
        expect(
          refusalOf(
            world.call("commission.period.compute", {
              id: november.period.id,
              version: approved.version,
            })
          )
        ).toMatchObject({ code: "PERIOD_LOCKED", reason: "periodLocked" });
        const primOf = (staff: string, month: string): number =>
          valueOf<{ rows: { kind: string; amount: number; date: string }[] }>(
            world.call("personnel.ledger", { staff, month })
          )
            .rows.filter((row) => row.kind === "commission")
            .reduce((total, row) => total + row.amount, 0);
        expect(primOf(c.id, "2026-11")).toBe(sum(november.lines, c.id));
        expect(
          [a, b, c].reduce(
            (total, each) => total + primOf(each.id, "2026-11"),
            0
          )
        ).toBe(november.period.totalAmount);
        // December pays c nothing (the deduction carries out): no entry of 0 is written.
        expect(primOf(c.id, "2026-12")).toBe(0);
        // Its approval taken back, December leaves the accounts; approved again it is there once.
        const periodOf = (month: string) =>
          valueOf<{ period: { id: string; version: number } }>(
            world.call("commission.month", { month })
          ).period;
        const back = (month: string) => {
          const { id, version } = periodOf(month);
          return world.call("commission.period.reopen", { id, version });
        };
        expect(primOf(b.id, "2026-12")).toBe(15_433);
        valueOf(back("2026-12"));
        expect(primOf(b.id, "2026-12")).toBe(0);
        const redone = periodOf("2026-12");
        valueOf(world.call("commission.period.approve", redone));
        expect(primOf(b.id, "2026-12")).toBe(15_433);
        // One paid meanwhile is not taken from under the payment.
        valueOf(
          world.call("personnel.payment.record", {
            staff: b.id,
            kind: "salary_payment",
            amount: primOf(b.id, "2026-11") + 15_433,
            method: "cash",
            date: "2027-01-02",
            accept: ["insufficient_balance"],
          })
        );
        expect(refusalOf(back("2026-12"))).toMatchObject({
          reason: "commissionPaid",
        });
        expect(primOf(b.id, "2026-12")).toBe(15_433);
        // Personel's wizard reads a month by its work orders: December's deduction of c is on
        // the earlier job it takes back, January's carried deduction on no work order.
        type Month = {
          entries: {
            staffId: string;
            deductionAmount: number;
            payableAmount: number;
            workOrders: {
              reference: string;
              baseAmount: number;
              amount: number;
            }[];
          }[];
        };
        const decemberOf = valueOf<Month>(
          world.call("commission.month", { month: "2026-12" })
        ).entries.find((entry) => entry.staffId === c.id);
        expect(decemberOf?.payableAmount).toBe(0);
        expect(
          decemberOf?.workOrders.reduce(
            (total, order) => total + order.amount,
            0
          )
        ).toBe(0);
        const januaryOf = valueOf<Month>(
          world.call("commission.month", { month: "2027-01" })
        ).entries.find((entry) => entry.staffId === c.id);
        expect(januaryOf?.workOrders).toContainEqual({
          reference: "Aralık 2026 döneminden devreden kesinti",
          workOrderId: null,
          baseAmount: 0,
          amount: -5_000,
        });
        const periods = valueOf<{ label: string }[]>(
          world.call("commission.period.list")
        );
        expect(periods.map((period) => period.label)).toEqual([
          "Ocak 2027",
          "Aralık 2026",
          "Kasım 2026",
        ]);
        const statement = valueOf<{ entries: { staffId: string }[] }>(
          world.call("commission.statement", {
            id: november.period.id,
            employee: a.id,
          })
        );
        expect(statement.entries.map((entry) => entry.staffId)).toEqual([a.id]);
        expect(
          valueOf<{ entries: unknown[] }>(
            world.call("commission.statement", { id: december.period.id })
          ).entries
        ).toHaveLength(2);
        const printed = valueOf<{ html: string }>(
          world.call("outputs.render", {
            output: "commission-statement",
            record: november.period.id,
            params: { employee: b.id },
          })
        );
        expect(printed.html).toContain("Usta B");
        expect(printed.html).not.toContain("Usta C");
        // A line's source is its work order's code, never an id.
        expect(printed.html).toMatch(/IE\d{6}/);
        expect(printed.html).not.toMatch(
          /[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}/
        );
        expect(
          valueOf<{ html: string }>(
            world.call("outputs.render", {
              output: "commission-statement",
              record: december.period.id,
            })
          ).html
        ).toContain("Usta C");
        expect(
          refusalOf(world.call("commission.statement", { id: "yok" }))
        ).toMatchObject({ code: "NOT_FOUND", reason: "periodNotFound" });

        // R24 over November: each one's jobs (A's return among them) and labour; the prim is
        // Personel's (7.0), in R40 (Personel maliyeti) as the approved month's.
        const staff = reportRows(world, "R24", {
          period: { from: "2026-11-01", to: "2026-11-30" },
        });
        const of = (name: string) => staff.find((row) => row.name === name);
        expect(of("Usta A")).toMatchObject({
          jobs: 4,
          // 2.000 + 38.000 + 1.500 + the return's 1.000.
          labour_net: 4_250_000,
          returns: 1,
        });
        expect(of("Usta A")).not.toHaveProperty("prim");
        expect(of("Usta B")).toMatchObject({
          jobs: 1,
          labour_net: 4_000_000,
          returns: 0,
        });
        expect(of("Usta C")).toMatchObject({ jobs: 1 });
        const cost = reportRows(world, "R40", {
          period: { from: "2026-11-01", to: "2026-11-30" },
        });
        const primOfRow = (name: string) =>
          cost.find((row) => row.name === name)?.prim;
        expect(primOfRow("Usta A")).toBe(390_000);
        expect(primOfRow("Usta B")).toBe(400_000);
        expect(primOfRow("Usta C")).toBe(20_000);
        // R08: both repeat jobs, each with its earlier job and the days between.
        const repeats = reportRows(world, "R08", {});
        expect(repeats.map((row) => [row.day, row.days]).sort()).toEqual([
          ["2026-11-21", 16],
          ["2026-12-02", 12],
        ]);
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
