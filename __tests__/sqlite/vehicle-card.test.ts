import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { rowOf, save, SLOW } from "../support/world";

// Guard: a vehicle taken in with a typing mistake could be corrected nowhere, and the days the
// upcoming works report reads were asked by no dialog.
describe("a vehicle's card on its page", () => {
  it(
    "opens by its asset object and keeps what its two dialogs write",
    () => {
      const world = createTestWorld({});
      try {
        const [first, second] = ["Ayşe", "Ali"].map((name) =>
          save(world, "party.account", { name, kind: "individual" })
        ) as unknown as [{ id: string }, { id: string }];
        const car = save(world, "vehicle.profile", {
          plate: "34 ABC 123",
          make: "Frod",
          owner: first.id,
        });
        const shown = rowOf(
          world.call("vehicle.profile:get", car.object as string)
        );
        expect(shown.id).toBe(car.id);
        const corrected = save(world, "vehicle.profile", {
          id: shown.id,
          version: shown.version,
          plate: "34 ABC 124",
          make: "Ford",
          model_year: 2020,
          color: "Mavi",
          owner: second.id,
        });
        save(world, "vehicle.profile", {
          id: corrected.id,
          version: corrected.version,
          inspection_due_on: "2027-03-01",
          traffic_insurance_ends_on: "2027-04-01",
          casco_ends_on: "2027-05-01",
        });
        expect(
          rowOf(world.call("vehicle.profile:get", car.object as string))
        ).toMatchObject({
          plate: "34 ABC 124",
          make: "Ford",
          model_year: 2020,
          color: "Mavi",
          owner: second.id,
          inspection_due_on: "2027-03-01",
          traffic_insurance_ends_on: "2027-04-01",
          casco_ends_on: "2027-05-01",
        });
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
