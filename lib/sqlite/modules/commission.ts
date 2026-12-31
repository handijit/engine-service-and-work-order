import { findsText } from "@handijitcom/engine-service-and-work-order";
import { instantToZonedTime } from "@handijitcom/date";
import {
  COMMISSION_TEXTS,
  pickRule,
  statementDocumentData,
  statementTemplate,
} from "@handijitcom/domain-commission";
import type {
  Line,
  RefundFact,
  ReturnFact,
  Rule,
  Statement,
  WorkFact,
} from "@handijitcom/domain-commission";
import { createCommissionService } from "@handijitcom/domain-commission/sqlite";
import { WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";
import type { RecordServiceRow } from "@handijitcom/engine-kit";
import {
  COMMISSION_METHOD_OPTIONS,
  COMMISSION_RULE,
  serviceError,
} from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import {
  earlierJobSql,
  JOBS_OF,
  RULE_JOBS,
  UNPAID_NOTES,
} from "../earlier-jobs";
import { FINISH_LINE_NET_SQL, finishLinesSql } from "../finished-jobs";
import { objectLeadSql } from "../object-name";
import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import { fieldOf, textOf } from "../values";
import { notFound } from "../world";
import type { ServiceWorld } from "../world";

/** The statement's headings as the staff member who gets it says them. */
const STATEMENT_TEXTS: typeof COMMISSION_TEXTS = {
  ...COMMISSION_TEXTS,
  statement: {
    ...COMMISSION_TEXTS.statement,
    status: "Onay",
    printedAt: "Yazdırma tarihi",
    reference: "İş",
    note: "Yapılan iş",
    base: "İşçilik (KDV hariç)",
    earned: "Hak edilen",
    amount: "Bu ay yazılan",
    payable: "Toplam prim",
    total: "Ayın toplam primi",
    empty: "Bu ay prim yok.",
  },
};

const id = z.string().min(1);
const version = z.number().int().min(1);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

const MONTHS = [
  "Ocak",
  "Şubat",
  "Mart",
  "Nisan",
  "Mayıs",
  "Haziran",
  "Temmuz",
  "Ağustos",
  "Eylül",
  "Ekim",
  "Kasım",
  "Aralık",
];

/** A period's name when none is given: "Aralık 2026" for a whole month, else its days. */
export const periodLabel = (startsOn: string, endsOn: string): string => {
  const [year, month] = startsOn.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (
    startsOn.endsWith("-01") &&
    endsOn === `${startsOn.slice(0, 8)}${String(last)}`
  )
    return `${MONTHS[month - 1] as string} ${String(year)}`;
  const day = (iso: string) => iso.split("-").reverse().join(".");
  return `${day(startsOn)} – ${day(endsOn)}`;
};

/** A month's first and last day (`2026-12` → 2026-12-01, 2026-12-31). */
const monthDays = (month: string): { startsOn: string; endsOn: string } => {
  const [year, number] = month.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(year, number, 0)).getUTCDate();
  return {
    startsOn: `${month}-01`,
    endsOn: `${month}-${String(last).padStart(2, "0")}`,
  };
};

/** A work order line's source type, as a fact names it. */
const LINE_TYPE = "workorder.line";
/** A reopening's, as what takes a prim back names it. */
const FINISH_TYPE = "service.job_finish";

/** Whether the finish `f` of a query is its job's first. */
const FIRST_SQL = `NOT EXISTS (SELECT 1 FROM service_job_finish e WHERE e.deleted_at IS NULL
    AND e.work_order_id = f.work_order_id AND e.step = 1 AND e.created_at < f.created_at)`;

/**
 * What a prim names a finished job and its labour line by: the first time it ended the job and the
 * line themselves, ended again the finish, so that what is taken back and paid again are two.
 */
const JOB_SQL = `CASE WHEN ${FIRST_SQL} THEN f.work_order_id ELSE f.id END`;
const JOB_LINE_SQL = `CASE WHEN ${FIRST_SQL} THEN l.line_id ELSE f.id || ':' || l.line_id END`;

/**
 * The day a finished job's prim belongs to: the day its work was done; for a job entered after its
 * day whose period was approved without it, the day it was entered (an approved period never
 * changes).
 */
