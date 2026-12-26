import { createStore } from "@handijitcom/data/sqlite";
import type { WorkOrder } from "@handijitcom/domain-work-order";

import { SERVICE_TABLE } from "./schema";
import type { ServiceWorld } from "./world";

/** What a job came to as it ended (`service_job_finish`), but its days. */
type FinishFacts = {
  readonly type_id: string;
  readonly account_id: string | null;
  readonly coverage_type: string;
  readonly payer_account_id: string | null;
  readonly return_job: number | boolean;
  readonly labour_net: number;
  readonly part_net: number;
  readonly net: number;
  readonly vat: number;
  readonly gross: number;
  /** Null when a foreign job has stock costs. */
  readonly cost: number | null;
  readonly resources_json: string;
  readonly faults_json: string;
};

type FinishRow = FinishFacts & {
  readonly id: string;
  readonly version: number;
  readonly work_order_id: string;
  readonly day: string;
  readonly delivered_on: string | null;
  readonly step: number;
  readonly takes_back_id: string | null;
  readonly kept_lines: number | boolean;
};

/** The amounts, which go back below zero. */
const AMOUNTS = [
  "labour_net",
  "part_net",
  "net",
  "vat",
  "gross",
  "cost",
] as const;

/**
 * The cost of a finish `f`: as it was told; one from before the finishes were kept has the job's own
 * (`service_order_cost`).
 */
const FINISH_COST_SQL =
  "COALESCE(f.cost, f.step * service_order_cost(f.work_order_id))";

/**
 * The lines of the finishes, `f` the finish (its day, its step) and `l` its line: a job that stands
 * has its own lines, which are locked; one taken back has them as they were then. `where` is over
 * both.
 */
const finishLinesSql = (columns: string, where: string): string =>
  `SELECT ${columns} FROM service_job_finish f
     JOIN (SELECT id, work_order_id, id AS line_id, kind, employee_id, item_id, quantity,
         unit_price, discount_rate, NULL AS net FROM workorder_line WHERE deleted_at IS NULL) l
       ON l.work_order_id = f.work_order_id
     JOIN workorder_work_order w ON w.id = f.work_order_id
    WHERE f.deleted_at IS NULL AND f.kept_lines = 0 AND w.deleted_at IS NULL AND ${where}
   UNION ALL
   SELECT ${columns} FROM service_job_finish f
     JOIN (SELECT id, finish_id, line_id, kind, employee_id, item_id, quantity,
         0 AS unit_price, 0 AS discount_rate, net FROM service_job_finish_line
         WHERE deleted_at IS NULL) l
       ON l.finish_id = COALESCE(f.takes_back_id, f.id)
     JOIN workorder_work_order w ON w.id = f.work_order_id
    WHERE f.deleted_at IS NULL AND f.kept_lines = 1 AND w.deleted_at IS NULL AND ${where}`;

/** A finish line's amount without the VAT (`finishLinesSql`). */
const FINISH_LINE_NET_SQL =
  "COALESCE(l.net, service_line_net(l.quantity, l.unit_price, l.discount_rate, w.currency))";

type FinishedJobs = {
  /**
   * Keeps the job's end as it stands now: a job that ended is a row of the day, one opened again
   * takes it back on its own day, and one that ended again is a row of the new day. What is ended,
   * changed and opened again on one day leaves the last alone.
   */
  readonly sync: (orderId: string) => void;
};

/**
 * The ends of the jobs, day by day (`service_job_finish`): what the period reports and the prim
 * read, so that a day already reported never changes.
 */
