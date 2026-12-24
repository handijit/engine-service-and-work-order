import { readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { orderSetup } from "../support/parts";
import { SLOW, valueOf, writer } from "../support/world";

// A file of an earlier layout is never read: it is set aside whole, the program opens clean and
// says where it is.
describe("a file of an earlier version", () => {
  it(
    "is set aside whole beside a clean one, once; the file of this version stays as it is",
    () => {
      const world = createTestWorld({
        now: () => Date.parse("2026-12-24T09:05:07.000Z"),
      });
      const aside = () =>
        readdirSync(join(world.directory, "data")).filter((name) =>
          name.includes(".eski-surum-")
        );
      const accounts = () =>
        world.read<{ n: number }>("SELECT COUNT(*) AS n FROM party_account")[0]
          ?.n;
      const said = () =>
        valueOf<string | null>(world.call("core.earlierFile", {}));
      try {
        orderSetup(world);
        expect(accounts()).toBe(1);
        world.restart();
        expect(accounts()).toBe(1);
        expect(said()).toBeNull();
        expect(aside()).toEqual([]);

        // What an earlier version's file has not: this layout's own tables.
        const db = writer(world);
        db.exec("DROP TABLE service_work_order_vat");
        db.close();
        world.restart();
        expect(accounts()).toBe(0);
        const file = "service.db.eski-surum-20261224-090507";
        expect(aside()).toEqual([file]);
        expect(said()).toBe(join(world.directory, "data", file));
        const earlier = new DatabaseSync(said() as string, { readOnly: true });
        expect(
          earlier.prepare("SELECT COUNT(*) AS n FROM party_account").get()
        ).toEqual({ n: 1 });
        earlier.close();
        world.restart();
        // The clean file is this version's: nothing more is set aside.
        expect(said()).toBe(join(world.directory, "data", file));
        expect(accounts()).toBe(0);
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
