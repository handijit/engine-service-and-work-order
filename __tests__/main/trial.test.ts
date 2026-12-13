import {
  serviceWriteChannels,
  SERVICE_TRIAL_COUNTERS,
} from "@handijitcom/engine-service-and-work-order";
import {
  createServiceGuard,
  serviceTrialRules,
} from "@handijitcom/engine-service-and-work-order/main";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { rowOf, save, SLOW } from "../support/world";

const MISSING = "01a26e49-0000-7000-8000-000000000000";

// The trial's rules one by one; the whole path (limits, read-only mode, add-ons) is S32.
describe("main's trial guard", () => {
  it(
    "counts each new record of a counted kind, and only those",
    async () => {
      const world = createTestWorld();
      try {
        const writes = new Set(serviceWriteChannels());
        const rules = serviceTrialRules(world.data, writes);
        // Only the channels that write in this program.
        expect(
          Object.keys(serviceTrialRules(world.data, new Set(["intake.finish"])))
        ).toEqual(["intake.finish"]);
        const run = async (channel: string, input?: unknown) =>
          (rules[channel] as (input: unknown) => unknown)(input);
        expect(await run("workorder.work-order:save", null)).toEqual([
          "is_emri",
          "servis_fisi",
          "servis_kaydi",
        ]);
        expect(
          await run("workorder.work-order:save", { id: MISSING })
        ).toBeNull();
        expect(await run("catalog.product:save", { kind: "stock" })).toBe(
          "parca"
        );
        expect(await run("catalog.product:save", { kind: "service" })).toBe(
          null
        );
        expect(await run("catalog.product:import-commit", {})).toBe("parca");
        expect(await run("catalog.product:save")).toBeNull();
        expect(await run("vehicle.profile:restore", {})).toBe("arac");
        expect(await run("workorder.freeRevisit.create", {})).toHaveLength(3);
        expect(await run("safekeeping.item.receive", {})).toBe("saklama_kaydi");
        // An object counts as a vehicle by its type; an unknown type or object is none.
        expect(await run("asset.object:save", { type: MISSING })).toBeNull();
        expect(await run("asset.object:save", { type: 7 })).toBeNull();
        expect(await run("asset.object:restore", { id: MISSING })).toBeNull();
        const owner = save(world, "party.account", {
          name: "Ayşe",
          kind: "individual",
        });
        const car = save(world, "vehicle.profile", {
          plate: "34 T 1001",
          owner: owner.id,
        });
        expect(await run("asset.object:restore", { id: car.object })).toBe(
          "arac"
        );
        const type = rowOf(
          world.call(
            "asset.type:get",
            rowOf(world.call("asset.object:get", car.object)).type
          )
        );
        expect(await run("asset.object:save", { type: type.id })).toBe("arac");
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "limits an import only by a counter the license limits",
    async () => {
      const world = createTestWorld();
      try {
        let limits: Record<string, number> = { arac: 5 };
        const guard = createServiceGuard({
          data: world.data,
          license: {
            isEntitled: () => true,
            check: () => ({ isAllowed: true }),
            getState: () => ({ limits }),
          },
          counters: SERVICE_TRIAL_COUNTERS,
          writes: serviceWriteChannels(),
        });
        const input = { fileName: "a.xlsx" };
        expect(
          await guard.limitImport("party.account:import-commit", input)
        ).toBe(input);
        expect(await guard.limitImport("vehicle.profile:save", input)).toBe(
          input
        );
        expect(
          await guard.limitImport("vehicle.profile:import-commit", input)
        ).toEqual({ ...input, maxCreates: 5 });
        expect(await guard.check("party.account:save", {})).toBeNull();
        limits = {};
        expect(
          await guard.limitImport("vehicle.profile:import-commit", input)
        ).toBe(input);
        expect(await guard.usage()).toEqual([]);
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
