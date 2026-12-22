import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { SLOW, valueOf } from "../support/world";

const FIELD_ONLY = {
  field: [
    {
      source: "paket.kombi",
      stageSets: [
        {
          key: "kombi",
          label: "Kombi servis",
          stages: [{ key: "acik", label: "Açık", state: "open" }],
        },
      ],
    },
  ],
};

// A new work type from Ayarlar › İş türleri takes the sector's flow and its first stage set.
describe("a new work type's flow and stage set", () => {
  it(
    "are the sector's first flow with a stage set, else the workshop's with none",
    () => {
      for (const [flows, expected] of [
        [undefined, { flow: "workshop", stageSet: "standart" }],
        [FIELD_ONLY, { flow: "field", stageSet: "kombi" }],
        [{}, { flow: "workshop", stageSet: "" }],
      ] as const) {
        const world = createTestWorld({
          ...(flows === undefined
            ? {}
            : { sector: { workOrderFlows: flows as never } }),
        });
        try {
          expect(valueOf(world.call("workorder.type.defaults"))).toMatchObject(
            expected
          );
          // A prim rule's shares are chosen by these names.
          if (flows === FIELD_ONLY)
            expect(
              valueOf<{ stages: unknown }>(
                world.call("workorder.type.defaults")
              ).stages
            ).toEqual([{ key: "acik", label: "Açık" }]);
        } finally {
          world.close();
        }
      }
    },
    SLOW
  );
});