const COMMISSION_DAY_SQL = `CASE WHEN EXISTS (
    SELECT 1 FROM service_past_job j WHERE j.work_order_id = f.work_order_id AND j.deleted_at IS NULL)
  AND EXISTS (SELECT 1 FROM commission_period p
    WHERE p.deleted_at IS NULL AND p.status IN ('approved', 'paid')
      AND f.day BETWEEN p.starts_on AND p.ends_on
      AND NOT EXISTS (SELECT 1 FROM commission_line c
        WHERE c.period_id = p.id AND c.job_id = f.work_order_id AND c.deleted_at IS NULL))
  THEN service_day(f.created_at) ELSE f.day END`;

/**
 * The finishes a period (`?1` to `?2`) can hold, by the day index: those of its days, and the jobs
 * entered after their day, whose prim's day may be another (`COMMISSION_DAY_SQL`).
 */
const NEAR_SQL = `f.id IN (
    SELECT n.id FROM service_job_finish n WHERE n.deleted_at IS NULL AND n.day BETWEEN ?1 AND ?2
    UNION SELECT n.id FROM service_past_job j JOIN service_job_finish n
      ON n.work_order_id = j.work_order_id AND n.deleted_at IS NULL WHERE j.deleted_at IS NULL)`;

/** A labour line of a finished job, as the period's facts read it. */
type LabourRow = {
  line: string;
  job: string;
  employee_id: string | null;
  net: number;
  quantity: number;
  service: string | null;
  day: string;
  type_id: string;
  return_job: number;
  work_order_id: string;
  is_earlier: number;
};

/** A finish the period takes back: the reopening, its day, and what it paid for. */
type TakenRow = { id: string; day: string; job: string; line: string };

/** A confirmed return job of the period and its earlier job. */
type ReturnRow = {
  id: string;
  repeat_of_id: string;
  opened_on: string;
  return_confirmed_at: string;
  earlier_ended_on: string;
};

/** A rule's scope keys: the work order's type and the service's card. */
const REPAIR_TYPE = "repairType";
const SERVICE = "service";

/** What a rule needs filled in, by its field: how it is asked for. */
const ASKED_TEXT = { rate: "primRate", amount: "primAmount" } as const;
/** The methods a new rule has; the others pay the jobs of the earlier versions alone. */
const METHODS: readonly string[] = COMMISSION_METHOD_OPTIONS.map(
  ({ value }) => value
);

/**
 * A line that can pay someone: one with a staff member; on an earlier version's job also one
 * without, for the staff of its stages, but no surcharge nor outside repair.
 */
const PAYS_SQL = `(l.employee_id IS NOT NULL OR ${earlierJobSql("f.work_order_id")}
    AND EXISTS (SELECT 1 FROM service_stage_work g
      WHERE g.work_order_id = f.work_order_id AND g.deleted_at IS NULL)
    AND NOT EXISTS (SELECT 1 FROM workorder_line u WHERE u.id = l.line_id AND (${Object.values(
      UNPAID_NOTES
    )
      .map((note) => `u.note LIKE '${note}%'`)
      .join(" OR ")})))`;

/**
 * The commission module (`commission`, section 5.2): domain-commission's rules as a record
 * (`commission.rule`) and its rule periods computed from the work orders. A period's facts are the
 * services and the labour, as written on the job, of the work orders completed in it, all for its one staff member,
 * on its completion day, scoped by the work order's type; a return job's own labour is neither a base nor a job, and a return job confirmed
 * in the period takes back what its earlier job paid within the rule's window from that job's
 * delivery (its completion when it was never delivered). The approval locks the period
 * (`PERIOD_LOCKED`); the statement (`commission-statement`) is the package's template.
 */
