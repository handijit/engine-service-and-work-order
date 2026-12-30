import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { expect, it } from "vitest";

import { scanWatch } from "../support/scans";
import { SLOW, valueOf } from "../support/world";

/** What one opened record asks of the file, by operation. */
const openings = (
  world: TestWorld
): readonly (readonly [string, unknown])[] => {
  const ids = (sql: string): string[] =>
    world.read<{ id: string }>(sql).map(({ id }) => id);
  const jobs = ids("SELECT id FROM workorder_work_order LIMIT 5");
  const accounts = ids(
    "SELECT DISTINCT account_id AS id FROM party_movement WHERE deleted_at IS NULL"
  );
  const suppliers = ids(
    `SELECT DISTINCT account_id AS id FROM commercialdocument_document
      WHERE type LIKE 'purchase%'`
  );
  const orders = ids(
    "SELECT id FROM commercialdocument_document WHERE type = 'purchase_order'"
  );
  const parts = ids(
    "SELECT id FROM product_product WHERE kind = 'stock' LIMIT 5"
  );
  for (const found of [jobs, accounts, suppliers, orders, parts])
    expect(found.length).toBeGreaterThan(0);
  return [
    ["workorder.labour.names", {}],
    ...ids("SELECT id FROM asset_object LIMIT 5").map(
      (object) => ["workorder.view.list", { object }] as const
    ),
    ...jobs.flatMap((workOrder) => [
      ["workorder.line.list", { workOrder }] as const,
      ["workorder.work-order:get", workOrder] as const,
    ]),
    ...[...accounts, ...suppliers].flatMap((account) => [
      ["billing.statement", { account }] as const,
      ["billing.account.state", { account }] as const,
    ]),
    ...suppliers.map(
      (account) => ["parts.supplier.view", { account }] as const
    ),
    ...orders.map((id) => ["parts.purchaseOrder.lines", { id }] as const),
    ...parts.flatMap((product) => [
      ["parts.part.view", { product }] as const,
      ["parts.part.movements", { product }] as const,
    ]),
  ];
};

it(
  "opens a job, an account, a supplier, an order and a part without reading a growing table whole",
  () => {
    const watch = scanWatch();
    const world = createTestWorld({ sector: watch.sector });
    try {
      valueOf(world.call("sample.load"));
      const asked = openings(world);
      watch.take();
      const found = asked.flatMap(([name, input]) => {
        const answer = world.call(name, input) as { ok?: boolean };
        expect([name, answer.ok]).not.toEqual([name, false]);
        return watch.take().map(({ table, sql }) => `${name} ${table}: ${sql}`);
      });
      expect(found).toEqual([]);
    } finally {
      world.close();
    }
  },
  SLOW
);
