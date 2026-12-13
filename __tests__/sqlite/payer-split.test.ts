import { splitPayers } from "@handijitcom/engine-service-and-work-order/sqlite";
import type { SplitLine } from "@handijitcom/engine-service-and-work-order/sqlite";
import { describe, expect, it } from "vitest";

const line = (
  id: string,
  net: number,
  vatRate: number,
  covered = true
): SplitLine => ({
  id,
  description: id,
  quantity: 10_000,
  unitCode: "C62",
  unitPrice: net * 100,
  discountRate: 0,
  vatRate,
  net,
  coverageIncluded: covered,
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

// Section 5.2 (K-1), the money rule of the payer split: shares over the VAT rates.
describe("the payer split", () => {
  it("shares a capped part over the covered rates and gives the customer the rest", () => {
    const lines = [
      line("a", 60_000, 2000),
      line("b", 40_000, 1000),
      line("c", 5_000, 2000, false),
    ];
    const plans = splitPayers(
      { type: "fleet", capAmount: 50_000, deductible: null },
      lines
    );
    expect(plans.map((plan) => plan.payer)).toEqual(["payer", "customer"]);
    expect(plans[0]?.lines).toEqual([
      { kind: "share", share: "covered", vatRate: 2000, amount: 30_000 },
      { kind: "share", share: "covered", vatRate: 1000, amount: 20_000 },
    ]);
    expect(plans.map(net)).toEqual([50_000, 55_000]);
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
});
