import { DatabaseSync } from "node:sqlite";

import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import { valueOf } from "../support/world";

let world: TestWorld;
beforeAll(() => {
  world = createTestWorld();
  valueOf(world.call("sample.load"));
});
afterAll(() => {
  world.close();
});

/** The plan of every query `run` makes that names all of `tables`: how SQLite reads the file for it. */
const plansOf = (run: () => void, ...tables: string[]): string[] => {
  // Opened anew: a query prepared before is kept, and would not be seen here.
  world.restart();
  const asked: [DatabaseSync, string][] = [];
  const prepare = DatabaseSync.prototype.prepare;
  const watched = vi
    .spyOn(DatabaseSync.prototype, "prepare")
    .mockImplementation(function (this: DatabaseSync, ...given) {
      asked.push([this, given[0]]);
      return prepare.apply(this, given);
    });
  try {
    run();
  } finally {
    watched.mockRestore();
  }
  return asked
    .filter(([, sql]) => tables.every((table) => sql.includes(table)))
    .map(([db, sql]) =>
      db
        .prepare(`EXPLAIN QUERY PLAN ${sql}`)
        .all()
        .map(({ detail }) => String(detail))
        .join("\n")
    );
};
const report =
  (id: string, filters: object = {}) =>
  (): void => {
    valueOf(
      world.call("dashboard.report.page", {
        id,
        request: { filters, limit: 50 },
      })
    );
  };
const EVERY_DAY = { period: { from: "2016-01-01", to: "2030-12-31" } };

it("Usta performansı reads the persons' lines from their own index, once", () => {
  const plans = plansOf(
    report("service.r24", EVERY_DAY),
    "service_job_finish",
    "employee_staff"
  );
  expect(plans).toHaveLength(1);
  expect(plans[0]).toContain("USING COVERING INDEX service_person_line_idx");
  expect(plans[0]).not.toContain("workorder_line_order_idx");
});

it("Kapora ve kalan tahsilat reads the jobs by their day and their invoices, each from its index", () => {
  const plans = plansOf(report("service.r26"), "service_work_order_amount");
  expect(plans).toHaveLength(2);
  for (const plan of plans) {
    expect(plan).toContain("SCAN w USING COVERING INDEX service_job_day_idx");
    expect(plan).toContain("USING COVERING INDEX service_job_invoice_idx");
    // From the open debts to their movements, never a movement of every job.
    expect(plan).toMatch(/^SCAN oi/m);
  }
  // The newest jobs stand first in it: the page is not sorted out of all of them.
  const page = plans.filter((plan) => plan.includes("ORDER BY"));
  expect(page).toHaveLength(1);
  expect(page[0]).toContain("USE TEMP B-TREE FOR LAST TERM OF ORDER BY");
});

it("the month's prim reads the return jobs alone", () => {
  const plans = plansOf(
    () => valueOf(world.call("commission.month", { month: "2026-12" })),
    "return_confirmed_at",
    "earlier_ended_on"
  );
  expect(plans).toHaveLength(1);
  expect(plans[0]).toContain("SCAN w USING INDEX service_return_job_idx");
});
