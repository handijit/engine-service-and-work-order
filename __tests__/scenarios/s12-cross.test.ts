import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { backupOf } from "../support/backup";
import { SLOW, valueOf } from "../support/world";

/** Oto servis's module set (its sector file): no request, contract, sales, field or warranty. */
const OTO_SERVIS_MODULES = [
  "core",
  "party",
  "attachments",
  "messaging",
  "catalog",
  "staff",
  "asset",
  "forms",
  "workorder",
  "billing",
  "planning",
  "outputs",
  "dashboard",
  "transfer",
  "sample",
  "shell",
  "vehicle",
  "intake",
  "parts",
  "recall",
  "commission",
  "personnel",
] as const;

/** Every table's row count. */
const countsOf = (world: TestWorld): Record<string, number> =>
  Object.fromEntries(
    world
      .read<{
        name: string;
      }>(
        "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name"
      )
      .map(({ name }) => [
        name,
        (
          world.read<{ n: number }>(
            `SELECT count(*) AS n FROM "${name}"`
          )[0] as {
            n: number;
          }
        ).n,
      ])
  );

/**
 * What a restore must bring over: every table's rows. The program that opens the file installs
 * its own modules' printout templates, its calls' priority rules and its documents' number series
 * (the quotes' `TKL`; journaled), so those tables and the journal may only grow.
 */
const expectWhole = (
  restored: Record<string, number>,
  source: Record<string, number>
): void => {
  const installs = [
    "doctemplate_template",
    "doctemplate_revision",
    "data_journal",
    "sla_priority_rule",
    "commercialdocument_series",
  ];
  expect(Object.keys(restored).sort()).toEqual(Object.keys(source).sort());
  for (const [name, count] of Object.entries(source)) {
    if (installs.includes(name))
      expect(restored[name], name).toBeGreaterThanOrEqual(count);
    else expect(restored[name], name).toBe(count);
  }
};

// S12-çapraz (engine document section 9): a backup of one module set opens with another.
describe("S12-çapraz: one module set's file in another", () => {
  it(
    "restores one module set's backup whole in another, both ways",
    async () => {
      const oto = createTestWorld({ modules: OTO_SERVIS_MODULES });
      const host = createTestWorld();
      const otherHost = createTestWorld();
      const otherOto = createTestWorld({ modules: OTO_SERVIS_MODULES });
      const journalOk = (world: TestWorld): boolean =>
        valueOf<{ journal: { ok: boolean } }>(world.call("transfer.integrity"))
          .journal.ok;
      try {
        valueOf(oto.call("sample.load"));
        const fromOto = await backupOf(oto).create("manual");
        await backupOf(otherHost).restore(fromOto.path);
        expectWhole(countsOf(otherHost), countsOf(oto));
        expect(journalOk(otherHost)).toBe(true);

        // The host's file (every module) in oto servis's set: the tables of the modules it lacks
        // keep their rows.
        valueOf(host.call("sample.load"));
        const fromHost = await backupOf(host).create("manual");
        await backupOf(otherOto).restore(fromHost.path);
        expectWhole(countsOf(otherOto), countsOf(host));
        expect(journalOk(otherOto)).toBe(true);
      } finally {
        oto.close();
        host.close();
        otherHost.close();
        otherOto.close();
      }
    },
    SLOW
  );
});