const finishedJobs = (world: ServiceWorld): FinishedJobs => {
  const { workOrders } = world.services;
  const { db, data } = world.engine.context;
  const finishes = createStore<FinishRow>(
    data,
    SERVICE_TABLE.service_job_finish
  );
  const lines = createStore<{ id: string; version: number }>(
    data,
    SERVICE_TABLE.service_job_finish_line
  );
  const standing = (orderId: string): FinishRow | undefined =>
    finishes.list({
      where: "work_order_id = ? AND step = 1 AND kept_lines = 0",
      params: [orderId],
    })[0];
  const amountOf = db.prepare(
    "SELECT labour_net, part_net, net, vat, gross FROM service_work_order_amount WHERE work_order_id = ?"
  );
  const coverageOf = db.prepare(
    `SELECT coverage_type, payer_account_id FROM workorder_coverage
      WHERE work_order_id = ? AND deleted_at IS NULL ORDER BY created_at, id LIMIT 1`
  );
  const resourcesOf = db.prepare(
    `SELECT json_group_array(id) AS ids FROM (SELECT DISTINCT a.resource_id AS id
       FROM scheduling_plan p JOIN scheduling_allocation a
         ON a.owner_type = 'scheduling.plan' AND a.owner_id = p.id
      WHERE p.owner_id = ? AND p.deleted_at IS NULL ORDER BY 1)`
  );
  const faultsOf = db.prepare(
    `SELECT json_group_array(id) AS ids FROM (SELECT DISTINCT fault_code_id AS id
       FROM service_work_order_fault WHERE work_order_id = ? AND deleted_at IS NULL ORDER BY 1)`
  );
  const factsOf = (order: WorkOrder): FinishFacts => {
    // A work order is opened with its coverage, and keeps one.
    const coverage = coverageOf.get(order.id) as Pick<
      FinishFacts,
      "coverage_type" | "payer_account_id"
    >;
    const [profit] = workOrders.profitability({ workOrderIds: [order.id] });
    return {
      type_id: order.typeId,
      account_id: order.customerAccountId,
      coverage_type: coverage.coverage_type,
      payer_account_id: coverage.payer_account_id,
      return_job: order.returnJob,
      ...(amountOf.get(order.id) as Pick<
        FinishFacts,
        "labour_net" | "part_net" | "net" | "vat" | "gross"
      >),
      cost: (profit as { cost: number | null }).cost,
      resources_json: (resourcesOf.get(order.id) as { ids: string }).ids,
      faults_json: (faultsOf.get(order.id) as { ids: string }).ids,
    };
  };
  const isSame = (row: FinishRow, facts: FinishFacts): boolean =>
    (Object.keys(facts) as (keyof FinishFacts)[]).every((key) =>
      key === "return_job"
        ? Number(row[key]) === Number(facts[key])
        : // One from before the finishes were kept reads the job's own cost.
          (key === "cost" && row.cost === null) || row[key] === facts[key]
    );

  /** Takes a finish of an earlier day back on `day`, with its lines as they were. */
  const takeBack = (row: FinishRow, day: string): void => {
    for (const line of workOrders.listLines({ workOrderId: row.work_order_id }))
      lines.insert({
        finish_id: row.id,
        line_id: line.id,
        kind: line.kind,
        employee_id: line.employeeId,
        item_id: line.itemId,
        quantity: line.quantity,
        net: line.net,
      });
    finishes.update(row.id, row.version, { kept_lines: true });
    finishes.insert({
      work_order_id: row.work_order_id,
      day,
      delivered_on: row.delivered_on === null ? null : day,
      step: -1,
      takes_back_id: row.id,
      kept_lines: true,
      type_id: row.type_id,
      account_id: row.account_id,
      coverage_type: row.coverage_type,
      payer_account_id: row.payer_account_id,
      return_job: Boolean(row.return_job),
      ...(Object.fromEntries(
        AMOUNTS.map((key) => [key, row[key] === null ? null : 0 - row[key]])
      ) as Pick<FinishRow, (typeof AMOUNTS)[number]>),
      resources_json: row.resources_json,
      faults_json: row.faults_json,
    });
  };

  return {
    sync: (orderId) => {
      // Asked of a job just written: a deleted one, which never ended, tells nothing.
      const order = workOrders.getWorkOrder({ id: orderId }) as WorkOrder;
      const row = standing(orderId);
      const isDone = ["completed", "delivered", "closed"].includes(
        order.status
      );
      if (row === undefined && !isDone) return;
      // Never before the day it came: the file's clock does not go back.
      const day = world.bookedOn();
      const isDelivered = isDone && order.status !== "completed";
      const facts = isDone ? factsOf(order) : null;
      if (row !== undefined && facts !== null && isSame(row, facts)) {
        if (isDelivered && row.delivered_on === null)
          finishes.update(row.id, row.version, { delivered_on: day });
        return;
      }
      if (row !== undefined) {
        if (row.day === day) finishes.remove(row.id, row.version);
        else takeBack(row, day);
      }
      if (facts !== null)
        finishes.insert({
          work_order_id: orderId,
          day,
          delivered_on: isDelivered ? day : null,
          step: 1,
          takes_back_id: null,
          kept_lines: false,
          ...facts,
          return_job: Boolean(facts.return_job),
        });
    },
  };
};

export type { FinishedJobs };
export { FINISH_COST_SQL, FINISH_LINE_NET_SQL, finishedJobs, finishLinesSql };
