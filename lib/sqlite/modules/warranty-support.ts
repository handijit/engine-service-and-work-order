import { addDays, daysBetween, instantToZonedTime } from "@handijitcom/date";
import { WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";
import type { WorkOrderCoverage } from "@handijitcom/domain-work-order";
import { z } from "zod";

import {
  qualityClassesOf,
  serviceError,
} from "@handijitcom/engine-service-and-work-order";
import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import { notFound } from "../world";
import type { ServiceWorld } from "../world";

/** A line of a done repair that carries a support period. */
type SupportLine = {
  readonly description: string;
  /** Its quality class (the line's own, else its part's); null for none. */
  readonly qualityClass: string | null;
  /** The class's name ("Orijinal"); null for none. */
  readonly className: string | null;
  /** Its support period in days: the part's own, else its class's. */
  readonly days: number;
  /** Its last day of support. */
  readonly until: string;
};

/**
 * An object's support period (`warranty.supportPeriod.check`, engine document section 5.2): the
 * done repair whose support lasts longest, from the day it was handed over (else the day it was
 * done), its lines with their days and whether it still holds today.
 */
type SupportPeriod = {
  /** The repair, its work type among it (a free return takes it). */
  readonly workOrder: {
    readonly id: string;
    readonly code: string;
    readonly type: string;
    readonly typeName: string;
  };
  readonly startedOn: string;
  /** The last day any of its lines is supported. */
  readonly until: string;
  /** Days from today to `until`: 0 on its last day, negative once it is over. */
  readonly daysLeft: number;
  readonly isActive: boolean;
  readonly lines: readonly SupportLine[];
};

type CandidateRow = {
  readonly order_id: string;
  readonly code: string;
  readonly type_id: string;
  readonly type_name: string;
  readonly object_id: string;
  /** The day the work was done (the day it was opened for an older order that has none). */
  readonly description: string;
  readonly part_class: string | null;
  readonly card_class: string | null;
  readonly card_days: number | null;
};

const OBJECT_ENTITY = "asset.object";

/**
 * The support period of repairs (`warranty`, engine document section 5.2 "destek süresi
 * denetimi"; a phone repair's parts are supported by their quality class, `ux/service-and-work-
 * order.md` section 1.3): a line of a delivered or closed
 * work order is supported for its part's own days, else its quality class's
 * (`catalog.qualityClasses`), from the day the work order was handed over. `warranty.supportPeriod.check` answers one object's longest-running period;
 * `warranty.supportPeriod.list` answers each object's last day for a list.
 */
const warrantySupportOperations = (world: ServiceWorld): ModuleOps => {
  const db = world.engine.context.db;

  /** The supported lines of the objects' done repairs. */
  const candidates = (objects: readonly string[]): readonly CandidateRow[] =>
    db
      .prepare(
        `SELECT w.id AS order_id, w.code, w.type_id, t.name AS type_name, w.object_id,
                l.description, l.part_class,
                p.quality_class AS card_class, p.support_days AS card_days
           FROM workorder_line l
           JOIN workorder_work_order w ON w.id = l.work_order_id AND w.deleted_at IS NULL
           JOIN workorder_type t ON t.id = w.type_id
           LEFT JOIN product_variant v ON v.id = l.item_id
           LEFT JOIN product_product p ON p.id = v.product_id
          WHERE l.deleted_at IS NULL
            AND w.status IN ('delivered', 'closed')
            AND w.object_type = ? AND w.object_id IN (SELECT value FROM json_each(?))
            AND (l.part_class IS NOT NULL OR p.quality_class IS NOT NULL
                 OR p.support_days IS NOT NULL)
          ORDER BY w.object_id, w.code, l.sort_order, l.id`
      )
      .all(OBJECT_ENTITY, JSON.stringify(objects)) as CandidateRow[];

  /** The day each order was handed over, in the company's time zone. */
  const deliveredOn = (orders: readonly string[]): Map<string, string> =>
    new Map(
      (
        db
          .prepare(
            `SELECT subject_id AS id, MAX(occurred_at) AS at FROM workflow_transition
              WHERE deleted_at IS NULL AND subject_type = ? AND transition_key = 'deliver'
                AND subject_id IN (SELECT value FROM json_each(?))
              GROUP BY subject_id`
          )
          .all(WORK_ORDER_TYPE, JSON.stringify(orders)) as {
          id: string;
          at: string;
        }[]
      ).map((row) => [
        row.id,
        instantToZonedTime(Date.parse(row.at), { timeZone: world.timeZone })
          .date,
      ])
    );

  /** Each object's support periods, one per done repair that has supported lines. */
  const periodsOf = (
    objects: readonly string[]
  ): Map<string, SupportPeriod[]> => {
    const rows = candidates(objects);
    const classes = qualityClassesOf(world.setting("catalog.qualityClasses"));
    const delivered = deliveredOn([
      ...new Set(rows.map((row) => row.order_id)),
    ]);
    const today = world.today();
    const byOrder = new Map<
      string,
      {
        object: string;
        code: string;
        type: string;
        typeName: string;
        start: string;
        lines: SupportLine[];
      }
    >();
    for (const row of rows) {
      const qualityClass = row.part_class ?? row.card_class;
      const known = classes.find((each) => each.code === qualityClass);
      const days = row.card_days ?? known?.supportDays ?? null;
      if (days === null) continue;
      const start = delivered.get(row.order_id) as string;
      const order = byOrder.get(row.order_id) ?? {
        object: row.object_id,
        code: row.code,
        type: row.type_id,
        typeName: row.type_name,
        start,
        lines: [],
      };
      order.lines.push({
        description: row.description,
        qualityClass,
        className: known?.label ?? null,
        days,
        until: addDays(start, days),
      });
      byOrder.set(row.order_id, order);
    }
    const byObject = new Map<string, SupportPeriod[]>();
    for (const [orderId, order] of byOrder) {
      const until = order.lines
        .map((line) => line.until)
        .reduce((last, day) => (day > last ? day : last));
      const daysLeft = daysBetween(today, until);
      byObject.set(order.object, [
        ...(byObject.get(order.object) ?? []),
        {
          workOrder: {
            id: orderId,
            code: order.code,
            type: order.type,
            typeName: order.typeName,
          },
          startedOn: order.start,
          until,
          daysLeft,
          isActive: daysLeft >= 0,
          lines: order.lines,
        },
      ]);
    }
    return byObject;
  };

  /** The period that lasts longest (the later repair on a tie). */
  const longest = (
    periods: readonly SupportPeriod[] | undefined
  ): SupportPeriod | null =>
    (periods ?? []).reduce<SupportPeriod | null>(
      (best, period) =>
        best === null || period.until >= best.until ? period : best,
      null
    );

  return operationTable(world, "warranty", {
    // "Garantili dönüş yap" on a job already open: the free return of the repair whose support
    // still holds, as if it was said at the counter (`intake.ts` `freeReturnOf`).
    "warranty.returnJob.set": operation({
      input: z.object({ workOrder: z.string().min(1) }),
      undo: "Garantili dönüş yapıldı",
      run: ({ workOrder }) => {
        const { workOrders } = world.services;
        const order = () => {
          const found = workOrders.getWorkOrder({ id: workOrder });
          return found ?? notFound(world, "workOrder", "workOrderNotFound");
        };
        const { objectId } = order();
        const support =
          objectId === null
            ? null
            : longest(periodsOf([objectId]).get(objectId));
        if (support?.isActive !== true) {
          const message = world.texts.noSupport
            .replace(
              "{object}",
              world.term("object").toLocaleLowerCase("tr-TR")
            )
            .replace(
              "{workOrder}",
              world.term("workOrder").toLocaleLowerCase("tr-TR")
            );
          throw serviceError("INVALID", message, {
            details: { reason: "noSupport" },
          });
        }
        for (const line of workOrders.listLines({ workOrderId: workOrder }))
          if ((line.unitPrice as number) > 0)
            workOrders.updateLine({
              id: line.id,
              version: line.version,
              unitPrice: 0,
            } as never);
        workOrders.updateWorkOrder({
          id: workOrder,
          version: order().version,
          parentId: support.workOrder.id,
        });
        // Every order the engine opens has its coverage.
        const coverage = workOrders.getCoverage({
          workOrderId: workOrder,
        }) as WorkOrderCoverage;
        workOrders.saveCoverage({
          workOrderId: workOrder,
          type: "free_revisit",
          version: coverage.version,
        });
        workOrders.linkRepeat({
          id: workOrder,
          version: order().version,
          repeatOfId: support.workOrder.id,
        });
        workOrders.confirmReturnJob({
          id: workOrder,
          version: order().version,
          returnJob: true,
        });
        world.registry.settle.order?.(workOrder);
        return {};
      },
    }),
    "warranty.supportPeriod.check": operation({
      input: z.object({ object: z.string().min(1) }),
      run: ({ object }) => longest(periodsOf([object]).get(object)),
    }),
    "warranty.supportPeriod.list": operation({
      input: z.object({ objects: z.array(z.string().min(1)).max(5000) }),
      run: ({ objects }) => {
        const periods = periodsOf(objects);
        return Object.fromEntries(
          objects.flatMap((object) => {
            const period = longest(periods.get(object));
            return period === null
              ? []
              : [
                  [
                    object,
                    {
                      until: period.until,
                      daysLeft: period.daysLeft,
                      isActive: period.isActive,
                    },
                  ],
                ];
          })
        );
      },
    }),
  });
};

export type { SupportLine, SupportPeriod };
export { warrantySupportOperations };
