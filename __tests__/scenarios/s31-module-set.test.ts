import {
  createTestWorld,
  HOST_MODULES,
} from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { refusalOf, SLOW } from "../support/world";

// S31 (engine document section 9): a start with a module set missing a required module fails.
describe("S31: the module set", () => {
  it("stops the start of a set that is not closed under the required edges", () => {
    expect(() => createTestWorld({ modules: ["core", "vehicle"] })).toThrow(
      'vehicle needs "asset"'
    );
    expect(() =>
      createTestWorld({
        modules: HOST_MODULES.filter((code) => code !== "messaging"),
      })
    ).toThrow(/needs "messaging"/);
  });

  it(
    "starts a closed set; a module off refuses its channels as ENGINE_MODULE_OFF",
    () => {
      const world = createTestWorld({
        modules: ["core", "party", "attachments", "asset", "catalog", "forms"],
      });
      try {
        expect(
          refusalOf(world.call("vehicle.validate", { plate: "34 ABC 123" }))
            .code
        ).toBe("ENGINE_MODULE_OFF");
        expect(
          refusalOf(world.call("vehicle-profile:save", { plate: "34 ABC 123" }))
            .code
        ).toBe("ENGINE_MODULE_OFF");
        expect(world.read("SELECT code FROM asset_type")).toEqual([]);
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
