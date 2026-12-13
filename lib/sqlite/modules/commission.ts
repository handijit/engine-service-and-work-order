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

/** A work order line's source type, as a fact names it. */
const LINE_TYPE = "workorder.line";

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
  product_id: string | null;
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

/** A rule's scope keys: the work order's type and the line's catalog card. */
const REPAIR_TYPE = "repairType";
const SERVICE = "service";

/**
 * The commission module (`commission`, section 5.2): domain-commission's rules as a record
 * (`commission.rule`) and its rule periods computed from the work orders. A period's facts are the
 * labour lines (VAT left out, after the line's discount) of the work orders completed in it, each
 * for the staff member on the line, on its completion day, scoped by the work order's type and the
 * line's card; a return job's own labour is neither a base nor a job, and a return job confirmed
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
      const needle = search.toLocaleLowerCase("tr");
      const methods = Array.isArray(filters.method)
        ? (filters.method as string[])
        : [];
      const all = commission.rules
        .list()
        .filter(
          (rule) =>
            (needle === "" ||
              rule.name.toLocaleLowerCase("tr").includes(needle)) &&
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
      const list = (field: string): string[] =>
        (value(field) as string[] | null) ?? [];
      const rate = value("rate") as number | null;
      const window = value("return_window_days") as number | null;
      const scope = Object.fromEntries(
        (
          [
            [REPAIR_TYPE, list("repair_types")],
            [SERVICE, list("services")],
          ] as const
        ).filter(([, values]) => values.length > 0)
      );
      const employee = textOf(value("employee"));
      return commission.rules.save({
        ...(previous === null
          ? {}
          : { id: previous.id, version: stored as number }),
        name: textOf(value("name")),
        method: value("method") as Rule["method"],
        ratePpm: rate === null ? null : rate * 100,
        amount: value("amount") as number | null,
        returnWindowDays: window,
        scope,
        staffId: employee === "" ? null : employee,
        isActive: value("active") !== false,
      }).id;
    },
    remove: ({ id: ruleId, version: stored }) => {
      commission.rules.remove(ruleId, stored);
    },
  });

  /** The facts of a period's days: its labour lines and its confirmed return jobs. */
  const factsOf = (
    startsOn: string,
    endsOn: string
  ): { facts: WorkFact[]; returns: ReturnFact[] } => {
    const labour = db
      .prepare(
        `SELECT l.id AS id, l.work_order_id AS work_order_id, l.employee_id AS employee_id,
           l.quantity AS quantity, l.unit_price AS unit_price, l.discount_rate AS discount_rate,
           w.currency AS currency, w.completed_on AS completed_on, w.type_id AS type_id,
           v.product_id AS product_id, w.return_job AS return_job
         FROM workorder_line l
         JOIN workorder_work_order w ON w.id = l.work_order_id
         LEFT JOIN product_variant v ON v.id = l.item_id AND l.item_type = 'product.variant'
         WHERE l.deleted_at IS NULL AND w.deleted_at IS NULL AND l.kind = 'labour'
           AND l.employee_id IS NOT NULL
           AND l.approval_status IN ('not_required', 'approved')
           AND w.status IN ('completed', 'delivered', 'closed')
           AND w.completed_on BETWEEN ? AND ?
         ORDER BY w.completed_on, l.work_order_id, l.sort_order, l.id`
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
      // A labour line's quantity is its hours (`Qty4`), an hourly rule's measure.
      minutes: Math.round((line.quantity * 60) / 10_000),
      returnJob: line.return_job === 1,
      attributes: {
        [REPAIR_TYPE]: line.type_id,
        ...(line.product_id === null ? {} : { [SERVICE]: line.product_id }),
      },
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

  const requiredPeriod = (periodId: string) =>
    commission.periods.get(periodId) ?? notFound(world, "id", "periodNotFound");

  if (world.isModuleOn("commission")) {
    world.registry.outputs.set("commission-statement", {
      code: "commission-statement",
      module: "commission",
      // The package's template, installed under its own key.
      layouts: { A4: statementTemplate() },
      data: (periodId, company, params) =>
        statementDocumentData({
          statement: commission.statement.get(
            requiredPeriod(periodId).id,
            ...(typeof params.employee === "string" ? [params.employee] : [])
          ),
          company,
          printedOn: world.today(),
        }),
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
                ...(input.label === undefined ? {} : { label: input.label }),
              });
        return commission.periods.compute(
          period.id,
          period.version,
          factsOf(period.startsOn, period.endsOn)
        );
      },
    }),
    "commission.period.approve": operation({
      input: z.object({ id, version }),
      write: true,
      run: ({ id: periodId, version: stored }) =>
        commission.periods.approve(periodId, stored),
    }),
    "commission.period.markPaid": operation({
      input: z.object({
        id,
        version,
        paidOn: day.optional(),
        reference: z.string().optional(),
      }),
      write: true,
      run: ({ id: periodId, version: stored, paidOn, reference }) =>
        commission.periods.markPaid(periodId, stored, {
          paidOn: paidOn ?? world.today(),
          ...(reference === undefined ? {} : { reference }),
        }),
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
