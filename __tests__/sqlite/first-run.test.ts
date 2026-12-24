import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { save, SLOW, valueOf } from "../support/world";

describe("the first start", () => {
  it(
    "offers the first start to a new file only, until it is marked done",
    () => {
      const world = createTestWorld();
      try {
        const first = () =>
          valueOf<{ due: boolean; company: unknown }>(
            world.call("shell.firstRun", {})
          );
        expect(first().due).toBe(true);
        expect(valueOf(world.call("shell.firstRun.done", {}))).toEqual({
          done: true,
        });
        expect(first().due).toBe(false);
        // Marked twice, the setting asks for its version: nothing changes.
        expect(valueOf(world.call("shell.firstRun.done", {}))).toEqual({
          done: false,
        });
      } finally {
        world.close();
      }
      // A file with its own accounts is no new file.
      const used = createTestWorld();
      try {
        save(used, "party.account", { name: "Can Er", kind: "individual" });
        expect(
          valueOf<{ due: boolean }>(used.call("shell.firstRun", {})).due
        ).toBe(false);
      } finally {
        used.close();
      }
    },
    SLOW
  );
});
