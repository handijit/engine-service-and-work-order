import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { rowOf, save, SLOW, valueOf, writer } from "../support/world";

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
        "maintenance.workTypes": ["BAKIM"],
        "workorder.neverUsualTypes": ["YILLIK"],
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
      ["BAKIM", "workshop"],
      ["FREN", "workshop"],
      ["MOTOR", "workshop"],
      ["KURULUM", "field"],
      ["SAHA", "field"],
      ["YILLIK", "field"],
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
/** Opens jobs of the types, in order, as if on a day (the world's clock never goes back); their ids. */
const open = (day: string, ...codes: string[]): string[] =>
  codes.map((code) => {
    const { id } = save(world, "workorder.work-order", {
      type: types[code],
      account,
    });
    write(
      "UPDATE workorder_work_order SET opened_on = ? WHERE id = ?",
      day,
      id
    );
    return id;
  });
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
    "is the one opened most in the last 90 days, the last used of equals",
    () => {
      // 91 days ago: out of the count; 90 days ago: in it.
      open("2026-09-24", "MOTOR", "MOTOR", "MOTOR");
      expect(usual()).toBe("ARIZA");
      open("2026-09-25", "MOTOR");
      expect(usual()).toBe("MOTOR");
      open("2026-12-01", "FREN");
      expect(usual()).toBe("FREN");
      open("2026-12-02", "MOTOR", "FREN");
      // Two each, the same day: the later one.
      expect(usual()).toBe("FREN");
      open("2026-12-03", "MOTOR");
      expect(usual()).toBe("MOTOR");
    },
    SLOW
  );

  it(
    "is never a periodic maintenance: the next one comes, else the sector's",
    () => {
      open("2026-12-10", "BAKIM", "BAKIM", "BAKIM", "YILLIK", "YILLIK");
      expect(usual()).toBe("ARIZA");
      expect(usual("call")).toBe("SAHA");
      open("2026-12-01", "FREN", "KURULUM");
      expect(usual()).toBe("FREN");
      expect(usual("call")).toBe("KURULUM");
      valueOf(
        world.call("core.settings.save", {
          key: "intake.workType",
          value: "BAKIM",
        })
      );
      write("UPDATE workorder_work_order SET deleted_at = '2026-12-24'");
      expect(usual()).toBeNull();
    },
    SLOW
  );

  it(
    "leaves out cancelled and deleted jobs, passive and deleted types",
    () => {
      const [first = "", second = ""] = open("2026-12-10", "MOTOR", "MOTOR");
      open("2026-12-01", "FREN");
      expect(usual()).toBe("MOTOR");
      valueOf(
        world.call("workorder.transition", {
          id: first,
          version: rowOf(world.call("workorder.work-order:get", first)).version,
          transition: "cancel",
          reason: "Müşteri vazgeçti",
        })
      );
      write(
        "UPDATE workorder_work_order SET deleted_at = '2026-12-24' WHERE id = ?",
        second
      );
      expect(usual()).toBe("FREN");
      write(
        "UPDATE workorder_type SET active = 0 WHERE id = ?",
        types.FREN ?? ""
      );
      expect(usual()).toBe("ARIZA");
      write(
        "UPDATE workorder_type SET deleted_at = '2026-12-24' WHERE id = ?",
        types.ARIZA ?? ""
      );
      expect(usual()).toBeNull();
    },
    SLOW
  );

  it(
    "keeps a counter's jobs and the field's apart",
    () => {
      open("2026-12-10", "KURULUM", "KURULUM", "FREN");
      expect(usual()).toBe("FREN");
      expect(usual("call")).toBe("KURULUM");
    },
    SLOW
  );
});