const commissionOperations = (world: ServiceWorld): ModuleOps => {
  const { employees } = world.services;
  const db = world.engine.context.db;
  const commission = createCommissionService(world.engine.context.data, {
    staff: employees.staff,
  });
  const dayOf = (instant: string): string =>
    instantToZonedTime(Date.parse(instant), { timeZone: world.timeZone }).date;

  const ruleRow = (rule: Rule): RecordServiceRow => ({
    id: rule.id,
    version: rule.version,
    created_at: rule.createdAt,
    updated_at: rule.updatedAt,
    deleted_at: null,
    name: rule.name,
    method: rule.method,
    rate: rule.ratePpm === null ? null : rule.ratePpm / 100,
    amount: rule.amount,
    return_window_days: rule.returnWindowDays,
    repair_types: rule.scope[REPAIR_TYPE] ?? [],
    services: rule.scope[SERVICE] ?? [],
    employee: rule.staffId,
    active: rule.isActive,
  });
  const ruleOps = world.bridge(COMMISSION_RULE as never, {
    list: ({ search, filters, offset, limit }) => {
      const methods = Array.isArray(filters.method)
        ? (filters.method as string[])
        : [];
      const all = commission.rules
        .list()
        .filter(
          (rule) =>
            findsText([rule.name], search) &&
            (methods.length === 0 || methods.includes(rule.method))
        )
        .map(ruleRow);
      return { rows: all.slice(offset, offset + limit), total: all.length };
    },
    get: (ruleId) => {
      const rule = commission.rules.get(ruleId);
      return rule === null ? null : ruleRow(rule);
    },
    save: ({ values, version: stored }, previous) => {
      const value = fieldOf(values, previous);
      const rate = value("rate") as number | null;
      const window = value("return_window_days") as number | null;
      const list = (field: string): string[] =>
        (value(field) as string[] | null) ?? [];
      const method = value("method") as Rule["method"];
      const isToday = METHODS.includes(method);
      // A percentage needs its rate, a prim a job its amount: said on the field itself.
      const asked = method === "percent" ? "rate" : "amount";
      if (isToday && !((value(asked) as number | null) ?? 0))
        throw serviceError("INVALID", world.texts[ASKED_TEXT[asked]], {
          fields: [{ field: asked, message: world.texts[ASKED_TEXT[asked]] }],
          details: { reason: "required" },
        });
      const employee = textOf(value("employee"));
      return commission.rules.save({
        ...(previous === null
          ? {}
          : { id: previous.id, version: stored as number }),
        name: textOf(value("name")),
        method,
        ratePpm: rate === null ? null : rate * 100,
        // An earlier version's rule keeps its shares: they are not written any more.
        stageShares:
          isToday || previous === null
            ? []
            : (commission.rules.get(previous.id) as Rule).stageShares,
        amount: value("amount") as number | null,
        returnWindowDays: window,
        scope: Object.fromEntries(
          (
            [
              [REPAIR_TYPE, list("repair_types")],
              [SERVICE, list("services")],
              [RULE_JOBS, isToday ? Object.values(JOBS_OF) : [JOBS_OF.earlier]],
            ] as const
          ).filter(([, values]) => values.length > 0)
        ),
        staffId: employee === "" ? null : employee,
        isActive: value("active") !== false,
      }).id;
    },
    remove: ({ id: ruleId, version: stored }) => {
      commission.rules.remove(ruleId, stored);
    },
  });

  const stageWorkers = db.prepare(
    `SELECT stage, employee_id AS staffId FROM service_stage_work
      WHERE work_order_id = ? AND deleted_at IS NULL ORDER BY stage, created_at, id`
  );

  /**
   * The facts of a period's days: its jobs' labour, its confirmed return jobs and the jobs of an
   * earlier period opened again in it, whose prim goes back. A job ended and opened again within the
   * period is on neither side. A labour without a staff member pays no one.
   */
  const factsOf = (
    startsOn: string,
    endsOn: string
  ): { facts: WorkFact[]; returns: ReturnFact[]; refunds: RefundFact[] } => {
    const labour = db
      .prepare(
        finishLinesSql(
          `${JOB_LINE_SQL} AS line, ${JOB_SQL} AS job, l.employee_id AS employee_id,
           ${FINISH_LINE_NET_SQL} AS net, l.quantity AS quantity,
           (SELECT v.product_id FROM product_variant v WHERE v.id = l.item_id) AS service,
           ${COMMISSION_DAY_SQL} AS day, f.type_id AS type_id,
           f.return_job AS return_job, f.work_order_id AS work_order_id,
           ${earlierJobSql("f.work_order_id")} AS is_earlier`,
          `f.step = 1 AND l.kind IN ('labour', 'service') AND ${PAYS_SQL}
           AND ${NEAR_SQL} AND ${COMMISSION_DAY_SQL} BETWEEN ?1 AND ?2
           AND NOT EXISTS (SELECT 1 FROM service_job_finish b WHERE b.takes_back_id = f.id
             AND b.deleted_at IS NULL AND b.day BETWEEN ?1 AND ?2)`
        ) + " ORDER BY day, work_order_id, line"
      )
      .all(startsOn, endsOn) as LabourRow[];
    const rules = commission.rules.list({ active: true });
    const facts = labour.flatMap((line): WorkFact[] => {
      const isEarlier = line.is_earlier === 1;
      const fact: WorkFact = {
        staffId: line.employee_id ?? "",
        date: line.day,
        sourceType: LINE_TYPE,
        sourceId: line.line,
        jobType: WORK_ORDER_TYPE,
        jobId: line.job,
        amount: line.net,
        // On an earlier version's job a labour's quantity was its hours (`Qty4`).
        minutes: isEarlier ? Math.round((line.quantity * 60) / 10_000) : 0,
        returnJob: line.return_job === 1,
        attributes: {
          [REPAIR_TYPE]: line.type_id,
          ...(line.service === null ? {} : { [SERVICE]: line.service }),
          [RULE_JOBS]: isEarlier ? JOBS_OF.earlier : JOBS_OF.now,
        },
      };
      // A stage share rule pays the staff of the job's stages, one fact a stage and staff member.
      if (isEarlier && pickRule(rules, fact)?.method === "stage_share") {
        const workers = stageWorkers.all(line.work_order_id) as {
          stage: string;
          staffId: string;
        }[];
        if (workers.length > 0)
          return workers.map(({ stage, staffId }) => ({
            ...fact,
            staffId,
            stage,
          }));
      }
      return line.employee_id === null ? [] : [{ ...fact, stage: null }];
    });
    const taken = db
      .prepare(
        `SELECT b.id AS id, b.day AS day, ${JOB_SQL} AS job, ${JOB_LINE_SQL} AS line
           FROM service_job_finish b JOIN service_job_finish f ON f.id = b.takes_back_id
           JOIN service_job_finish_line l ON l.finish_id = f.id AND l.deleted_at IS NULL
           JOIN workorder_work_order w ON w.id = b.work_order_id
          WHERE b.deleted_at IS NULL AND b.step = -1 AND w.deleted_at IS NULL
            AND l.kind IN ('labour', 'service') AND ${PAYS_SQL} AND b.day BETWEEN ?1 AND ?2
            AND ${COMMISSION_DAY_SQL} NOT BETWEEN ?1 AND ?2
          ORDER BY b.day, b.id, l.line_id`
      )
      .all(startsOn, endsOn) as TakenRow[];
    const refundOf = (
      { id, day }: TakenRow,
      sourceType: string,
      sourceId: string
    ): RefundFact => ({
      sourceType,
      sourceId,
      refundType: FINISH_TYPE,
      refundId: id,
      date: day,
    });
    const refunds = [
      ...taken.map((row) => refundOf(row, LINE_TYPE, row.line)),
      // A per-job rule paid for the job itself.
      ...[...new Map(taken.map((row) => [row.id, row])).values()].map((row) =>
        refundOf(row, WORK_ORDER_TYPE, row.job)
      ),
    ];
    // What the earlier job was paid by: its last end.
    const lastJob = db.prepare(
      `SELECT ${JOB_SQL} AS job FROM service_job_finish f
          WHERE f.deleted_at IS NULL AND f.step = 1 AND f.work_order_id = ?
          ORDER BY f.created_at DESC LIMIT 1`
    );
    const returns = (
      db
        .prepare(
          `SELECT w.id AS id, w.repeat_of_id AS repeat_of_id, w.opened_on AS opened_on,
             w.return_confirmed_at AS return_confirmed_at,
             COALESCE(e.completed_on, e.opened_on) AS earlier_ended_on
           FROM workorder_work_order w JOIN workorder_work_order e ON e.id = w.repeat_of_id
           WHERE w.deleted_at IS NULL AND w.return_job = 1
           ORDER BY w.return_confirmed_at, w.id`
        )
        .all() as ReturnRow[]
    )
      .filter((row) => {
        const confirmed = dayOf(row.return_confirmed_at);
        return confirmed >= startsOn && confirmed <= endsOn;
      })
      .map((row): ReturnFact => {
        const delivered = db
          .prepare(
            `SELECT occurred_at FROM workflow_transition
              WHERE subject_id = ? AND transition_key = 'deliver' AND deleted_at IS NULL
              ORDER BY seq DESC LIMIT 1`
          )
          .get(row.repeat_of_id) as { occurred_at: string } | undefined;
        return {
          jobType: WORK_ORDER_TYPE,
          // An earlier version linked a job that had not ended too.
          jobId:
            (lastJob.get(row.repeat_of_id) as { job: string } | undefined)
              ?.job ?? row.repeat_of_id,
          returnType: WORK_ORDER_TYPE,
          returnId: row.id,
          previousDeliveredOn:
            delivered === undefined
              ? row.earlier_ended_on
              : dayOf(delivered.occurred_at),
          returnOpenedOn: row.opened_on,
          date: dayOf(row.return_confirmed_at),
        };
      });
    return { facts, returns, refunds };
  };

  /**
   * The statement lines' sources in words: a line's work order by its code and object
   * ("IE000041 · 34 ABC 123") and, for a labour line, its description. A month has thousands of
   * lines: what they name is read in one question, each by its key.
   */
  const jobsNamed = db.prepare(
    `SELECT asked.value AS id, w.id AS workOrder, w.code AS code,
        ${objectLeadSql("o")} AS object
       FROM json_each(?) asked
       LEFT JOIN service_job_finish f ON f.id = asked.value
       CROSS JOIN workorder_work_order w ON w.id = COALESCE(f.work_order_id, asked.value)
       LEFT JOIN asset_object o ON o.id = w.object_id`
  );
  const linesNamed = db.prepare(
    `SELECT l.id AS id, l.work_order_id AS workOrder, l.description AS description
       FROM json_each(?) asked CROSS JOIN workorder_line l ON l.id = asked.value`
  );
  type Sourced = Pick<Line, "jobId" | "sourceType" | "sourceId">;
  const namedBy = <T extends { id: string }>(
    query: typeof jobsNamed,
    ids: readonly (string | null)[]
  ): ReadonlyMap<string, T> =>
    new Map(
      (
        query.all(
          JSON.stringify([...new Set(ids.filter((each) => each !== null))])
        ) as T[]
      ).map((row) => [row.id, row])
    );
  const sourcesOf = (asked: readonly Sourced[]) => {
    const labourOf = (line: Sourced): string | null =>
      line.sourceType === LINE_TYPE && line.sourceId !== null
        ? (line.sourceId.split(":").at(-1) as string)
        : null;
    const labours = namedBy<{
      id: string;
      workOrder: string;
      description: string;
    }>(linesNamed, asked.map(labourOf));
    const jobOf = (line: Sourced): string | null =>
      line.jobId ?? labours.get(labourOf(line) ?? "")?.workOrder ?? null;
    const jobs = namedBy<{
      id: string;
      workOrder: string;
      code: string;
      object: string | null;
    }>(jobsNamed, asked.map(jobOf));
    return (
      line: Sourced
    ): {
      reference: string | null;
      workOrderId: string | null;
      note: string;
    } => {
      const job = jobs.get(jobOf(line) ?? "");
      return {
        reference:
          job === undefined
            ? null
            : [job.code, job.object]
                .filter((part): part is string => part !== null)
                .join(" · "),
        workOrderId: job?.workOrder ?? null,
        note: labours.get(labourOf(line) ?? "")?.description ?? "",
      };
    };
  };

  const requiredPeriod = (periodId: string) =>
    commission.periods.get(periodId) ?? notFound(world, "id", "periodNotFound");

  /**
   * Each person's prim of a period with the work orders it comes from: per work order its code
   * and object, the base and what it pays (a deduction or a carry is its own line).
   */
  const basisOf = (entries: Statement["entries"]) => {
    const sources = sourcesOf(entries.flatMap((entry) => entry.lines));
    return entries.map((entry) => {
      const byOrder = new Map<
        string,
        {
          reference: string;
          workOrderId: string | null;
          baseAmount: number;
          amount: number;
        }
      >();
      for (const line of entry.lines) {
        const key = line.jobId ?? line.id;
        const named = sources(line);
        const known = byOrder.get(key);
        byOrder.set(key, {
          reference: named.reference ?? line.note,
          workOrderId: named.workOrderId,
          baseAmount:
            (known?.baseAmount ?? 0) +
            (line.kind === "base" ? line.baseAmount : 0),
          amount: (known?.amount ?? 0) + line.amount,
        });
      }
      return {
        staffId: entry.staffId,
        name: entry.name,
        jobs: entry.jobs,
        baseAmount: entry.baseAmount,
        commissionAmount: entry.commissionAmount,
        deductionAmount: entry.deductionAmount + entry.clawbackAmount,
        payableAmount: entry.payableAmount,
        workOrders: [...byOrder.values()],
      };
    });
  };

  /** The period of a month's whole days, or null. */
  const monthPeriod = ({ startsOn, endsOn }: ReturnType<typeof monthDays>) =>
    commission.periods.list({ planId: null, startsOn, endsOn })[0] ?? null;

  /** Opens the month's period unless it has one and computes it from its work orders. */
  const computeMonth = (month: string) => {
    const days = monthDays(month);
    const period =
      monthPeriod(days) ??
      commission.periods.create({
        ...days,
        label: periodLabel(days.startsOn, days.endsOn),
      });
    return commission.periods.compute(
      period.id,
      period.version,
      factsOf(period.startsOn, period.endsOn)
    ).period;
  };

  /**
   * Approving locks the period (domain-commission, PERIOD_LOCKED: it is never computed or reverted
   * again) and, with Personel, posts each person's payable to their account in the same
   * transaction; there is no separate "paid" step.
   */
  const approve = (periodId: string, stored: number) => {
    const approved = commission.periods.approve(periodId, stored);
    // The engine's periods have no approval steps: one approval locks them.
    const post = world.registry.staffLedger.postCommission;
    if (post !== null)
      post({
        periodId: approved.id,
        label: approved.label,
        endsOn: approved.endsOn,
        lines: commission.statement.get(approved.id).entries.map((entry) => ({
          staffId: entry.staffId,
          amount: entry.payableAmount,
        })),
      });
    return approved;
  };

  if (world.isModuleOn("commission")) {
    // Personel's Prim tab: the person's last twelve periods that pay them anything.
    world.registry.commission.ofStaff = (staffId) =>
      commission.periods
        .list()
        .slice(0, 12)
        .flatMap((period) =>
          basisOf(commission.statement.get(period.id, staffId).entries).map(
            (entry) => ({
              periodId: period.id,
              label: period.label,
              startsOn: period.startsOn,
              endsOn: period.endsOn,
              status: period.status,
              payableAmount: entry.payableAmount,
              workOrders: entry.workOrders,
            })
          )
        );
    world.registry.outputs.set("commission-statement", {
      code: "commission-statement",
      module: "commission",
      // The package's template, installed under its own key.
      layouts: { A4: statementTemplate(STATEMENT_TEXTS) },
      data: (periodId, company, params) => {
        const statement = commission.statement.get(
          requiredPeriod(periodId).id,
          ...(typeof params.employee === "string" ? [params.employee] : [])
        );
        const data = statementDocumentData({
          statement,
          company,
          printedOn: world.today(),
        });
        // The package names a line's source by its id: the statement names its work order.
        const sources = sourcesOf(
          statement.entries.flatMap((entry) => entry.lines)
        );
        return {
          ...data,
          entries: data.entries.map((entry, index) => ({
            ...entry,
            lines: entry.lines.flatMap((line, at) => {
              // A labour that costs nothing and pays nothing has no line of its own.
              if (line.baseAmount === 0 && line.amount === 0) return [];
              const source = (
                statement.entries[index] as (typeof statement.entries)[number]
              ).lines[
                at
              ] as (typeof statement.entries)[number]["lines"][number];
              const named = sources(source);
              return {
                ...line,
                reference: named.reference ?? line.reference,
                note: line.note === "" ? named.note : line.note,
              };
            }),
          })),
        };
      },
      // An approved period's statement, of everyone or of one.
      frozen: (periodId, params) =>
        ["approved", "paid"].includes(requiredPeriod(periodId).status) &&
        (typeof params.employee === "string" ? params.employee : true),
    });
  }

  const handwritten = operationTable(world, "commission", {
    "commission.period.list": operation({
      input: z.object({}).optional(),
      run: () =>
        [...commission.periods.list()].sort((a, b) =>
          b.startsOn.localeCompare(a.startsOn)
        ),
    }),
    "commission.period.compute": operation({
      input: z.union([
        z.object({ id, version }),
        z.object({ startsOn: day, endsOn: day, label: z.string().optional() }),
      ]),
      undo: "Prim dönemi hesaplandı",
      run: (input) => {
        const period =
          "id" in input
            ? { ...requiredPeriod(input.id), version: input.version }
            : commission.periods.create({
                startsOn: input.startsOn,
                endsOn: input.endsOn,
                label:
                  input.label?.trim() ||
                  periodLabel(input.startsOn, input.endsOn),
              });
        return commission.periods.compute(
          period.id,
          period.version,
          factsOf(period.startsOn, period.endsOn)
        );
      },
    }),
    // A period as it was computed, or a month as the screen shows it: opened, computed and approved
    // in one write, refused when it no longer pays each person what they saw.
    "commission.period.approve": operation({
      input: z.union([
        z.object({ id, version }),
        z.object({
          month,
          expected: z.array(
            z.object({ staffId: id, amount: z.number().int() })
          ),
        }),
      ]),
      write: true,
      run: (input) => {
        if ("id" in input) return approve(input.id, input.version);
        const period = computeMonth(input.month);
        const shown = new Map(
          input.expected.map((each) => [each.staffId, each.amount])
        );
        const { entries } = commission.statement.get(period.id);
        if (
          entries.length !== shown.size ||
          entries.some(
            (entry) => shown.get(entry.staffId) !== entry.payableAmount
          )
        )
          throw serviceError("CONFLICT", world.texts.commissionChanged, {
            details: { reason: "commissionChanged" },
          });
        return approve(period.id, period.version);
      },
    }),
    // "Onayı geri al": the month is counted from its jobs again, and leaves the people's accounts.
    "commission.period.reopen": operation({
      input: z.object({ id, version }),
      write: true,
      run: (input) => {
        const { entries } = commission.statement.get(input.id);
        const reopened = commission.periods.reopen(input.id, input.version);
        world.registry.staffLedger.withdrawCommission?.(
          input.id,
          entries.map(({ staffId }) => staffId)
        );
        return reopened;
      },
    }),
    // A month ("Ayın primini hesapla"): its period, if it has one, with each person's prim and the
    // work orders it comes from; computed as it stands now, without writing, until it is approved.
    "commission.month": operation({
      input: z.object({ month }),
      run: (input) => {
        const days = monthDays(input.month);
        const period = monthPeriod(days);
        // Shown as its approval would write it, with nothing written.
        const shown =
          period !== null && ["approved", "paid"].includes(period.status)
            ? {
                totalAmount: period.totalAmount,
                entries: commission.statement.get(period.id).entries,
              }
            : commission.periods.preview(
                period === null ? days : { id: period.id },
                factsOf(days.startsOn, days.endsOn)
              );
        return {
          month: input.month,
          ...days,
          label: periodLabel(days.startsOn, days.endsOn),
          period,
          totalAmount: shown.totalAmount,
          entries: basisOf(shown.entries),
        };
      },
    }),
    "commission.statement": operation({
      input: z.object({ id, employee: id.optional() }),
      run: ({ id: periodId, employee }) =>
        commission.statement.get(
          requiredPeriod(periodId).id,
          ...(employee === undefined ? [] : [employee])
        ),
    }),
  });

  return { ...ruleOps, ...handwritten };
};

export { commissionOperations };
