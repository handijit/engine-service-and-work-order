import { WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";
import { NO_OBJECT_CODE } from "@handijitcom/engine-service-and-work-order";

import { REFUNDED_SQL } from "./documents";
import { jobWork, listWork } from "./job-figures";
import { ACCRUAL_SOURCE } from "./debt";
import type { ServiceWorld } from "./world";

/** The records in hand, by id. */
const OF_PAGE = "SELECT value FROM json_each(?1)";

/** A record's last job. */
type LastJob = {
  readonly id: string;
  readonly day: string;
  /** What was done, in one line and whole; null while nothing is written. */
  readonly work: string | null;
  readonly workAll: string | null;
  /** What it came to; null for a cancelled one. */
  readonly total: number | null;
};

/** What the lists say of a customer beside their card (kuruş). */
type AccountFigures = {
  /** Their vehicles' plates (their devices' numbers), the latest first. */
  readonly codes: readonly string[];
  readonly overdue: number;
  readonly lastJob: LastJob | null;
  readonly lastPayment: {
    readonly day: string;
    readonly amount: number;
  } | null;
  /** What their work came to in all: no devir, no debt written by hand. */
  readonly turnover: number;
};

/** What the lists say of a vehicle (a device) beside its card. */
type ObjectFigures = {
  readonly year: number | null;
  readonly meter: number | null;
  readonly lastJob: LastJob | null;
  /** What its jobs came to in all, and what is still owed of them. */
  readonly spent: number;
  readonly remaining: number;
  readonly inspectionOn: string | null;
  readonly insuranceOn: string | null;
};

const NO_ACCOUNT: AccountFigures = {
  codes: [],
  overdue: 0,
  lastJob: null,
  lastPayment: null,
  turnover: 0,
};
const NO_OBJECT: ObjectFigures = {
  year: null,
  meter: null,
  lastJob: null,
  spent: 0,
  remaining: 0,
  inspectionOn: null,
  insuranceOn: null,
};

/** The last job of each record that has one, cancelled ones only where there is no other. */
const lastJobSql = (column: "customer_account_id" | "object_id"): string =>
  `SELECT owner, id, day, total FROM (
     SELECT w.${column} AS owner, w.id AS id, w.opened_on AS day,
       CASE w.status WHEN 'cancelled' THEN NULL ELSE COALESCE(t.gross, 0) END AS total,
       ROW_NUMBER() OVER (PARTITION BY w.${column}
         ORDER BY w.status = 'cancelled', w.opened_on DESC, w.code_key DESC) AS place
     FROM workorder_work_order w LEFT JOIN service_work_order_amount t ON t.work_order_id = w.id
    WHERE ${column === "object_id" ? "w.object_type = 'asset.object' AND " : ""}w.${column} IN (${OF_PAGE})
      AND w.deleted_at IS NULL) WHERE place = 1`;

/** Reads one query of a kind for a whole page, never one a row. */
const reader =
  (world: ServiceWorld, ids: readonly string[]) =>
  <Row>(sql: string, ...more: string[]): Row[] =>
    world.engine.context.db
      .prepare(sql)
      .all(JSON.stringify(ids), ...more) as Row[];

/** Gathers the figures of a page, record by record. */
const gather = <Figures>(
  nothing: Figures
): {
  readonly add: (id: string, more: Partial<Figures>) => void;
  readonly of: (id: string) => Figures;
} => {
  const found = new Map<string, Figures>();
  const of = (id: string): Figures => found.get(id) ?? nothing;
  return { add: (id, more) => void found.set(id, { ...of(id), ...more }), of };
};

/** The last jobs of a page's records, each with what was done on it. */
const addLastJobs = (
  world: ServiceWorld,
  ids: readonly string[],
  column: "customer_account_id" | "object_id",
  add: (id: string, more: { lastJob: LastJob }) => void
): void => {
  const jobs = reader(
    world,
    ids
  )<Omit<LastJob, "work" | "workAll"> & { owner: string }>(lastJobSql(column));
  const work = jobWork(world)(jobs.map(({ id }) => id));
  for (const { owner, ...job } of jobs)
    add(owner, { lastJob: { ...job, ...listWork(work.get(job.id)) } });
};

const accountFigures =
  (world: ServiceWorld) =>
  (ids: readonly string[]): ((id: string) => AccountFigures) => {
    const read = reader(world, ids);
    const { add, of } = gather(NO_ACCOUNT);
    for (const { id, code } of read<{ id: string; code: string }>(
      // A device without a number by its name.
      `SELECT s.party_id AS id, COALESCE(NULLIF(service_object_code(o.id, o.code), '${NO_OBJECT_CODE}'), o.name) AS code
         FROM asset_ownership s JOIN asset_object o ON o.id = s.object_id AND o.deleted_at IS NULL
        WHERE s.party_id IN (${OF_PAGE}) AND s.role = 'owner' AND s.to_date IS NULL
          AND s.deleted_at IS NULL AND (o.code <> '' OR o.name <> '')
        ORDER BY s.from_date DESC, o.code`
    ))
      add(id, { codes: [...of(id).codes, code] });
    for (const { id, overdue } of read<{ id: string; overdue: number }>(
      `SELECT o.account_id AS id, SUM(o.open_amount) AS overdue
         FROM party_open_item o JOIN party_item_due d ON d.movement_id = o.movement_id
          AND d.deleted_at IS NULL AND d.due_on < ?2
        WHERE o.account_id IN (${OF_PAGE}) AND o.side = 'debit' GROUP BY o.account_id`,
      world.today()
    ))
      add(id, { overdue });
    for (const { id, turnover } of read<{ id: string; turnover: number }>(
      `SELECT account_id AS id, SUM(amount) AS turnover FROM party_movement
        WHERE account_id IN (${OF_PAGE}) AND side = 'debit' AND reversal_of IS NULL
          AND reversed_by IS NULL AND source_type IN ('${WORK_ORDER_TYPE}', '${ACCRUAL_SOURCE}')
        GROUP BY account_id`
    ))
      add(id, { turnover });
    for (const { id, day, amount } of read<{
      id: string;
      day: string;
      amount: number;
    }>(
      `SELECT id, day, amount FROM (
         SELECT m.party_account_id AS id, m.date AS day, m.amount AS amount,
           ROW_NUMBER() OVER (PARTITION BY m.party_account_id
             ORDER BY m.date DESC, m.created_at DESC, m.id DESC) AS place
         FROM treasury_movement m
        WHERE m.party_account_id IN (${OF_PAGE}) AND m.kind IN ('collection', 'down_payment')
          AND m.deleted_at IS NULL AND m.reversal_of IS NULL AND m.reversed_by IS NULL
          AND NOT ${REFUNDED_SQL}) WHERE place = 1`
    ))
      add(id, { lastPayment: { day, amount } });
    addLastJobs(world, ids, "customer_account_id", add);
    return of;
  };

const objectFigures =
  (world: ServiceWorld) =>
  (ids: readonly string[]): ((id: string) => ObjectFigures) => {
    const read = reader(world, ids);
    const { add, of } = gather(NO_OBJECT);
    for (const { id, ...card } of read<
      { id: string } & Pick<
        ObjectFigures,
        "year" | "inspectionOn" | "insuranceOn"
      >
    >(
      `SELECT object_id AS id, model_year AS year, inspection_due_on AS inspectionOn,
         traffic_insurance_ends_on AS insuranceOn
         FROM vehicle_profile WHERE object_id IN (${OF_PAGE}) AND deleted_at IS NULL`
    ))
      add(id, card);
    for (const { id, meter } of read<{ id: string; meter: number }>(
      `SELECT object_id AS id, value AS meter FROM asset_meter_reading
        WHERE object_id IN (${OF_PAGE}) AND kind = 'reading' AND voided_by IS NULL
          AND deleted_at IS NULL ORDER BY read_at, id`
    ))
      add(id, { meter });
    for (const { id, spent } of read<{ id: string; spent: number }>(
      `SELECT w.object_id AS id, SUM(t.gross) AS spent FROM workorder_work_order w
         JOIN service_work_order_amount t ON t.work_order_id = w.id
        WHERE w.object_type = 'asset.object' AND w.object_id IN (${OF_PAGE}) AND w.deleted_at IS NULL AND w.status <> 'cancelled'
        GROUP BY w.object_id`
    ))
      add(id, { spent });
    for (const { id, remaining } of read<{ id: string; remaining: number }>(
      `SELECT w.object_id AS id, SUM(o.open_amount) AS remaining FROM workorder_work_order w
         JOIN party_movement m ON m.source_type = '${WORK_ORDER_TYPE}' AND m.source_id = w.id
         JOIN party_open_item o ON o.movement_id = m.id AND o.side = 'debit'
        WHERE w.object_type = 'asset.object' AND w.object_id IN (${OF_PAGE}) AND w.deleted_at IS NULL GROUP BY w.object_id`
    ))
      add(id, { remaining });
    addLastJobs(world, ids, "object_id", add);
    return of;
  };

export type { AccountFigures, ObjectFigures };
export { accountFigures, objectFigures };
