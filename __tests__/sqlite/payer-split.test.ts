import { splitPayers } from "@handijitcom/engine-service-and-work-order/sqlite";
import type { SplitLine } from "@handijitcom/engine-service-and-work-order/sqlite";
import { describe, expect, it } from "vitest";

const line = (id: string, net: number, vatRate: number): SplitLine => ({
  id,
  description: id,
  quantity: 10_000,
  unitCode: "C62",
  unitPrice: net * 100,
  discountRate: 0,
  vatRate,
  net,
  coverageIncluded: true,
});
const net = (plan: { lines: readonly unknown[] }) =>
  (plan.lines as { kind: string; amount?: number; line?: SplitLine }[]).reduce(
    (total, item) =>
      total +
      (item.kind === "share"
        ? (item.amount as number)
        : (item.line as SplitLine).net),
    0
  );

// Section 5.2, the money rule of the payer split: shares over the VAT rates.
describe("the payer split", () => {
  it("shares a capped part over the rates and gives the customer the rest", () => {
    const lines = [
      line("a", 60_000, 2000),
      line("b", 40_000, 1000),
      line("c", 20_000, 2000),
    ];
    const plans = splitPayers(
      { type: "fleet", capAmount: 50_000, deductible: null },
      lines
    );
    expect(plans.map((plan) => plan.payer)).toEqual(["payer", "customer"]);
    expect(plans[0]?.lines).toEqual([
      { kind: "share", share: "covered", vatRate: 2000, amount: 33_334 },
      { kind: "share", share: "covered", vatRate: 1000, amount: 16_666 },
    ]);
    expect(plans.map(net)).toEqual([50_000, 70_000]);
  });

  it("leaves a rate out when its share is nothing and gives all to the customer past the deductible", () => {
    const lines = [line("a", 99_999, 2000), line("b", 1, 1000)];
    const [payer, customer] = splitPayers(
      { type: "insurance", capAmount: null, deductible: 99_999 },
      lines
    );
    expect(payer?.lines).toEqual([
      { kind: "share", share: "covered", vatRate: 2000, amount: 1 },
    ]);
    expect(customer?.lines).toEqual([
      { kind: "share", share: "deductible", vatRate: 2000, amount: 99_998 },
      { kind: "share", share: "deductible", vatRate: 1000, amount: 1 },
    ]);
    expect(
      splitPayers(
        { type: "insurance", capAmount: null, deductible: 200_000 },
        lines
      )
    ).toEqual([
      {
        payer: "customer",
        lines: lines.map((item) => ({ kind: "line", line: item })),
      },
    ]);
    expect(
      splitPayers(
        { type: "free_revisit", capAmount: null, deductible: null },
        lines
      )
    ).toEqual([]);
    expect(
      splitPayers({ type: "paid", capAmount: null, deductible: null }, [
        line("z", 0, 2000),
      ])
    ).toEqual([]);
  });

  // A job of a published version may have rows its coverage leaves out.
  it("gives the customer the rows the coverage does not take", () => {
    const own = { ...line("own", 20_000, 2000), coverageIncluded: false };
    const lines = [line("a", 60_000, 2000), own, line("b", 40_000, 1000)];
    const split = (type: string, capAmount: number | null = null) =>
      splitPayers(
        { type: type as "fleet", capAmount, deductible: null },
        lines
      );
    for (const type of ["warranty", "contract"])
      expect(split(type)).toEqual([
        { payer: "customer", lines: [{ kind: "line", line: own }] },
      ]);
    expect(split("free_revisit")).toEqual([]);
    expect(split("paid").map(net)).toEqual([120_000]);
    expect(split("fleet").map((plan) => [plan.payer, net(plan)])).toEqual([
      ["payer", 100_000],
      ["customer", 20_000],
    ]);
    expect(split("fleet", 30_000).map(net)).toEqual([30_000, 90_000]);
  });
});
