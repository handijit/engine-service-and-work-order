import { createStore } from "@handijitcom/data/sqlite";
import type { WorkOrder } from "@handijitcom/domain-work-order";
import { SERVICE_TEXTS } from "@handijitcom/engine-service-and-work-order";

import { earlierJobSql } from "./earlier-jobs";
import { lineBase, orderAmounts } from "./order-amount";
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
     JOIN (SELECT id, work_order_id, id AS line_id, kind, employee_id, item_id, quantity, unit_code,
         unit_price, discount_rate, vat_rate, NULL AS net FROM workorder_line WHERE deleted_at IS NULL) l
       ON l.work_order_id = f.work_order_id
     JOIN workorder_work_order w ON w.id = f.work_order_id
    WHERE f.deleted_at IS NULL AND f.kept_lines = 0 AND w.deleted_at IS NULL AND ${where}
   UNION ALL
   SELECT ${columns} FROM service_job_finish f
     JOIN (SELECT id, finish_id, line_id, kind, employee_id, item_id, quantity, unit_code,
         0 AS unit_price, 0 AS discount_rate, 0 AS vat_rate, net FROM service_job_finish_line
         WHERE deleted_at IS NULL) l
       ON l.finish_id = COALESCE(f.takes_back_id, f.id)
     JOIN workorder_work_order w ON w.id = f.work_order_id
    WHERE f.deleted_at IS NULL AND f.kept_lines = 1 AND w.deleted_at IS NULL AND ${where}`;

/**
 * A finish line's amount without its VAT (`finishLinesSql`): the prim's base. As its paper's row
 * says it (`lineBase`); a job an earlier version priced net keeps the amount that version paid by.
 */
const FINISH_LINE_NET_SQL = `COALESCE(l.net, CASE (SELECT v.is_priced_net FROM service_work_order_vat v
    WHERE v.work_order_id = f.work_order_id AND v.deleted_at IS NULL)
  WHEN 1 THEN service_line_net(l.quantity, l.unit_price, l.discount_rate, w.currency)
  WHEN 0 THEN service_line_base(l.quantity, l.unit_price, l.discount_rate, l.vat_rate, 0)
  ELSE service_line_base(l.quantity, l.unit_price, l.discount_rate, l.vat_rate, 1) END)`;

/**
 * What was done on the job `alias`, in words: its services and its named labour, then what is written. For the
 * lists and the papers that have no table of its lines.
 */
const doneWorkSql = (alias: string): string =>
  `(SELECT TRIM(COALESCE(group_concat(s.description, ', '), '')
      || CASE WHEN COUNT(*) > 0 AND ${alias}.work_done <> '' THEN ', ' ELSE '' END
      || ${alias}.work_done)
     FROM (SELECT description FROM workorder_line WHERE work_order_id = ${alias}.id
       AND (kind = 'service' OR (kind = 'labour' AND description <> '${SERVICE_TEXTS.labour}'))
       AND deleted_at IS NULL ORDER BY kind DESC, sort_order, id) s)`;

/** What the lines of a service, or of a person, came to in a period and when the last one was. */
type LineFigures = {
  readonly id: string;
  /** How many of them (`Qty4`). */
  readonly quantity: number;
  readonly jobs: number;
  /** Without VAT, in kuruş. */
  readonly net: number;
  readonly lastOn: string | null;
};

/**
 * The figures of every service's or every person's lines, read once for the whole list. A person's
 * last job is the period's (Personel is read month by month), a service's the last there was.
 */
const lineFigures = (
  world: ServiceWorld,
  of: "service" | "person",
  [from, to]: readonly [string, string]
): ReadonlyMap<string, LineFigures> => {
  const id =
    of === "person"
      ? "l.employee_id"
      : "(SELECT v.product_id FROM product_variant v WHERE v.id = l.item_id)";
  const kinds = of === "person" ? "'labour', 'service'" : "'service'";
  const rows = world.engine.context.db
    .prepare(
      `WITH line AS (${finishLinesSql(
        `f.id AS finish, f.step AS step, f.day AS day, f.kept_lines AS kept, ${id} AS id,
          f.day BETWEEN ?1 AND ?2 AS inside, l.quantity AS quantity,
          CASE WHEN f.day BETWEEN ?1 AND ?2 THEN ${FINISH_LINE_NET_SQL} ELSE 0 END AS net`,
        `l.kind IN (${kinds})${of === "person" ? " AND f.day BETWEEN ?1 AND ?2" : ""}`
      )}),
        job AS (SELECT id, step, inside, SUM(quantity) AS quantity, SUM(net) AS net,
            MAX(CASE WHEN step = 1 AND kept = 0 THEN day END) AS last_on
          FROM line WHERE id IS NOT NULL GROUP BY finish, id)
        SELECT id, SUM(inside * step * quantity) AS quantity, SUM(inside * step) AS jobs,
          SUM(inside * step * net) AS net, MAX(last_on) AS lastOn FROM job GROUP BY id`
    )
    .all(from, to) as LineFigures[];
  return new Map(rows.map((row) => [row.id, row]));
};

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
  const earlierLines = db.prepare(
    `SELECT COUNT(*) AS lines FROM workorder_line l
      WHERE l.work_order_id = ? AND l.deleted_at IS NULL AND ${earlierJobSql("l.work_order_id")}`
  );
  /**
   * An earlier version rounded a job's VAT over the whole job, an invoice does by the line: while
   * the work is the same, what the reports told stays, a kuruş off its lines' or not.
   */
  const isRoundedOnly = (row: FinishRow, facts: FinishFacts): boolean =>
    row.net === facts.net &&
    Math.abs(row.vat - facts.vat) <=
      (earlierLines.get(row.work_order_id) as { lines: number }).lines;
  const isSame = (row: FinishRow, facts: FinishFacts): boolean =>
    (Object.keys(facts) as (keyof FinishFacts)[]).every((key) =>
      key === "vat" || key === "gross"
        ? row[key] === facts[key] || isRoundedOnly(row, facts)
        : key === "return_job"
          ? Number(row[key]) === Number(facts[key])
          : // One from before the finishes were kept reads the job's own cost.
            (key === "cost" && row.cost === null) || row[key] === facts[key]
    );

  const amounts = orderAmounts(world);
  /** Takes a finish of an earlier day back on `day`, with its lines as they were. */
  const takeBack = (row: FinishRow, day: string): void => {
    const isPricedNet = amounts.isPricedNet(row.work_order_id);
    const isVatIncluded = amounts.isVatIncluded(row.work_order_id);
    for (const line of workOrders.listLines({ workOrderId: row.work_order_id }))
      lines.insert({
        finish_id: row.id,
        line_id: line.id,
        kind: line.kind,
        employee_id: line.employeeId,
        item_id: line.itemId,
        quantity: line.quantity,
        unit_code: line.unitCode,
        net: isPricedNet ? line.net : lineBase(line, isVatIncluded),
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
export {
  doneWorkSql,
  FINISH_COST_SQL,
  FINISH_LINE_NET_SQL,
  finishedJobs,
  finishLinesSql,
  lineFigures,
};
