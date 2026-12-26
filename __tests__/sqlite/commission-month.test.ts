import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { createProgramGuard } from "@handijitcom/app-kit/program";
import {
  SERVICE_OPERATIONS,
  serviceWriteChannels,
} from "@handijitcom/engine-service-and-work-order";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { deliver, save, setLabour, SLOW, valueOf } from "../support/world";

vi.mock("electron", () => ({}));

type Month = {
  period: { status: string } | null;
  totalAmount: number;
  entries: { payableAmount: number }[];
};

const NOVEMBER = Date.parse("2026-11-10T09:00:00.000Z");
const DECEMBER = Date.parse("2026-12-14T09:00:00.000Z");

let clock: number;
let world: TestWorld;
/** Called within the write of every event it is armed for. */
let during: (() => void) | null;

/** A job with a prim of 100,00 done in November, looked at in December. */
beforeEach(() => {
  clock = NOVEMBER;
  during = null;
  world = createTestWorld({
    now: () => clock,
    sector: {
      operations: ({ context }) => {
        context.events.on("service.brand.saved", () => during?.());
        return {};
      },
    },
  });
  const usta = save(world, "staff.employee", { name: "Hasan Usta" }).id;
  save(world, "commission.rule", {
    name: "Yüzde on",
    method: "percent",
    rate: 1000,
  });
  const { id } = open();
  setLabour(world, id, { unitPrice: 10_000_000, employee: usta });
  deliver(world, id);
  clock = DECEMBER;
});
afterEach(() => {
  world.close();
});

const open = (): { id: string } =>
  save(world, "workorder.work-order", {
    type: save(world, "workorder.type", {
      code: `T${String(++made)}`,
      name: `Onarım ${String(made)}`,
    }).id,
    account: save(world, "party.account", {
      name: `Ayşe Yılmaz ${String(made)}`,
      kind: "individual",
    }).id,
  });
let made = 0;

const month = (): Month =>
  valueOf<Month>(world.call("commission.month", { month: "2026-11" }));
const PRIM = {
  period: null,
  totalAmount: 10_000,
  entries: [{ payableAmount: 10_000 }],
};

/** Every row of every table of a file, the number series, the journal and the undo's among them. */
const contentOf = (path: string): Map<string, string> => {
  const reader = new DatabaseSync(path, { readOnly: true });
  try {
    const tables = reader
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name"
      )
      .all() as { name: string }[];
    return new Map(
      tables.map(({ name }) => {
        const query = reader.prepare(`SELECT * FROM "${name}"`);
        query.setReadBigInts(true);
        return [
          name,
          JSON.stringify(query.all(), (_key, value: unknown) =>
            typeof value === "bigint" ? `${String(value)}n` : value
          ),
        ];
      })
    );
  } finally {
    reader.close();
  }
};
const file = (): string => join(world.directory, "data", "service.db");

describe("a month's prim looked at", () => {
  it(
    "opens while the license is read-only, its approval refused",
    () => {
      const guard = createProgramGuard({
        license: {
          isWritable: () => false,
          require: () => {
            throw new Error("read-only");
          },
        } as never,
        writes: serviceWriteChannels(),
      });
      expect(guard.check("commission.month")).toBeNull();
      expect(() => guard.check("commission.period.approve")).toThrow(
        "read-only"
      );
      // Never computed, never approved.
      expect(month()).toMatchObject(PRIM);
    },
    SLOW
  );

  it(
    "leaves every table, the journal and the number series as they were",
    () => {
      const wal = (): number =>
        existsSync(`${file()}-wal`) ? statSync(`${file()}-wal`).size : 0;
      const before = contentOf(file());
      for (const table of [
        "data_journal",
        "commission_period",
        "commission_line",
      ])
        expect(before.has(table)).toBe(true);
      const size = wal();
      expect(month()).toMatchObject(PRIM);
      expect(month()).toMatchObject(PRIM);
      expect(contentOf(file())).toEqual(before);
      // Not a page of the undone work reached the disk.
      expect(wal()).toBe(size);
    },
    SLOW
  );

  it("is no write to the program, which tells the windows of writes only", () => {
    expect(SERVICE_OPERATIONS["commission.month"]?.access).toBe("read");
    expect(serviceWriteChannels()).not.toContain("commission.month");
    expect(serviceWriteChannels()).toContain("commission.period.approve");
  });

  it(
    "leaves a write it falls into whole, and undoes nothing of it",
    () => {
      const seen: Month[] = [];
      during = () => seen.push(month());
      const { id } = save(world, "catalog.brand", { name: "Bosch" });
      during = null;
      expect(seen).toEqual([month()]);
      expect(seen[0]).toMatchObject(PRIM);
      expect(world.call("catalog.brand:get", id)).toMatchObject({
        ok: true,
        row: { name: "Bosch" },
      });
      expect(
        world.read("SELECT 1 FROM data_journal WHERE row_id = ?", id)
      ).not.toHaveLength(0);
      expect(world.read("SELECT id FROM commission_period")).toHaveLength(0);
      // The next write is one of its own, too.
      expect(save(world, "catalog.brand", { name: "Valeo" }).id).not.toBe(id);
    },
    SLOW
  );

  it(
    "leaves a backup being copied meanwhile whole",
    async () => {
      const before = contentOf(file());
      const path = join(world.directory, "copy.sqlite");
      const copied = world.data.request({ type: "copy-to", path } as never);
      expect(month()).toMatchObject(PRIM);
      await copied;
      expect(contentOf(path)).toEqual(before);
    },
    SLOW
  );
});
