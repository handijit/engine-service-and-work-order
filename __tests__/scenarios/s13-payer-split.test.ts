import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import {
  reportPage,
  reportRows,
  rowOf,
  save,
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

// S13 (engine document section 9; FAZ4 section 7 R4: without the brand claim's line, which comes
// with `warranty` in wave 2): five work orders with the same lines, K = 10.000,00 TL inside the
// coverage and D = 1.500,00 TL outside it, VAT 20 %, each drafted by its coverage type.
describe("S13: the payer split", () => {
  it(
    "drafts each coverage type as section 5.2 splits it and keeps invariant 6",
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
          stage_set: "standart",
        });
        const drafts = (coverage: Coverage): Row[] => {
          const order = save(world, "workorder.work-order", {
            type: type.id,
            account: owner.id,
            ...coverage,
          });
          for (const [description, unitPrice, coverageIncluded] of [
            ["Kaporta onarımı", 100_000_000, true],
            ["Müşteri isteği: cila", 15_000_000, false],
          ] as const)
            valueOf(
              world.call("workorder.line.add", {
                workOrder: order.id,
                kind: "labour",
                description,
                quantity: 10_000,
                unitPrice,
                vatRate: 2000,
                coverageIncluded,
              })
            );
          for (const transition of ["start", "complete"])
            valueOf(
              world.call("workorder.transition", {
                id: order.id,
                version: rowOf(world.call("workorder.work-order:get", order.id))
                  .version,
                transition,
              })
            );
          return valueOf<string[]>(
            world.call("billing.invoice.fromWorkOrder", { workOrder: order.id })
          ).map((id) => rowOf(world.call("billing.invoice:get", id)));
        };
        const amounts = (rows: Row[]) =>
          rows.map((row) => ({
            account: row.account,
            subtotal: row.subtotal,
            vat: row.vat_total,
          }));

        expect(amounts(drafts({ coverage_type: "paid" }))).toEqual([
          { account: owner.id, subtotal: 1_150_000, vat: 230_000 },
        ]);
        const insured = drafts({
          coverage_type: "insurance",
          payer: insurer.id,
          deductible: 100_000,
        });
        expect(amounts(insured)).toEqual([
          { account: insurer.id, subtotal: 900_000, vat: 180_000 },
          { account: owner.id, subtotal: 250_000, vat: 50_000 },
        ]);
        const fleetDrafts = drafts({
          coverage_type: "fleet",
          payer: fleet.id,
          cap_amount: 500_000,
        });
        expect(amounts(fleetDrafts)).toEqual([
          { account: fleet.id, subtotal: 500_000, vat: 100_000 },
          { account: owner.id, subtotal: 650_000, vat: 130_000 },
        ]);
        expect(amounts(drafts({ coverage_type: "warranty" }))).toEqual([
          { account: owner.id, subtotal: 150_000, vat: 30_000 },
        ]);
        expect(amounts(drafts({ coverage_type: "contract" }))).toEqual([
          { account: owner.id, subtotal: 150_000, vat: 30_000 },
        ]);
        // Section 3.4, invariant 6: K + D on paid, insurance and fleet orders.
        for (const split of [insured, fleetDrafts])
          expect(
            split.reduce((total, row) => total + (row.subtotal as number), 0)
          ).toBe(1_150_000);
        // No brand claim row yet (R4: `warranty`, wave 2).
        expect(
          world.read("SELECT COUNT(*) AS n FROM service_brand_claim")
        ).toEqual([{ n: 0 }]);
        // R20 opens grouped by coverage: one order of each type, each 11.500,00 + VAT.
        expect(
          reportRows(world, "R20")
            .map((row) => [row.coverage_label, row.count, row.net, row.gross])
            .sort()
        ).toEqual(
          ["Filo", "Güvence", "Sigorta", "Sözleşme", "Ücretli"].map((label) => [
            label,
            1,
            1_150_000,
            1_380_000,
          ])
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
