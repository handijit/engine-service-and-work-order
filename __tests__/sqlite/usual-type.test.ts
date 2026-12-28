import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { save, SLOW, valueOf, writer } from "../support/world";

let world: TestWorld;
let types: Record<string, string> = {};
let account = "";
beforeEach(() => {
  world = createTestWorld({
    now: () => Date.parse("2026-12-24T09:00:00.000Z"),
    sector: {
      terms: {},
      settings: {
        "intake.workType": "ARIZA",
        "request.workType": "SAHA",
      },
    },
  });
  account = save(world, "party.account", {
    name: "Ahmet Demir",
    kind: "individual",
  }).id;
  types = Object.fromEntries(
    [
      ["ARIZA", "workshop"],
      ["HASAR", "workshop"],
      ["SAHA", "field"],
    ].map(([code = "", flow]) => [
      code,
      save(world, "workorder.type", { code, name: code, flow }).id,
    ])
  );
});
afterEach(() => {
  world.close();
});

const write = (sql: string, ...params: string[]): void => {
  const db = writer(world);
  try {
    db.prepare(sql).run(...params);
  } finally {
    db.close();
  }
};
/** The code of the type that comes chosen. */
const usual = (from: "intake" | "call" = "intake"): string | null => {
  const { type } = valueOf<{ type: string | null }>(
    world.call("workorder.type.usual", { from })
  );
  return Object.keys(types).find((code) => types[code] === type) ?? null;
};

// ux/oto-servis.md 1.5: "İş türü" comes chosen.
describe("the usual work type", () => {
  it(
    "is the sector's while there is no job, none when the sector names none",
    () => {
      expect(usual()).toBe("ARIZA");
      expect(usual("call")).toBe("SAHA");
      valueOf(
        world.call("core.settings.save", { key: "intake.workType", value: "" })
      );
      expect(usual()).toBeNull();
    },
    SLOW
  );

  it(
    "stays the sector's plain one however many insured jobs were opened",
    () => {
      for (let n = 0; n < 3; n += 1)
        save(world, "workorder.work-order", { type: types.HASAR, account });
      expect(usual()).toBe("ARIZA");
      expect(usual("call")).toBe("SAHA");
    },
    SLOW
  );

  it(
    "is the only type left when the sector's is gone, none among several",
    () => {
      write(
        "UPDATE workorder_type SET active = 0 WHERE id = ?",
        types.ARIZA ?? ""
      );
      expect(usual()).toBeNull();
      write(
        "UPDATE workorder_type SET deleted_at = '2026-12-24' WHERE id = ?",
        types.SAHA ?? ""
      );
      expect(usual()).toBe("HASAR");
    },
    SLOW
  );
});
