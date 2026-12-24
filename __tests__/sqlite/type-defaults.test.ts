import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { SLOW, valueOf } from "../support/world";

// A new work type from İş emirleri › İş türleri takes the sector's flow.
describe("a new work type's flow", () => {
  it(
    "is the sector's, else the workshop's",
    () => {
      for (const [sector, flow] of [
        [undefined, "workshop"],
        [{ defaultFlow: "field" as const }, "field"],
      ] as const) {
        const world = createTestWorld(sector === undefined ? {} : { sector });
        try {
          expect(valueOf(world.call("workorder.type.defaults"))).toEqual({
            flow,
          });
        } finally {
          world.close();
        }
      }
    },
    SLOW
  );
});
