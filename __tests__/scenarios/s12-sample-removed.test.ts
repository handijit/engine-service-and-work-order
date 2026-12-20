import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { backupOf } from "../support/backup";
import { save, SLOW, valueOf } from "../support/world";

const whole = (world: TestWorld): boolean =>
  valueOf<{ journal: { ok: boolean } }>(world.call("transfer.integrity"))
    .journal.ok;

let types = 0;

/** A real work order on a real customer and type; its number. */
const open = (world: TestWorld): string => {
  types += 1;
  const customer = save(world, "party.account", {
    name: "Gerçek müşteri",
    kind: "individual",
  });
  const type = save(world, "workorder.type", {
    code: `GERCEK-${String(types)}`,
    name: "Gerçek iş",
    stage_set: "standart",
  });
  return save(world, "workorder.work-order", {
    type: type.id,
    account: customer.id,
    complaint: "Ses yapıyor",
  }).code as string;
};

const numberOf = (code: string): number => Number(/(\d+)$/.exec(code)?.[1]);

// S12 with the sample data removed (engine document section 9, ORTAK section 11): every customer
// removes the sample on day one. The journal's chain stays whole through the removal, a backup
// and its restore on another computer; a number series the sample started gives its first number
// again, unless a real record took a number from it while the sample was there.
describe("S12: the sample data removed", () => {
  it(
    "keeps the journal's chain whole through the removal, a backup and its restore",
    async () => {
      const world = createTestWorld();
      const other = createTestWorld();
      try {
        valueOf(world.call("sample.load"));
        // The journal is never sample data.
        expect(
          world.read(
            "SELECT COUNT(*) AS n FROM data_sample WHERE table_name LIKE 'data\\_%' ESCAPE '\\' AND table_name <> 'data_sequence'"
          )
        ).toEqual([{ n: 0 }]);
        const loaded = valueOf<{ rows: number }>(world.call("sample.status"));
        expect(valueOf(world.call("sample.clear"))).toEqual(loaded);
        expect(whole(world)).toBe(true);

        const taken = await backupOf(world).create("manual");
        await backupOf(other).restore(taken.path);
        expect(valueOf(other.call("sample.status"))).toEqual({ rows: 0 });
        expect(whole(other)).toBe(true);
      } finally {
        world.close();
        other.close();
      }
    },
    SLOW
  );

  it(
    "gives a sample-started series' first number again, unless a real record took one",
    () => {
      const fresh = createTestWorld();
      const cleared = createTestWorld();
      const used = createTestWorld();
      try {
        const first = open(fresh);

        valueOf(cleared.call("sample.load"));
        valueOf(cleared.call("sample.clear"));
        expect(open(cleared)).toBe(first);

        valueOf(used.call("sample.load"));
        const taken = open(used);
        expect(numberOf(taken)).toBeGreaterThan(numberOf(first));
        valueOf(used.call("sample.clear"));
        // The number the real work order took is never given again.
        expect(numberOf(open(used))).toBe(numberOf(taken) + 1);
        expect(whole(used)).toBe(true);
      } finally {
        fresh.close();
        cleared.close();
        used.close();
      }
    },
    SLOW
  );
});
