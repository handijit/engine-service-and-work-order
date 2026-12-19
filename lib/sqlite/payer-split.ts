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
  readonly coverageIncluded: boolean;
};

/** A draft's line: a work order line as it is, or a share of the covered lines at one VAT rate. */
type PlanLine =
  | { readonly kind: "line"; readonly line: SplitLine }
  | {
      readonly kind: "share";
      /** Which share: the payer's of the covered lines, or the customer's rest of them. */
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

/** The covered lines' nets by VAT rate, in the order the rates first appear. */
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
 * The payer split of a work order (engine document section 5.2): its counted lines into the
 * drafts of the customer and of the payer by the coverage type. K is the covered lines' net, D
 * the others', both net of VAT.
 *
 * - `paid`: one draft to the customer, K + D.
 * - `fleet`: the payer (the parent account) `min(K, cap)`; the customer D and what passes the cap.
 * - `insurance`: the insurer `max(0, min(K − deductible, cap))`; the customer D, the deductible
 *   and what passes the cap.
 * - `warranty`, `contract`: the customer D; K is not invoiced (the brand claim and the contract's
 *   accrual are not in this engine's chain yet).
 * - `free_revisit`: no draft.
 *
 * The payer's part of K, and the customer's rest of it, are shared over the covered lines' VAT
 * rates with `largestShare`; when the payer takes all of K (or none of it) the covered lines go
 * as they are. So the drafts' nets add up to K + D (paid, fleet, insurance) or D (section 3.4,
 * invariant 6).
 */
const splitPayers = (
  coverage: SplitCoverage,
  lines: readonly SplitLine[]
): DraftPlan[] => {
  if (coverage.type === "free_revisit") return [];
  const asIs = (list: readonly SplitLine[]): PlanLine[] =>
    list.map((line) => ({ kind: "line", line }));
  const covered = lines.filter((line) => line.coverageIncluded);
  const uncovered = lines.filter((line) => !line.coverageIncluded);
  if (coverage.type === "paid") return draft("customer", asIs(lines));
  if (coverage.type === "warranty" || coverage.type === "contract")
    return draft("customer", asIs(uncovered));
  const k = sum(covered.map((line) => line.net));
  const afterDeductible =
    coverage.type === "insurance"
      ? Math.max(0, k - (coverage.deductible ?? 0))
      : k;
  const payerPart =
    coverage.capAmount === null
      ? afterDeductible
      : Math.min(afterDeductible, coverage.capAmount);
  if (payerPart === k)
    return [
      ...draft("payer", asIs(covered)),
      ...draft("customer", asIs(uncovered)),
    ];
  if (payerPart === 0) return draft("customer", asIs(lines));
  // The payer's part over the rates by their nets (`largestShare`); the customer the rest of each.
  const rates = byRate(covered);
  const parts = allocate(
    asKurus(payerPart),
    rates.map(([, net]) => net),
    "largestShare"
  );
  const payerShares = rates.map(
    ([vatRate], index) => [vatRate, parts[index] as number] as const
  );
  return [
    ...draft("payer", shareLines("covered", payerShares)),
    ...draft("customer", [
      ...asIs(uncovered),
      ...shareLines(
        coverage.type === "insurance" ? "deductible" : "cap",
        rates.map(
          ([vatRate, net], index) =>
            [
              vatRate,
              net - (payerShares[index] as readonly [number, number])[1],
            ] as const
        )
      ),
    ]),
  ];
};

export type { DraftPlan, PlanLine, SplitCoverage, SplitLine };
export { splitPayers };
