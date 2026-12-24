import {
  SERVICE_SAMPLE_DATA,
  workshopSampleScript,
} from "@handijitcom/engine-service-and-work-order/sqlite";
import {
  createTestWorld,
  HOST_MODULES,
} from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { SLOW, valueOf } from "../support/world";

/**
 * A kombi servis's sample: its devices, each with the jobs of its own type (a klima's job never
 * on a kombi), four maintenance contracts and a montaj paketi.
 */
const SAMPLE = workshopSampleScript({
  ...SERVICE_SAMPLE_DATA,
  jobs: SERVICE_SAMPLE_DATA.jobs.map((job, index) =>
    index === 0 ? { ...job, objectType: "KLIMA" } : job
  ),
  vehicles: undefined,
  platePrefix: undefined,
  devices: [
    { type: "KOMBI", brand: "Vaillant", model: "ecoTEC Pro 24" },
    {
      type: "KLIMA",
      brand: "Mitsubishi Electric",
      model: "MSZ-HR35",
      custom: {},
    },
  ],
  serialPrefix: "ORN",
  contracts: [
    {
      customer: 2,
      lira: 3_000,
      paymentTerms: "yearly",
      frequency: "yearly",
      startedDaysAgo: 340,
    },
    {
      customer: "fleet",
      lira: 7_500,
      paymentTerms: "quarterly",
      frequency: "semiannual",
      startedDaysAgo: 100,
      leaveUnpaid: true,
    },
    {
      customer: 19,
      lira: 400,
      paymentTerms: "monthly",
      frequency: "quarterly",
      startedDaysAgo: 40,
    },
    // Started today, its first fee left unpaid: nothing to collect yet.
    {
      customer: 3,
      lira: 250,
      paymentTerms: "monthly",
      frequency: "yearly",
      startedDaysAgo: 0,
      leaveUnpaid: true,
    },
  ],
  materials: [
    { name: "Bakır boru 1/4-3/8", lira: 450, unit: "m", stock: 50 },
    { name: "Duvar konsolu", lira: 600 },
  ],
  packages: [
    {
      name: "Split klima montajı",
      lira: 3_000,
      description: "İç ve dış ünite montajı, vakum ve test",
      parts: [
        { part: "Bakır boru 1/4-3/8", quantity: 3 },
        { part: "Duvar konsolu", quantity: 1 },
        { part: SERVICE_SAMPLE_DATA.parts[0]?.name as string, quantity: 1 },
      ],
    },
  ],
} as never);

// Section 10, kombi servis: the sample's contracts (one near its end, one overdue) and packages.
describe("sample: maintenance contracts and montaj paketleri", () => {
  it(
    "makes the contracts in force with their visits and fees, and the packages in the catalog",
    () => {
      const world = createTestWorld({
        modules: HOST_MODULES,
        // A device's visit is the sample's maintenance job (the sector's setting).
        sector: {
          sample: SAMPLE,
          settings: {
            "contract.visitWorkTypes": {
              KOMBI: "ORN-BAKIM",
              KLIMA: "ORN-BAKIM",
            },
          },
        },
        now: () => Date.parse("2026-12-14T09:00:00.000Z"),
      });
      try {
        valueOf(world.call("sample.load"));
        const shown = valueOf<{ rows: { customer: string; shown: string }[] }>(
          world.call("contract.list", {})
        ).rows.map((row) => row.shown);
        expect(shown.sort()).toEqual([
          "active",
          "active",
          "overdue",
          "renewal_due",
        ]);
        // A klima's job is never a kombi's (each device's past jobs are its type's).
        expect(
          world.read<{ n: number }>(
            `SELECT COUNT(*) AS n FROM workorder_work_order w
               JOIN workorder_type t ON t.id = w.type_id
               JOIN asset_object o ON o.id = w.object_id
               JOIN asset_type ot ON ot.id = o.type_id
              WHERE t.code = '${SERVICE_SAMPLE_DATA.jobs[0]?.type as string}' AND ot.code = 'KOMBI'`
          )[0]?.n
        ).toBe(0);
        expect(
          world.read<{ n: number }>(
            "SELECT COUNT(*) AS n FROM contract_visit WHERE status = 'planned'"
          )[0]?.n
        ).toBeGreaterThan(0);
        // The overdue one's latest fee is open, every other fee paid.
        expect(
          valueOf<{ rows: { code: string; overdue: number }[] }>(
            world.call("contract.list", {})
          )
            .rows.filter((row) => row.overdue > 0)
            .map((row) => row.code)
        ).toEqual(["SZ-000002"]);
        const packages = valueOf<{
          rows: { name: string; isPackage: boolean; parts: unknown[] }[];
        }>(world.call("catalog.service.list", { packages: true })).rows;
        expect(packages).toEqual([
          expect.objectContaining({
            name: "Split klima montajı (örnek)",
            isPackage: true,
            parts: [
              expect.objectContaining({
                name: "Bakır boru 1/4-3/8 (örnek)",
                quantity: 30_000,
              }),
              expect.objectContaining({
                name: "Duvar konsolu (örnek)",
                quantity: 10_000,
              }),
              expect.objectContaining({ quantity: 10_000 }),
            ],
          }),
        ]);
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
