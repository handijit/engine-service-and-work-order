import { WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";
import { workText } from "@handijitcom/engine-kit/sqlite";

import { elsewhereSql } from "./elsewhere";
import { orderAmounts, typedDiscount } from "./order-amount";
import type { ServiceWorld } from "./world";

/** What the lists say of a job beside its own card (KABUK-VE-CIKTI K). */
type JobFigures = {
  /** What was done, in one line ("Yağ değişimi +2") and whole; null while nothing is written. */
  readonly work: string | null;
  readonly workAll: string | null;
  /** The kilometres (hours) read on it. */
  readonly meter: number | null;
  /** What was taken for it and what is still owed, of all its payers (kuruş). */
  readonly paid: number;
  readonly remaining: number;
  /** The discount as it was typed. */
  readonly discount: ReturnType<typeof typedDiscount>;
};

/** The jobs in hand, by id. */
const OF_PAGE = "SELECT value FROM json_each(?1)";

/** Every debt written for the jobs and still standing, by its job. */
const DEBTS = `SELECT m.source_id AS job, m.id AS id, m.account_id AS account, COALESCE(o.open_amount, 0) AS open
   FROM party_movement m LEFT JOIN party_open_item o ON o.movement_id = m.id
  WHERE m.source_type = '${WORK_ORDER_TYPE}' AND m.source_id IN (${OF_PAGE})
    AND m.side = 'debit' AND m.reversal_of IS NULL AND m.reversed_by IS NULL`;
/** The money taken for the jobs themselves, and what was given back of it. */
const OWN = `SELECT t.source_id AS job, t.kind AS kind, p.id AS id, p.amount AS amount, p.side AS side
   FROM treasury_movement t JOIN party_movement p ON p.id = t.party_movement_id
  WHERE t.source_type = '${WORK_ORDER_TYPE}' AND t.source_id IN (${OF_PAGE})
    AND t.deleted_at IS NULL AND t.reversal_of IS NULL AND t.reversed_by IS NULL
    AND (t.kind <> 'refund' OR t.document_ref_type IS NOT 'treasury.movement')
    AND p.reversed_by IS NULL`;

/**
 * What was taken for each job (as `jobMoney` counts one, but of all its payers): its own payments
 * but what they closed of other debts, what the customers' other payments closed of it, less what was given back.
 */
const PAID_SQL = `WITH debt AS (${DEBTS}), own AS (${OWN}),
  closing AS (SELECT job, id FROM debt UNION SELECT job, id FROM own WHERE kind = 'refund'),
  part AS (
    SELECT job, amount - CASE WHEN (SELECT status FROM workorder_work_order WHERE id = job) = 'cancelled'
        THEN 0 ELSE ${elsewhereSql("own.job", "own.id")} END AS amount
      FROM own WHERE kind <> 'refund' AND side = 'credit'
    UNION ALL SELECT job, -amount FROM own WHERE kind = 'refund'
    UNION ALL SELECT c.job, a.amount FROM closing c
      JOIN party_allocation a ON a.debit_id = c.id AND a.reversal_of IS NULL AND a.reversed_by IS NULL
      JOIN party_movement p ON p.id = a.credit_id AND p.side = 'credit' AND p.reversed_by IS NULL
     WHERE NOT EXISTS (SELECT 1 FROM own o WHERE o.job = c.job AND o.id = a.credit_id
       AND o.kind <> 'refund'))
  SELECT job AS id, MAX(0, SUM(amount)) AS paid FROM part GROUP BY job`;
const REMAINING_SQL = `SELECT job AS id, SUM(open) AS remaining FROM (${DEBTS}) GROUP BY job`;
/** The services and the named labour, then what was written of the job, then its parts. */
const WORK_SQL = `SELECT l.work_order_id AS id, l.kind AS kind, l.description AS text FROM workorder_line l
  WHERE l.work_order_id IN (${OF_PAGE}) AND l.deleted_at IS NULL
  ORDER BY l.kind DESC, l.sort_order, l.id`;
const METER_SQL = `SELECT w.id AS id, r.value AS value FROM workorder_work_order w
  JOIN asset_meter_reading r ON r.object_id = w.object_id AND r.source_id = w.id
    AND r.kind = 'reading' AND r.voided_by IS NULL AND r.deleted_at IS NULL
  WHERE w.id IN (${OF_PAGE}) ORDER BY r.read_at`;
const DISCOUNT_SQL = `SELECT work_order_id AS id, rate, amount FROM service_work_order_discount
  WHERE work_order_id IN (${OF_PAGE}) AND deleted_at IS NULL`;

const NOTHING: JobFigures = {
  work: null,
  workAll: null,
  meter: null,
  paid: 0,
  remaining: 0,
  discount: null,
};

/** What was done on each job, by name, one query for them all; none for one with nothing. */
const jobWork =
  (world: ServiceWorld) =>
  (ids: readonly string[]): ReadonlyMap<string, readonly string[]> => {
    const words = new Map<string, string[]>();
    for (const { id, kind, text } of world.engine.context.db
      .prepare(WORK_SQL)
      .all(JSON.stringify(ids)) as {
      id: string;
      kind: string;
      text: string;
    }[]) {
      const all = words.get(id) ?? [];
      // A labour without a name says nothing where another line does.
      all.push(kind === "labour" && text === world.texts.labour ? "" : text);
      words.set(id, all);
    }
    return new Map(
      [...words].map(([id, all]) => {
        const named = all.filter((text) => text !== "");
        return [id, named.length > 0 ? named : [world.texts.labour]];
      })
    );
  };

/** A list's words for them: the first of them and how many more there are, and all of them. */
const listWork = (
  names: readonly string[] | undefined
): { readonly work: string | null; readonly workAll: string | null } =>
  names === undefined
    ? { work: null, workAll: null }
    : { work: workText(names, 1), workAll: workText(names, names.length) };

/**
 * What a list says of its jobs beside their cards: one query of each kind for the whole page,
 * never one a row.
 */
const jobFigures = (
  world: ServiceWorld
): ((ids: readonly string[]) => (id: string) => JobFigures) => {
  const { db } = world.engine.context;
  const amounts = orderAmounts(world);
  const workOf = jobWork(world);
  return (ids) => {
    const page = JSON.stringify(ids);
    const read = <Row>(sql: string): Row[] =>
      db.prepare(sql).all(page) as Row[];
    const found = new Map<string, JobFigures>();
    const add = (id: string, more: Partial<JobFigures>): void => {
      found.set(id, { ...(found.get(id) ?? NOTHING), ...more });
    };
    for (const [id, names] of workOf(ids)) add(id, listWork(names));
    for (const { id, value } of read<{ id: string; value: number }>(METER_SQL))
      add(id, { meter: value });
    for (const { id, paid } of read<{ id: string; paid: number }>(PAID_SQL))
      add(id, { paid });
    for (const { id, remaining } of read<{ id: string; remaining: number }>(
      REMAINING_SQL
    ))
      add(id, { remaining });
    for (const { id, ...discount } of read<{
      id: string;
      rate: number | null;
      amount: number;
    }>(DISCOUNT_SQL))
      add(id, {
        discount: typedDiscount(
          { ...discount, settled: null },
          // A percent says itself; what an amount comes to is the job's own calculation.
          discount.amount === 0 ? 0 : amounts.of(id).discount
        ),
      });
    return (id) => found.get(id) ?? NOTHING;
  };
};

/** The sums under a list of jobs: how many, what they come to and what is still owed (kuruş). */
type JobTotals = {
  readonly count: number;
  readonly total: number;
  readonly remaining: number;
};

export type { JobFigures, JobTotals };
export { jobFigures, jobWork, listWork };
