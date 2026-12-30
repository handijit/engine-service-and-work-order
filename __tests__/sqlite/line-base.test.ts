import { calculateCommercialDocument } from "@handijitcom/domain-commercial-document";
import type { LineInput } from "@handijitcom/domain-commercial-document";
import { expect, it } from "vitest";

import { lineBase } from "../../lib/sqlite/order-amount";

type Line = {
  readonly quantity: number;
  readonly unitPrice: number;
  readonly discountRate: number;
  readonly vatRate: number;
};

/** What a document's rows come to without their VAT: a job's lines stand in one document. */
const paperBases = (lines: readonly Line[], pricesIncludeVat: boolean) =>
  calculateCommercialDocument({
    date: "2026-12-30",
    pricesIncludeVat,
    lines: lines.map(({ discountRate, ...line }) => ({
      ...line,
      discountRates: discountRate > 0 ? [discountRate] : [],
    })) as unknown as LineInput[],
  }).result.lines.map(({ base }) => Number(base));

// Whole and broken quantities, prices to a ten-thousandth, lines with a discount of their own and
// every VAT rate, mixed; the same on every run.
const LINES: readonly Line[] = Array.from({ length: 6000 }, (_, step) => ({
  quantity: step % 3 === 0 ? ((step * 7919) % 200_000) + 1 : 10_000,
  unitPrice: (step * 104_729) % (step % 2 === 0 ? 90_000_000 : 40_000),
  discountRate: step % 4 === 0 ? (step * 37) % 10_001 : 0,
  vatRate: [0, 100, 1000, 1800, 2000][step % 5] as number,
}));

it.each([
  ["with their VAT", true],
  ["without their VAT", false],
])(
  "a line's amount is its paper's to the kuruş, prices %s",
  (_, isVatIncluded) => {
    for (let at = 0; at < LINES.length; at += 12) {
      const job = LINES.slice(at, at + 12);
      expect(
        job.map((line) => lineBase(line as never, isVatIncluded)),
        JSON.stringify(job)
      ).toEqual(paperBases(job, isVatIncluded));
    }
  }
);
