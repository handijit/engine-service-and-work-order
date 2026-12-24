import { allocate, asKurus, sum } from "@handijitcom/decimal";
import type { CoverageType } from "@handijitcom/domain-work-order";

/** A counted work order line as the payer split reads it (amounts net of VAT, kuruş). */
type SplitLine = {
  readonly id: string;
  readonly description: string;
  readonly quantity: number;
  readonly unitCode: string | null;
  readonly unitPrice: number;
  readonly discountRate: number;
  readonly vatRate: number;
  readonly net: number;
};

/** A draft's line: a work order line as it is, or a share of the job at one VAT rate. */
type PlanLine =
  | { readonly kind: "line"; readonly line: SplitLine }
  | {
      readonly kind: "share";
      /** Which share: the payer's of the job, or the customer's rest of it. */
      readonly share: "covered" | "deductible" | "cap";
      readonly vatRate: number;
      /** Net of VAT, kuruş. */
      readonly amount: number;
    };

/** A draft to open: whose it is and its lines. */
type DraftPlan = {
  readonly payer: "customer" | "payer";
  readonly lines: readonly PlanLine[];
};

/** The coverage the split reads (domain-work-order's `WorkOrderCoverage`). */
type SplitCoverage = {
  readonly type: CoverageType;
  readonly capAmount: number | null;
  readonly deductible: number | null;
};

/** The lines' nets by VAT rate, in the order the rates first appear. */
const byRate = (lines: readonly SplitLine[]): [number, number][] => {
  const rates = new Map<number, number>();
  for (const line of lines)
    rates.set(line.vatRate, (rates.get(line.vatRate) ?? 0) + line.net);
  return [...rates.entries()];
};

/** Share lines with something in them. */
const shareLines = (
  share: "covered" | "deductible" | "cap",
  amounts: readonly (readonly [number, number])[]
): PlanLine[] =>
  amounts
    .filter(([, amount]) => amount > 0)
    .map(([vatRate, amount]) => ({ kind: "share", share, vatRate, amount }));

/** A draft with something to pay; one whose lines come to nothing is not opened (section 5.2). */
const draft = (
  payer: DraftPlan["payer"],
  lines: readonly PlanLine[]
): DraftPlan[] =>
  lines.some((line) =>
    line.kind === "line" ? line.line.net > 0 : line.amount > 0
  )
    ? [{ payer, lines }]
    : [];

/**
 * The payer split of a work order (engine document section 5.2): its lines into the drafts of the
 * customer and of the payer by the coverage type, which covers the whole job. N is the lines' net
 * of VAT.
 *
 * - `paid`: one draft to the customer, N.
 * - `fleet`: the payer (the parent account) `min(N, cap)`; the customer what passes the cap.
 * - `insurance`: the insurer `max(0, min(N − deductible, cap))`; the customer the deductible and
 *   what passes the cap.
 * - `warranty`, `contract`, `free_revisit`: no draft; the customer pays nothing (the brand's claim
 *   and the contract's accrual are their own modules').
 *
 * The payer's part, and the customer's rest of it, are shared over the lines' VAT rates with
 * `largestShare`; when the payer takes all of it (or none) the lines go as they are. So the
 * drafts' nets add up to N (section 3.4, invariant 6).
 */
const splitPayers = (
  coverage: SplitCoverage,
  lines: readonly SplitLine[]
): DraftPlan[] => {
  if (["warranty", "contract", "free_revisit"].includes(coverage.type))
    return [];
  const asIs = lines.map((line): PlanLine => ({ kind: "line", line }));
  if (coverage.type === "paid") return draft("customer", asIs);
  const net = sum(lines.map((line) => line.net));
  const afterDeductible =
    coverage.type === "insurance"
      ? Math.max(0, net - (coverage.deductible ?? 0))
      : net;
  const payerPart =
    coverage.capAmount === null
      ? afterDeductible
      : Math.min(afterDeductible, coverage.capAmount);
  if (payerPart === net) return draft("payer", asIs);
  if (payerPart === 0) return draft("customer", asIs);
  // The payer's part over the rates by their nets (`largestShare`); the customer the rest of each.
  const rates = byRate(lines);
  const parts = allocate(
    asKurus(payerPart),
    rates.map(([, each]) => each),
    "largestShare"
  );
  return [
    ...draft(
      "payer",
      shareLines(
        "covered",
        rates.map(([vatRate], index) => [vatRate, parts[index] as number])
      )
    ),
    ...draft(
      "customer",
      shareLines(
        coverage.type === "insurance" ? "deductible" : "cap",
        rates.map(([vatRate, each], index) => [
          vatRate,
          each - (parts[index] as number),
        ])
      )
    ),
  ];
};

export type { DraftPlan, PlanLine, SplitCoverage, SplitLine };
export { splitPayers };
