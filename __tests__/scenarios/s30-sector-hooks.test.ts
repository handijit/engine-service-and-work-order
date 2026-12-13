import { defineSector } from "@handijitcom/engine-kit";
import { defineSectorModule } from "@handijitcom/engine-kit/sqlite";
import {
  createHookProbe,
  createTestWorld,
} from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { refusalOf, rowOf, save, SLOW } from "../support/world";

// S30 (engine document section 9): a sample hook of the host refuses; the operation is undone
// whole (`refusedWithin`) and the engine's tables do not change.
describe("S30: the limit of a sector hook", () => {
  it(
    "undoes a write a hook refuses, the owner's tables and the engine's alike",
    () => {
      const probe = createHookProbe([
        "service.brand.saved",
        "service.account.saved",
        "service.vehicle.removed",
      ]);
      const world = createTestWorld({ sector: probe.sector });
      try {
        probe.refuse("service.brand.saved");
        expect(
          refusalOf(world.call("catalog-brand:save", { name: "Bosch" }))
        ).toMatchObject({
          code: "BLOCKED",
          reason: "hook",
        });
        expect(world.read("SELECT id FROM service_brand")).toEqual([]);

        probe.refuse("service.account.saved");
        expect(
          refusalOf(
            world.call("party-account:save", {
              name: "Ret",
              kind: "individual",
            })
          ).code
        ).toBe("BLOCKED");
        expect(world.read("SELECT id FROM party_contact")).toEqual([]);
        expect(world.read("SELECT id FROM party_account")).toEqual([]);

        probe.allow();
        const brand = save(world, "catalog-brand", { name: "Bosch" });
        const car = save(world, "vehicle-profile", { plate: "16 BB 222" });
        probe.refuse("service.vehicle.removed");
        expect(
          refusalOf(
            world.call("vehicle-profile:remove", {
              id: car.id,
              version: car.version,
            })
          ).code
        ).toBe("BLOCKED");
        expect(rowOf(world.call("vehicle-profile:get", car.id)).plate).toBe(
          "16 BB 222"
        );
        expect(probe.seen()).toEqual([
          "service.brand.saved",
          "service.account.saved",
          "service.brand.saved",
          "service.vehicle.removed",
        ]);
        expect(brand.name).toBe("Bosch");
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "migrates the sector's tables after the engine's; a broken step stops the start",
    () => {
      const sector = defineSector({ id: "host", label: "Host" });
      const world = createTestWorld({
        sector: {
          modules: [
            defineSectorModule(sector, {
              steps: [
                "CREATE TABLE paket_host_lift (id TEXT PRIMARY KEY, brand_id TEXT REFERENCES service_brand (id))",
              ],
              after: ["service"],
            }),
          ],
        },
      });
      try {
        expect(world.read("SELECT version FROM paket_host_schema")).toEqual([
          { version: 1 },
        ]);
      } finally {
        world.close();
      }
      expect(() =>
        createTestWorld({
          sector: {
            modules: [
              defineSectorModule(sector, { steps: ["CREATE TABLE broken ("] }),
            ],
          },
        })
      ).toThrow();
    },
    SLOW
  );
});
