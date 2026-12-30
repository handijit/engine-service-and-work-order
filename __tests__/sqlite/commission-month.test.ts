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

import { step } from "../support/parts";
import {
  deliver,
  reportRows,
  save,
  setLabour,
  SLOW,
  valueOf,
  writer,
} from "../support/world";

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

/** A job of 1.200,00 with its VAT in it, a prim of 100,00, done in November, looked at in December. */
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
  setLabour(world, id, { unitPrice: 12_000_000, employee: usta });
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

describe("what a percent is taken of", () => {
  it(
    "is each row of the proforma without its own VAT, after its discount, also once taken back",
    () => {
      clock = DECEMBER;
      const { id: usta } = save(world, "staff.employee", { name: "Ali Usta" });
      const { id: workOrder } = open();
      const services = (
        [
          ["Fren bakımı", 12_000_000, 2000],
          ["Rot ayarı", 11_000_000, 1000],
          ["Balans", 7_115_713, 2000],
          ["Boya", 24_000_000, 2000],
        ] as const
      ).map(([name, price, vatRate]) =>
        valueOf<string>(
          world.call("catalog.service.save", { name, price, vatRate })
        )
      );
      save(world, "commission.rule", {
        name: "Boya primi",
        method: "percent",
        rate: 500,
        services: [services[3]],
      });
      save(world, "commission.rule", {
        name: "Rot primi",
        method: "per_job",
        amount: 5_000,
        services: [services[1]],
      });
      setLabour(world, workOrder, { unitPrice: 0, employee: usta });
      for (const service of services)
        valueOf(
          world.call("workorder.line.addService", { workOrder, service })
        );
      // Only an earlier version's row has a discount: 10 % off 1.200,00.
      const file = writer(world);
      file
        .prepare(
          "UPDATE workorder_line SET discount_rate = 1000 WHERE description = 'Fren bakımı'"
        )
        .run();
      file.close();
      const [record] = valueOf<string[]>(
        world.call("billing.proforma.fromWorkOrder", { workOrder })
      );
      const { html } = valueOf<{ html: string }>(
        world.call("outputs.render", { output: "proforma", record })
      );
      const printed = [
        ...html.matchAll(
          /<tr><td>\d+<\/td>.*?<td class="num">([^<]*)<\/td><\/tr>/g
        ),
      ].map((row) => Number((row[1] as string).replace(/\D/g, "")));
      expect(printed).toEqual([108_000, 110_000, 71_157, 240_000]);
      deliver(world, workOrder);
      const paid = (month: string) =>
        valueOf<{
          entries: {
            name: string;
            baseAmount: number;
            payableAmount: number;
          }[];
        }>(world.call("commission.month", { month })).entries.find(
          ({ name }) => name === "Ali Usta"
        );
      // 1.080 / 1,20, 711,57 / 1,20 and 2.400 / 1,20: ten per cent of two rows, five of the paint,
      // and 50,00 for the job with the alignment.
      expect(paid("2026-12")).toMatchObject({
        payableAmount: 9_000 + 5_930 + 10_000 + 5_000,
      });
      const told = (day: string) =>
        reportRows(world, "R24", { period: { from: day, to: day } })
          .filter((row) => row.name === "Ali Usta")
          .map((row) => row.labour_net);
      // The same rows without their VAT (20 %, the alignment's 10 %).
      const sum = 90_000 + 100_000 + 59_297 + 200_000;
      expect(told("2026-12-14")).toEqual([sum]);
      clock = Date.parse("2026-12-16T09:00:00.000Z");
      step(world, workOrder, "reopen", "Eksik");
      expect(told("2026-12-14")).toEqual([sum]);
      expect(told("2026-12-16")).toEqual([-sum]);
    },
    SLOW
  );

  it(
    "sums more prices than are remembered, each without its VAT",
    () => {
      const file = writer(world);
      const columns = file
        .prepare("SELECT name FROM pragma_table_info('workorder_line')")
        .all()
        .map(({ name }) => String(name))
        .filter((name) => name !== "id" && name !== "unit_price");
      // The job's one labour again, at 12,00, 24,00, 36,00 and so on.
      file.exec(
        `WITH RECURSIVE nth (n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM nth WHERE n < 10001)
         INSERT INTO workorder_line (id, unit_price, ${columns.join(", ")})
         SELECT 'b0000000-0000-7000-8000-' || printf('%012d', n), n * 120000, ${columns.join(", ")}
           FROM nth JOIN workorder_line`
      );
      file.close();
      const rows = reportRows(world, "R24", {
        period: { from: "2026-11-10", to: "2026-11-10" },
      });
      // 1.000,00 and 10,00 times 1 to 10.001.
      expect(rows.map((row) => row.labour_net)).toEqual([
        100_000 + (1_000 * 10_001 * 10_002) / 2,
      ]);
    },
    SLOW
  );

  it(
    "prints a month's prim in plain words, without a line for free work",
    () => {
      clock = NOVEMBER;
      const { id } = open();
      const [usta] = world.read<{ id: string }>(
        "SELECT id FROM employee_staff"
      );
      setLabour(world, id, {
        name: "Ücretsiz bakış",
        unitPrice: 0,
        employee: usta?.id ?? null,
      });
      deliver(world, id);
      clock = DECEMBER;
      valueOf(
        world.call("commission.period.compute", {
          startsOn: "2026-11-01",
          endsOn: "2026-11-30",
        })
      );
      const [period] = world.read<{ id: string }>(
        "SELECT id FROM commission_period"
      );
      const paper = valueOf<{ html: string }>(
        world.call("outputs.render", {
          output: "commission-statement",
          record: period?.id,
        })
      ).html;
      expect(paper).toContain("100,00");
      expect(paper).not.toContain("Ücretsiz bakış");
      expect(paper).toContain("Hak edilen");
      expect(paper).not.toContain("Matrah");
    },
    SLOW
  );
});
