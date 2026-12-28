import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { rowOf, save, SLOW, valueOf } from "../support/world";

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

  it(
    "is asked its name alone: the code is made of it and is never another's",
    () => {
      const world = createTestWorld({});
      try {
        const codeOf = (name: string): unknown =>
          rowOf(
            world.call(
              "workorder.type:get",
              save(world, "workorder.type", { name }).id
            )
          ).code;
        expect(codeOf("Yağ değişimi")).toBe("yag-degisimi");
        expect(codeOf("Yağ Değişimi!")).toBe("yag-degisimi-2");
        expect(codeOf("Yağ-değişimi")).toBe("yag-degisimi-3");
        expect(codeOf("???")).toBe("is");
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
