import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { refusalOf, rowOf, save, SLOW, valueOf } from "../support/world";

type Page = { rows: Record<string, unknown>[]; total: number };

// The first step of S01-kısa (engine document section 9): a plate typed at the counter finds the
// vehicle, its owner's account and the account's other vehicles; the vehicle fields of section 2
// are kept.
describe("plate → vehicle → account", () => {
  it(
    "finds a vehicle by any form of its plate, then its owner and what the owner has",
    () => {
      const world = createTestWorld({
        now: () => Date.parse("2026-11-12T09:00:00.000Z"),
      });
      try {
        expect(
          valueOf(
            world.call("vehicle.validate", {
              plate: "34abc123",
              vin: "WVWZZZ1JZ3W386752",
            })
          )
        ).toMatchObject({
          ok: true,
          plate: "34 ABC 123",
          plateKey: "34ABC123",
        });
        // A foreign plate is kept as it is written; none is a card without its plate.
        expect(
          valueOf(world.call("vehicle.validate", { plate: "B AB 1234" }))
        ).toMatchObject({ ok: true, plate: "B AB 1234" });
        expect(
          valueOf(world.call("vehicle.validate", { plate: null }))
        ).toBeDefined();
        expect(
          valueOf(world.call("vehicle.validate", { vin: "WVWZZZ1JZ3W38675O" }))
        ).toMatchObject({
          ok: false,
          issues: [{ field: "vin" }],
        });
        expect(valueOf(world.call("vehicle.validate", {}))).toMatchObject({
          ok: true,
        });

        const owner = save(world, "party.account", {
          name: "Ahmet Demir",
          kind: "individual",
          phone: "0532 987 65 43",
        });
        const car = save(world, "vehicle.profile", {
          plate: "34 abc 123",
          vin: "WVWZZZ1JZ3W386752",
          make: "Volkswagen",
          model: "Golf",
          model_year: 2019,
          color: "Beyaz",
          owner: owner.id,
          inspection_due_on: "2026-12-01",
          traffic_insurance_ends_on: "2027-03-01",
          casco_ends_on: "2027-03-01",
        });
        expect(car).toMatchObject({
          plate: "34 ABC 123",
          owner: owner.id,
          make: "Volkswagen",
        });
        const van = save(world, "vehicle.profile", { plate: "06 AB 4321" });
        expect(van).toMatchObject({
          owner: null,
          make: null,
          model: null,
          color: null,
          vin: null,
        });
        const updated = save(world, "vehicle.profile", {
          id: van.id,
          version: van.version,
          owner: owner.id,
          make: "Ford",
          model: "Transit",
          color: null,
          model_year: null,
          vin: null,
          inspection_due_on: null,
          traffic_insurance_ends_on: null,
          casco_ends_on: null,
        });
        expect(updated).toMatchObject({ owner: owner.id, make: "Ford" });
        const renamed = save(world, "vehicle.profile", {
          id: van.id,
          version: updated.version,
          plate: "06 AB 4322",
        });
        expect(renamed.plate).toBe("06 AB 4322");
        const blank = save(world, "vehicle.profile", {
          id: van.id,
          version: renamed.version,
          make: null,
          model: null,
        });
        expect(blank).toMatchObject({ make: null, model: null });
        expect(
          refusalOf(world.call("vehicle.profile:save", { plate: "34-ABC-123" }))
            .code
        ).toBe("CONFLICT");

        for (const typed of ["34ABC123", "34 abc 123", "34abc 123"]) {
          const [found] = valueOf<{ id: string; owner: string }[]>(
            world.call("asset.object.lookup", { code: typed })
          );
          expect(found).toMatchObject({ id: car.object, owner: owner.id });
        }
        const account = rowOf(world.call("party.account:get", owner.id));
        expect(account.name).toBe("Ahmet Demir");
        const [caller] = valueOf<{ account: string; objects: string[] }[]>(
          world.call("party.caller.lookup", { phone: "05329876543" })
        );
        expect(caller?.account).toBe(owner.id);
        expect([...(caller?.objects ?? [])].sort()).toEqual(
          [car.object as string, renamed.object as string].sort()
        );

        expect(
          world.call<Page>("vehicle.profile:list", { search: "golf" }).rows
        ).toMatchObject([{ id: car.id }]);
        expect(world.call<Page>("vehicle.profile:list", {}).total).toBe(2);
        rowOf(
          world.call("vehicle.profile:remove", {
            id: van.id,
            version: blank.version,
          })
        );
        expect(refusalOf(world.call("vehicle.profile:get", van.id)).code).toBe(
          "NOT_FOUND"
        );
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
