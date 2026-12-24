import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import {
  deliver,
  reportPage,
  reportRows,
  rowOf,
  save,
  setLabour,
  SLOW,
  valueOf,
} from "../support/world";
import type { Row } from "../support/world";

type Coverage = {
  coverage_type: string;
  payer?: string;
  cap_amount?: number;
  deductible?: number;
};

// S13 (engine document section 9): five jobs of 11.500,00 TL and its VAT on top, 20 %, each handed
// over with its invoices by its coverage type, which covers the whole job.
describe("S13: the payer split", () => {
  it(
    "invoices each coverage type as section 5.2 splits it and keeps invariant 6",
    () => {
      const world = createTestWorld({
        now: () => Date.parse("2026-11-12T09:00:00.000Z"),
      });
      try {
        const account = (name: string): Row =>
          save(world, "party.account", { name, kind: "corporate" });
        const owner = account("Ayşe Yılmaz");
        const insurer = account("Güven Sigorta");
        const fleet = account("Hızlı Lojistik");
        const type = save(world, "workorder.type", {
          code: "ONR",
          name: "Onarım",
        });
        const invoicesOf = (coverage: Coverage): Row[] => {
          const order = save(world, "workorder.work-order", {
            type: type.id,
            account: owner.id,
            ...coverage,
          });
          setLabour(world, order.id, { unitPrice: 100_000_000 });
          valueOf(
            world.call("workorder.line.add", {
              workOrder: order.id,
              description: "Kapı",
              quantity: 10_000,
              unitPrice: 15_000_000,
            })
          );
          return deliver(world, order.id, {
            vatIncluded: false,
            invoice: true,
          }).invoices.map((id) => rowOf(world.call("billing.invoice:get", id)));
        };
        const amounts = (rows: Row[]) =>
          rows.map((row) => ({
            account: row.account,
            subtotal: row.subtotal,
            vat: row.vat_total,
          }));

        expect(amounts(invoicesOf({ coverage_type: "paid" }))).toEqual([
          { account: owner.id, subtotal: 1_150_000, vat: 230_000 },
        ]);
        const insured = invoicesOf({
          coverage_type: "insurance",
          payer: insurer.id,
          deductible: 100_000,
        });
        expect(amounts(insured)).toEqual([
          { account: insurer.id, subtotal: 1_050_000, vat: 210_000 },
          { account: owner.id, subtotal: 100_000, vat: 20_000 },
        ]);
        const fleetInvoices = invoicesOf({
          coverage_type: "fleet",
          payer: fleet.id,
          cap_amount: 500_000,
        });
        expect(amounts(fleetInvoices)).toEqual([
          { account: fleet.id, subtotal: 500_000, vat: 100_000 },
          { account: owner.id, subtotal: 650_000, vat: 130_000 },
        ]);
        // A free coverage frees the whole job: the customer gets no invoice and owes nothing.
        for (const coverage_type of ["warranty", "contract"])
          expect(invoicesOf({ coverage_type })).toEqual([]);
        // Section 3.4, invariant 6: the whole job on insurance and fleet orders.
        for (const split of [insured, fleetInvoices])
          expect(
            split.reduce((total, row) => total + (row.subtotal as number), 0)
          ).toBe(1_150_000);
        // R20 opens grouped by coverage: one order of each type, each 11.500,00 + VAT.
        expect(
          reportRows(world, "R20")
            .map((row) => [row.coverage_label, row.count, row.net, row.gross])
            .sort()
        ).toEqual(
          ["Filo", "Garantili", "Sigortalı", "Sözleşmeli", "Ücretli"].map(
            (label) => [label, 1, 1_150_000, 1_380_000]
          )
        );
        expect(reportPage(world, "R20", { coverage: "insurance" }).total).toBe(
          1
        );
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
