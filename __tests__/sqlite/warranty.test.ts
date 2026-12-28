import { createDataContext, initCompany } from "@handijitcom/data/sqlite";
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
  writer,
} from "../support/world";

type Claim = {
  id: string;
  version: number;
  brand: { id: string; name: string };
  period: string;
  workOrder: { id: string; code: string };
  amount: number;
  status: string;
};
type Claims = { rows: Claim[]; total: number; brands: { name: string }[] };

let world: TestWorld;
beforeEach(() => {
  world = createTestWorld({
    now: () => Date.parse("2026-12-18T09:00:00.000Z"),
  });
});
afterEach(() => {
  world.close();
});

const step = (order: string, transition: string, reason?: string): void => {
  valueOf(
    world.call("workorder.transition", {
      id: order,
      version: rowOf(world.call("workorder.work-order:get", order)).version,
      transition,
      ...(reason === undefined ? {} : { reason }),
    })
  );
};
const version = (order: string): number =>
  rowOf(world.call("workorder.work-order:get", order)).version;
const month = (): Claims =>
  valueOf<Claims>(
    world.call("warranty.brandClaim.list", { period: "2026-12" })
  );

// Section 5.2 warranty: the suggestion, Garantili and Marka hakedişi.
describe("the warranty module", () => {
  it(
    "suggests a device's warranty from its brand and day; a warranty job claims all of it",
    () => {
      const db = writer(world);
      initCompany(createDataContext(db), {
        id: "01a26e49-1111-7000-8000-000000000000",
        name: "Örnek Teknik Servis",
      });
      db.close();
      const arcelik = save(world, "catalog.brand", {
        name: "Arçelik",
        warranty_months: 24,
      });
      save(world, "catalog.brand", { name: "Vestel", warranty_months: 36 });
      const type = save(world, "asset.type", {
        code: "CM",
        name: "Çamaşır makinesi",
      });
      const customer = save(world, "party.account", {
        name: "Ayşe Yılmaz",
        kind: "individual",
      });
      const device = (name: string, since?: string) =>
        save(world, "asset.object", {
          type: type.id,
          code: `SN-${name.length}-${since ?? "x"}`,
          name,
          owner: customer.id,
          ...(since === undefined ? {} : { in_service_on: since }),
        }).id;
      const workType = save(world, "workorder.type", {
        code: "ATOLYE",
        name: "Atölye onarımı",
      });
      const order = (object: string) =>
        save(world, "workorder.work-order", {
          type: workType.id,
          account: customer.id,
          object,
          complaint: "Sıkmıyor",
        }).id;
      const covered = order(device("Arçelik 9120 M", "2025-06-01"));
      expect(
        valueOf(world.call("warranty.suggest", { workOrder: covered }))
      ).toEqual({
        brand: { id: arcelik.id, name: "Arçelik", months: 24 },
        since: "2025-06-01",
        endsOn: "2027-06-01",
        isWritten: false,
        isCovered: true,
      });
      // The day written on the card stands before the one worked out, with a brand or without.
      const written = device("Arçelik 9130 XL", "2025-06-01");
      const card = rowOf(world.call("asset.object:get", written));
      const endsOn = (day: string | null, version: number): number =>
        rowOf(
          world.call("asset.object:save", {
            id: written,
            version,
            warranty_ends_on: day,
          })
        ).version;
      const writtenOrder = order(written);
      const next = endsOn("2026-01-31", card.version);
      expect(
        valueOf(world.call("warranty.suggest", { workOrder: writtenOrder }))
      ).toMatchObject({ endsOn: "2026-01-31", isWritten: true });
      const last = endsOn("2029-01-31", next);
      expect(
        valueOf(world.call("warranty.suggest", { workOrder: writtenOrder }))
      ).toMatchObject({ endsOn: "2029-01-31", isCovered: true });
      // The same day again, and none where none is written, write nothing.
      const cleared = endsOn(null, endsOn("2029-01-31", last));
      endsOn(null, cleared);
      expect(
        valueOf(world.call("warranty.suggest", { workOrder: writtenOrder }))
      ).toMatchObject({ endsOn: "2027-06-01", isWritten: false });
      // Out of its warranty; no day known; no brand of the device.
      expect(
        valueOf<{ isCovered: boolean }>(
          world.call("warranty.suggest", {
            workOrder: order(device("Vestel CMI 9710", "2023-01-10")),
          })
        ).isCovered
      ).toBe(false);
      expect(
        valueOf(
          world.call("warranty.suggest", {
            workOrder: order(device("Arçelik 7100")),
          })
        )
      ).toMatchObject({ endsOn: null, isCovered: false });
      expect(
        valueOf(
          world.call("warranty.suggest", {
            workOrder: order(device("Philips Airfryer", "2026-01-01")),
          })
        )
      ).toMatchObject({ brand: null, isCovered: false });
      // A job without a device: nothing to suggest.
      expect(
        valueOf(
          world.call("warranty.suggest", {
            workOrder: save(world, "workorder.work-order", {
              type: workType.id,
              account: customer.id,
            }).id,
          })
        )
      ).toMatchObject({ brand: null, since: null });
      expect(
        refusalOf(
          world.call("warranty.suggest", {
            workOrder: "00000000-0000-7000-8000-000000000999",
          })
        ).code
      ).toBe("NOT_FOUND");

      // Garantili: the brand's paying company, made from its name the first time.
      valueOf(
        world.call("warranty.coverage.set", {
          workOrder: covered,
          version: version(covered),
          brand: arcelik.id,
        })
      );
      const payer = rowOf(world.call("workorder.work-order:get", covered))
        .payer as string;
      expect(rowOf(world.call("party.account:get", payer))).toMatchObject({
        name: "Arçelik",
        kind: "corporate",
      });
      expect(rowOf(world.call("catalog.brand:get", arcelik.id)).account).toBe(
        payer
      );
      // A second job of the brand takes the same company.
      const another = order(device("Arçelik 8100", "2026-03-01"));
      valueOf(
        world.call("warranty.coverage.set", {
          workOrder: another,
          version: version(another),
          brand: arcelik.id,
        })
      );
      expect(rowOf(world.call("workorder.work-order:get", another)).payer).toBe(
        payer
      );
      // A stale version is the work order's refusal.
      expect(
        refusalOf(
          world.call("warranty.coverage.set", {
            workOrder: another,
            version: 1,
            brand: arcelik.id,
          })
        ).code
      ).not.toBe("FAULT");
      // Back to Ücretli.
      valueOf(
        world.call("warranty.coverage.set", {
          workOrder: another,
          version: version(another),
          brand: null,
        })
      );
      expect(
        rowOf(world.call("workorder.work-order:get", another))
      ).toMatchObject({ coverage_type: "paid", payer: null });

      // The whole job is free to the customer and claimed from the brand.
      setLabour(world, covered, { unitPrice: 75_000_000 });
      deliver(world, covered, { vatIncluded: false });
      expect(month().rows.map((row) => [row.brand.name, row.amount])).toEqual([
        ["Arçelik", 750_000],
      ]);
      expect(month().total).toBe(750_000);
      // Reopened and done again: the claim not reported yet follows.
      step(covered, "reopen", "Ek parça");
      valueOf(
        world.call("workorder.line.add", {
          workOrder: covered,
          description: "Kayış",
          quantity: 10_000,
          unitPrice: 10_000_000,
        })
      );
      deliver(world, covered, { vatIncluded: false });
      const [claim] = month().rows as [Claim];
      expect(claim.amount).toBe(850_000);

      const sheet = valueOf<{ html: string }>(
        world.call("outputs.render", {
          output: "brand-claims",
          record: arcelik.id,
          params: { period: "2026-12" },
        })
      );
      expect(sheet.html).toContain("MARKA HAKEDİŞ DÖKÜMÜ");
      expect(sheet.html).toContain("8.500,00 TL");
      const excel = valueOf<{
        fileName: string;
        tables: { rows: unknown[] }[];
      }>(
        world.call("outputs.excel", {
          output: "brand-claims",
          record: arcelik.id,
          params: { period: "2026-12" },
        })
      );
      expect(excel.fileName).toEqual({
        of: "Arçelik",
        document: "Marka hakedişi",
        detail: "2026-12",
      });
      expect(excel.tables[0]?.rows).toHaveLength(1);

      // Reported once.
      valueOf(world.call("warranty.brandClaim.reported", { ids: [claim.id] }));
      expect(
        refusalOf(
          world.call("warranty.brandClaim.reported", { ids: [claim.id] })
        ).reason
      ).toBe("claimStatus");
      expect(
        refusalOf(
          world.call("warranty.brandClaim.reported", {
            ids: ["01a26e49-0000-7000-8000-000000000000"],
          })
        ).reason
      ).toBe("claimNotFound");
      // A reopened job of a reported claim leaves the claim as it was reported.
      step(covered, "reopen", "Kontrol");
      deliver(world, covered, { vatIncluded: false });
      expect(month().rows[0]?.status).toBe("reported");
      // A brand's other job is a claim too; an insurance-like payer that is no brand claims nothing.
      const third = order(device("Arçelik 6000", "2026-05-01"));
      valueOf(
        world.call("warranty.coverage.set", {
          workOrder: third,
          version: version(third),
          brand: arcelik.id,
        })
      );
      deliver(world, third);
      const other = order(device("Philips HD", "2026-05-01"));
      rowOf(
        world.call("workorder.work-order:save", {
          id: other,
          version: version(other),
          coverage_type: "warranty",
          payer: customer.id,
        })
      );
      deliver(world, other);
      expect(month().rows).toHaveLength(2);
      // Cancelled, a job claims nothing of its brand; brought back, it claims again.
      step(third, "cancel");
      expect(month().rows).toHaveLength(1);
      step(third, "restore");
      expect(month().rows).toHaveLength(2);
      expect(
        valueOf<Claims>(
          world.call("warranty.brandClaim.list", {
            period: "2026-12",
            brand: arcelik.id,
          })
        ).brands.map((brand) => brand.name)
      ).toEqual(["Arçelik"]);
      expect(
        refusalOf(
          world.call("warranty.coverage.set", {
            workOrder: other,
            version: version(other),
            brand: "00000000-0000-7000-8000-000000000999",
          })
        ).code
      ).toBe("NOT_FOUND");
    },
    SLOW
  );
});
