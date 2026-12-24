import { findsText } from "@handijitcom/engine-service-and-work-order";
import { instantToZonedTime } from "@handijitcom/date";
import {
  statementDocumentData,
  statementTemplate,
} from "@handijitcom/domain-commission";
import type {
  ReturnFact,
  Rule,
  WorkFact,
} from "@handijitcom/domain-commission";
import { createCommissionService } from "@handijitcom/domain-commission/sqlite";
import { lineNet, WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";
import type { RecordServiceRow } from "@handijitcom/engine-kit";
import { COMMISSION_RULE } from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import { fieldOf, textOf } from "../values";
import { notFound } from "../world";
import type { ServiceWorld } from "../world";

const id = z.string().min(1);
const version = z.number().int().min(1);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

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

/**
 * The day a labour line's prim belongs to: the day its work was done; for a job entered after its
 * day whose period was approved without it, the day it was entered (an approved period never
 * changes).
 */
const COMMISSION_DAY_SQL = `CASE WHEN EXISTS (
    SELECT 1 FROM service_past_job j WHERE j.work_order_id = w.id AND j.deleted_at IS NULL)
  AND EXISTS (SELECT 1 FROM commission_period p
    WHERE p.deleted_at IS NULL AND p.status IN ('approved', 'paid')
      AND w.completed_on BETWEEN p.starts_on AND p.ends_on
      AND NOT EXISTS (SELECT 1 FROM commission_line c
        WHERE c.period_id = p.id AND c.source_id = l.id AND c.deleted_at IS NULL))
  THEN service_day(l.created_at) ELSE w.completed_on END`;

/** A labour line of a completed work order, as the period's facts read it. */
type LabourRow = {
  id: string;
  work_order_id: string;
  employee_id: string;
  quantity: number;
  unit_price: number;
  discount_rate: number;
  currency: string;
  completed_on: string;
  type_id: string;
  return_job: number;
};

/** A confirmed return job of the period and its earlier job. */
type ReturnRow = {
  id: string;
  repeat_of_id: string;
  opened_on: string;
  return_confirmed_at: string;
  earlier_completed_on: string | null;
};

/** A rule's scope key: the work order's type. */
const REPAIR_TYPE = "repairType";

/**
 * The commission module (`commission`, section 5.2): domain-commission's rules as a record
 * (`commission.rule`) and its rule periods computed from the work orders. A period's facts are the
 * labour amounts, as written on the job, of the work orders completed in it, each for its one staff member,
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
      const types = (value("repair_types") as string[] | null) ?? [];
      const employee = textOf(value("employee"));
      return commission.rules.save({
        ...(previous === null
          ? {}
          : { id: previous.id, version: stored as number }),
        name: textOf(value("name")),
        method: value("method") as Rule["method"],
        ratePpm: rate === null ? null : rate * 100,
        stageShares: [],
        amount: value("amount") as number | null,
        returnWindowDays: window,
        scope: types.length === 0 ? {} : { [REPAIR_TYPE]: types },
        staffId: employee === "" ? null : employee,
        isActive: value("active") !== false,
      }).id;
    },
    remove: ({ id: ruleId, version: stored }) => {
      commission.rules.remove(ruleId, stored);
    },
  });

  /**
   * The facts of a period's days: its jobs' labour and its confirmed return jobs. A labour
   * without a staff member pays no one.
   */
  const factsOf = (
    startsOn: string,
    endsOn: string
  ): { facts: WorkFact[]; returns: ReturnFact[] } => {
    const labour = db
      .prepare(
        `SELECT l.id AS id, l.work_order_id AS work_order_id, l.employee_id AS employee_id,
           l.quantity AS quantity, l.unit_price AS unit_price, l.discount_rate AS discount_rate,
           w.currency AS currency, ${COMMISSION_DAY_SQL} AS completed_on, w.type_id AS type_id,
           w.return_job AS return_job
         FROM workorder_line l
         JOIN workorder_work_order w ON w.id = l.work_order_id
         WHERE l.deleted_at IS NULL AND w.deleted_at IS NULL AND l.kind = 'labour'
           AND l.employee_id IS NOT NULL
           AND w.status IN ('completed', 'delivered', 'closed')
           AND ${COMMISSION_DAY_SQL} BETWEEN ? AND ?
         ORDER BY ${COMMISSION_DAY_SQL}, l.work_order_id, l.sort_order, l.id`
      )
      .all(startsOn, endsOn) as LabourRow[];
    const facts = labour.map((line): WorkFact => ({
      staffId: line.employee_id,
      date: line.completed_on,
      sourceType: LINE_TYPE,
      sourceId: line.id,
      jobType: WORK_ORDER_TYPE,
      jobId: line.work_order_id,
      amount: lineNet(
        {
          quantity: line.quantity,
          unitPrice: line.unit_price,
          discountRate: line.discount_rate,
        },
        line.currency
      ),
      minutes: 0,
      returnJob: line.return_job === 1,
      attributes: { [REPAIR_TYPE]: line.type_id },
      stage: null,
    }));
    const returns = (
      db
        .prepare(
          `SELECT w.id AS id, w.repeat_of_id AS repeat_of_id, w.opened_on AS opened_on,
             w.return_confirmed_at AS return_confirmed_at, e.completed_on AS earlier_completed_on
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
          jobId: row.repeat_of_id,
          returnType: WORK_ORDER_TYPE,
          returnId: row.id,
          previousDeliveredOn:
            delivered === undefined
              ? (row.earlier_completed_on as string)
              : dayOf(delivered.occurred_at),
          returnOpenedOn: row.opened_on,
          date: dayOf(row.return_confirmed_at),
        };
      });
    return { facts, returns };
  };

  /**
   * A statement line's source in words: its work order's code and object ("IE000041 · 34 ABC
   * 123") and, for a labour line, its description.
   */
  const sourcesOf = () => {
    const orders = db.prepare(
      `SELECT w.code AS code, service_object_code(o.id, o.code) AS object FROM workorder_work_order w
       LEFT JOIN asset_object o ON o.id = w.object_id WHERE w.id = ?`
    );
    const lines = db.prepare(
      "SELECT work_order_id AS workOrder, description FROM workorder_line WHERE id = ?"
    );
    return (line: {
      jobId: string | null;
      sourceType: string | null;
      sourceId: string | null;
    }): {
      reference: string | null;
      workOrderId: string | null;
      note: string;
    } => {
      const labour =
        line.sourceType === LINE_TYPE && line.sourceId !== null
          ? (lines.get(line.sourceId) as
              { workOrder: string; description: string } | undefined)
          : undefined;
      const orderId = line.jobId ?? labour?.workOrder ?? null;
      const order =
        orderId === null
          ? undefined
          : (orders.get(orderId) as
              { code: string; object: string | null } | undefined);
      return {
        reference:
          order === undefined
            ? null
            : [order.code, order.object]
                .filter((part): part is string => part !== null)
                .join(" · "),
        workOrderId: order === undefined ? null : orderId,
        note: labour?.description ?? "",
      };
    };
  };

  const requiredPeriod = (periodId: string) =>
    commission.periods.get(periodId) ?? notFound(world, "id", "periodNotFound");

  /**
   * Each person's prim of a period with the work orders it comes from: per work order its code
   * and object, the base and what it pays (a deduction or a carry is its own line).
   */
  const basisOf = (periodId: string, staffId?: string) => {
    const statement = commission.statement.get(
      periodId,
      ...(staffId === undefined ? [] : [staffId])
    );
    const sources = sourcesOf();
    return statement.entries.map((entry) => {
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
        const named = sources(line);
        const key = line.jobId ?? line.id;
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

  if (world.isModuleOn("commission")) {
    // Personel's Prim tab: the person's last twelve periods that pay them anything.
    world.registry.commission.ofStaff = (staffId) =>
      commission.periods
        .list()
        .slice(0, 12)
        .flatMap((period) =>
          basisOf(period.id, staffId).map((entry) => ({
            periodId: period.id,
            label: period.label,
            startsOn: period.startsOn,
            endsOn: period.endsOn,
            status: period.status,
            payableAmount: entry.payableAmount,
            workOrders: entry.workOrders,
          }))
        );
    world.registry.outputs.set("commission-statement", {
      code: "commission-statement",
      module: "commission",
      // The package's template, installed under its own key.
      layouts: { A4: statementTemplate() },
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
        const sources = sourcesOf();
        return {
          ...data,
          entries: data.entries.map((entry, index) => ({
            ...entry,
            lines: entry.lines.map((line, at) => {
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
    // Approving locks the period (domain-commission, PERIOD_LOCKED: it is never computed or
    // reverted again) and, with Personel, posts each person's payable to their account in the
    // same transaction; there is no separate "paid" step.
    "commission.period.approve": operation({
      input: z.object({ id, version }),
      write: true,
      run: ({ id: periodId, version: stored }) => {
        const approved = commission.periods.approve(periodId, stored);
        // The engine's periods have no approval steps: one approval locks them.
        const post = world.registry.staffLedger.postCommission;
        if (post !== null)
          post({
            periodId: approved.id,
            label: approved.label,
            endsOn: approved.endsOn,
            lines: commission.statement
              .get(approved.id)
              .entries.map((entry) => ({
                staffId: entry.staffId,
                amount: entry.payableAmount,
              })),
          });
        return approved;
      },
    }),
    // A month's period ("Ayın primini hesapla"): the period of the month's whole days, if any,
    // with each person's prim and the work orders it comes from.
    "commission.month": operation({
      input: z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) }),
      run: ({ month }) => {
        const { startsOn, endsOn } = monthDays(month);
        const period =
          commission.periods
            .list()
            .find(
              (each) => each.startsOn === startsOn && each.endsOn === endsOn
            ) ?? null;
        return {
          month,
          startsOn,
          endsOn,
          label: periodLabel(startsOn, endsOn),
          period,
          entries: period === null ? [] : basisOf(period.id),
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
