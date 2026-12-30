import { findsText } from "@handijitcom/engine-service-and-work-order";
import { maintenanceCardDocument } from "@handijitcom/barcode";
import { addDays } from "@handijitcom/date";
import { readCompany } from "@handijitcom/data/sqlite";
import { WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";
import type { WorkOrderEvent } from "@handijitcom/domain-work-order";
import { companyLogoUrl } from "@handijitcom/engine-kit/sqlite";
import { serviceError } from "@handijitcom/engine-service-and-work-order";
import { createStore } from "@handijitcom/data/sqlite";
import type { PlanView } from "@handijitcom/domain-asset";
import { z } from "zod";

import { readablePhone } from "@handijitcom/engine-kit";
import { labelFonts } from "../label-fonts";
import { shownCode } from "../object-card";
import { operation } from "../operation";
import type { OperationSpec } from "../operation";
import { SERVICE_TABLE } from "../schema";
import { notFound } from "../world";
import type { ServiceWorld } from "../world";

/** Where a reminder still to be answered stands. */
const OPEN: readonly string[] = ["listed", "invited", "booked"];
/** The kind of a vehicle's maintenance plan (domain-asset's plan rule `kind`). */
const MAINTENANCE_KIND = "periyodik_bakim";
/** The plan's name on a card. */
const MAINTENANCE_NAME = "Periyodik bakım";
/** The plan kinds the engine writes, as a report shows them (never the code itself). */
const PLAN_KIND_OPTIONS = [
  { value: MAINTENANCE_KIND, label: MAINTENANCE_NAME },
] as const;
/** A plan rule of domain-asset, as a recall row's source (the recall module's). */
const PLAN_SOURCE = "asset.plan_rule";

/** A work order line an earlier version deferred, as a recall row's source. */
const LINE_SOURCE = "workorder.line";

/**
 * A vehicle's inspection or insurance, as a recall row's source; its id is the vehicle's with the
 * paper's column.
 */
const PAPER_SOURCE = "vehicle.paper";
/** The days a vehicle's card keeps, each the end of a paper to be renewed. */
const PAPERS = {
  inspection_due_on: "Muayene",
  traffic_insurance_ends_on: "Trafik sigortası",
  casco_ends_on: "Kasko",
} as const;
type Paper = keyof typeof PAPERS;
/** How long a paper that ended stays on the list: after it, it was renewed and not written. */
const PAPER_LATE_DAYS = 30;
/** The paper a recall row is about, in words. */
const paperName = (source: string): string =>
  PAPERS[source.split(":")[1] as Paper];

/** The default interval when the sector gives none (ux/oto-servis.md 1.8: 12 ay / 10.000 km). */
const DEFAULT_INTERVAL = { months: 12, km: 10_000 } as const;

type RecallRaw = {
  id: string;
  version: number;
  source_type: string;
  source_id: string;
  account_id: string;
  object_id: string | null;
  due_on: string;
  status: string;
  invited_at: string | null;
  postponed_until: string | null;
  appointment_id: string | null;
};

/** A row of Bakımı gelenler. */
type MaintenanceDue = {
  /** The vehicle's plan; null for a deferred work and a paper. */
  readonly plan: string | null;
  /** The vehicle's inspection or insurance; null for the others. */
  readonly paper: Paper | null;
  /** A deferred work's reminder; null for a plan. */
  readonly recall: { readonly id: string; readonly version: number } | null;
  /** What is due: the maintenance, or the work an earlier version deferred to this day. */
  readonly work: string;
  readonly object: string | null;
  readonly plate: string;
  readonly vehicle: string;
  readonly account: string;
  readonly customer: string;
  readonly phone: string | null;
  /** The earlier of the calendar day and the day the kilometres are estimated to reach it. */
  readonly dueOn: string;
  readonly nextOn: string | null;
  readonly nextKm: number | null;
  readonly forecastOn: string | null;
  readonly currentKm: number | null;
  /** The daily average the estimate takes from the visits' readings; null without two. */
  readonly dailyKm: number | null;
  readonly lastDoneOn: string | null;
  readonly isOverdue: boolean;
  /** When the customer was last called about this maintenance ("Aradım"). */
  readonly calledAt: string | null;
  readonly isBooked: boolean;
  /** The appointment's day and time, while it stands. */
  readonly bookedFor: string | null;
};

/** When a reminder's appointment is, by the company's wall clock; null without one that stands. */
const bookedFor = (
  world: ServiceWorld,
  appointment: string | null
): string | null =>
  appointment === null
    ? null
    : ((
        world.engine.context.db
          .prepare(
            "SELECT starts_at FROM scheduling_appointment WHERE id = ? AND deleted_at IS NULL"
          )
          .get(appointment) as { starts_at: string } | undefined
      )?.starts_at ?? null);

const id = z.string().min(1);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** What a call or a booking is about: a vehicle's plan, its paper, or a deferred work's reminder. */
const subject = z.union([
  z.object({ plan: id }),
  z.object({
    object: id,
    paper: z.enum(Object.keys(PAPERS) as [Paper, ...Paper[]]),
  }),
  z.object({ recall: id }),
]);

/** A deferred work in words; its line stays, though off its job. */
const deferredWork = (world: ServiceWorld, line: string): string =>
  world.texts.recallDeferred.replace(
    "{line}",
    (
      world.engine.context.db
        .prepare("SELECT description FROM workorder_line WHERE id = ?")
        .get(line) as { description: string }
    ).description
  );

/** A plan's daily kilometres from its estimate's usage. */
const dailyOf = (delta: number | null, days: number | null): number | null =>
  delta === null || days === null || days <= 0
    ? null
    : Math.round(delta / days);

/** The oil of a line's description: its grade ("5W-30"), else the line. */
const oilOf = (description: string): string =>
  /\b\d{1,2}W-?\d{2}\b/i.exec(description)?.[0].toUpperCase() ?? description;

/**
 * Bakımı gelenler (ux/oto-servis.md 1.8), on the recall module: each vehicle's maintenance
 * plan (domain-asset's plan rule, default 12 ay / 10.000 km from the sector's `planDefaults`,
 * changed on the vehicle's card), due by the calendar or by the kilometres the visits' readings
 * estimate, whichever comes first; listed within `maintenance.dueWithinDays` days or overdue.
 * "Aradım" logs the call and "Ertele" hides it until a day (both on its `service_recall` row);
 * "Randevu ver" books it. A work an earlier version deferred is among them from its day on, until
 * its vehicle's next job or "Listeden kaldır". A periodic maintenance work order delivered or closed completes the
 * plan, so the vehicle leaves the list. The maintenance card prints the next maintenance.
 */
const maintenanceOperations = (
  world: ServiceWorld
): Record<string, OperationSpec> => {
  const { asset } = world.services;
  const db = world.engine.context.db;
  const rows = createStore<RecallRaw & Record<string, unknown>>(
    world.engine.context.data,
    SERVICE_TABLE.service_recall
  );

  /** The vehicle's maintenance plan: its rule of the kind, or one written by its name. */
  const planOf = (objectId: string): string | null =>
    (
      db
        .prepare(
          `SELECT id FROM asset_plan_rule WHERE object_id = ? AND deleted_at IS NULL
             AND (kind = ? OR (kind = '' AND name = ?))
           ORDER BY created_at, id LIMIT 1`
        )
        .get(objectId, MAINTENANCE_KIND, MAINTENANCE_NAME) as
        { id: string } | undefined
    )?.id ?? null;

  /** The interval of a new plan: the sector's first preset, else 12 months / 10.000 km. */
  const defaultInterval = (): { months: number; km: number } => {
    const first = (
      world.setting("asset.planDefaults") as unknown as {
        interval_every?: number;
        meter_every?: number;
      }[]
    )[0];
    return {
      months: first?.interval_every ?? DEFAULT_INTERVAL.months,
      km: first?.meter_every ?? DEFAULT_INTERVAL.km,
    };
  };
  const reminderDays = (): number =>
    Number(world.setting("maintenance.dueWithinDays"));

  /** Gives every vehicle without one its maintenance plan; answers how many it made. */
  const ensurePlans = (): number => {
    const missing = db
      .prepare(
        `SELECT o.id AS id FROM vehicle_profile v
           JOIN asset_object o ON o.id = v.object_id AND o.deleted_at IS NULL
          WHERE v.deleted_at IS NULL AND NOT EXISTS (
            SELECT 1 FROM asset_plan_rule r WHERE r.object_id = o.id AND r.deleted_at IS NULL
              AND (r.kind = ? OR (r.kind = '' AND r.name = ?)))`
      )
      .all(MAINTENANCE_KIND, MAINTENANCE_NAME) as { id: string }[];
    const { months, km } = defaultInterval();
    for (const { id: objectId } of missing)
      asset.plans.save({
        id: null,
        objectId: objectId as never,
        name: MAINTENANCE_NAME,
        kind: MAINTENANCE_KIND,
        interval: { unit: "month", every: months },
        meterEvery: km,
        reminderDays: reminderDays(),
      });
    return missing.length;
  };

  /** The recall row of the day a vehicle's paper ends: found, or listed now. */
  const paperRow = (
    object: string,
    paper: Paper,
    dueOn: string,
    account: string | null
  ): RecallRaw | null => {
    const source = `${object}:${paper}`;
    const [found] = rows.list({
      where:
        "deleted_at IS NULL AND source_type = ? AND source_id = ? AND due_on = ?",
      params: [PAPER_SOURCE, source, dueOn],
      limit: 1,
    });
    if (found !== undefined || account === null) return found ?? null;
    return rows.insert({
      source_type: PAPER_SOURCE,
      source_id: source,
      account_id: account,
      object_id: object,
      reason_code: "paper",
      due_on: dueOn,
      status: "listed",
    }) as RecallRaw;
  };

  /** The recall row of a plan's due day: found, or listed now. */
  const rowOf = (plan: string, dueOn: string, create: boolean) => {
    const [found] = rows.list({
      where:
        "deleted_at IS NULL AND source_type = ? AND source_id = ? AND due_on = ?",
      params: [PLAN_SOURCE, plan, dueOn],
      limit: 1,
    });
    if (found !== undefined || !create) return found ?? null;
    // `dueOf` found the plan first.
    const view = asset.plans.get(plan as never) as PlanView;
    const owner = asset.ownership.current(view.objectId).owner;
    if (owner === null)
      throw serviceError("WRONG_STATUS", world.texts.notFound, {
        details: { reason: "vehicleWithoutOwner" },
      });
    return rows.insert({
      source_type: PLAN_SOURCE,
      source_id: plan,
      account_id: owner.party.id,
      object_id: view.objectId,
      reason_code: "maintenance",
      due_on: dueOn,
      status: "listed",
    }) as RecallRaw;
  };
  const dueOf = (plan: string): string => {
    const due = asset.plans.get(plan as never, { today: world.today() })?.state
      .dueOn;
    if (due === null || due === undefined)
      throw serviceError("WRONG_STATUS", world.texts.notFound, {
        details: { reason: "planNotDue" },
      });
    return due;
  };

  /** The row a call or a booking is written on. */
  const rowFor = (given: z.output<typeof subject>): RecallRaw => {
    if ("plan" in given)
      return rowOf(given.plan, dueOf(given.plan), true) as RecallRaw;
    if ("paper" in given) {
      const { dueOn } = db
        .prepare(
          `SELECT ${given.paper} AS dueOn FROM vehicle_profile
            WHERE object_id = ? AND deleted_at IS NULL`
        )
        .get(given.object) as { dueOn: string };
      const { owner } = asset.ownership.current(given.object as never);
      if (owner === null) return notFound(world, "object", "recallNotFound");
      return paperRow(
        given.object,
        given.paper,
        dueOn,
        owner.party.id
      ) as RecallRaw;
    }
    const row = rows.get(given.recall);
    if (row?.source_type !== LINE_SOURCE)
      return notFound(world, "recall", "recallNotFound");
    if (!OPEN.includes(row.status))
      throw serviceError("WRONG_STATUS", world.texts.recallWrongStatus, {
        details: { reason: "recallWrongStatus" },
      });
    return row;
  };

  /** Whom a row is for and how to reach them. */
  const customerOf = (account: string) => {
    const recipient = (
      world.registry.recipient.of as
        ((account: string) => { phone?: unknown }) | null
    )?.(account);
    return {
      account,
      customer: (
        world.services.party.accounts.get(account as never) as { name: string }
      ).name,
      phone: readablePhone(
        typeof recipient?.phone === "string" ? recipient.phone : null
      ),
    };
  };
  const vehicleOf = (objectId: string) => {
    const object = db
      .prepare(
        `SELECT o.code AS code,
            TRIM(COALESCE(v.make, '') || ' ' || COALESCE(v.model, '')) AS vehicle
           FROM asset_object o LEFT JOIN vehicle_profile v
             ON v.object_id = o.id AND v.deleted_at IS NULL
          WHERE o.id = ?`
      )
      .get(objectId) as { code: string; vehicle: string };
    return {
      object: objectId,
      plate: shownCode(world, objectId, object.code),
      vehicle: object.vehicle,
    };
  };

  /** The vehicles' inspections and insurances that end within the reminder's days, or just did. */
  const papers = (today: string, until: string): MaintenanceDue[] =>
    (Object.keys(PAPERS) as Paper[]).flatMap((paper) =>
      (
        db
          .prepare(
            `SELECT object_id AS object, ${paper} AS dueOn FROM vehicle_profile
              WHERE deleted_at IS NULL AND ${paper} BETWEEN ? AND ?`
          )
          .all(addDays(today, -PAPER_LATE_DAYS), until) as {
          object: string;
          dueOn: string;
        }[]
      ).flatMap(({ object, dueOn }): MaintenanceDue[] => {
        const { owner } = asset.ownership.current(object as never);
        if (owner === null) return [];
        const recall = paperRow(object, paper, dueOn, null);
        if (
          recall !== null &&
          (!OPEN.includes(recall.status) ||
            (recall.postponed_until ?? "") > today)
        )
          return [];
        return [
          {
            plan: null,
            paper,
            recall: null,
            work: `${PAPERS[paper]} bitiyor`,
            ...vehicleOf(object),
            ...customerOf(owner.party.id),
            dueOn,
            nextOn: null,
            nextKm: null,
            forecastOn: null,
            currentKm: null,
            dailyKm: null,
            lastDoneOn: null,
            isOverdue: dueOn < today,
            calledAt: recall?.invited_at ?? null,
            isBooked: recall?.status === "booked",
            bookedFor: bookedFor(world, recall?.appointment_id ?? null),
          },
        ];
      })
    );

  /** The works an earlier version deferred, whose day has come. */
  const deferred = (today: string): MaintenanceDue[] =>
    rows
      .list({
        where: `deleted_at IS NULL AND source_type = ? AND due_on <= ?
          AND status IN (${OPEN.map((status) => `'${status}'`).join(", ")})
          AND account_id IN (SELECT id FROM party_account WHERE deleted_at IS NULL)`,
        params: [LINE_SOURCE, today],
      })
      .map((row) => ({
        plan: null,
        paper: null,
        recall: { id: row.id, version: row.version },
        work: deferredWork(world, row.source_id),
        ...(row.object_id === null
          ? { object: null, plate: "", vehicle: "" }
          : vehicleOf(row.object_id)),
        ...customerOf(row.account_id),
        dueOn: row.due_on,
        nextOn: null,
        nextKm: null,
        forecastOn: null,
        currentKm: null,
        dailyKm: null,
        lastDoneOn: null,
        isOverdue: row.due_on < today,
        calledAt: row.invited_at,
        isBooked: row.status === "booked",
        bookedFor: bookedFor(world, row.appointment_id),
      }));

  const list = (search: string): MaintenanceDue[] => {
    const today = world.today();
    const until = addDays(today, reminderDays());
    // Every plan reminded by then, among them each one due by then; read in one question.
    const plans = asset.plans
      .due({
        on: today,
        withinDays: reminderDays(),
        kinds: [MAINTENANCE_KIND, ""],
      })
      .filter(
        ({ kind, name }) =>
          kind === MAINTENANCE_KIND || name === MAINTENANCE_NAME
      );
    return plans
      .flatMap((view): MaintenanceDue[] => {
        const plan = view.id;
        const dueOn = view.state.dueOn;
        if (dueOn === null || dueOn > until) return [];
        const owner = asset.ownership.current(view.objectId).owner;
        if (owner === null) return [];
        const recall = rowOf(plan, dueOn, false);
        if (recall !== null) {
          if ((recall.postponed_until ?? "") > today) return [];
          if (recall.status === "converted") return [];
        }
        return [
          {
            plan,
            paper: null,
            recall: null,
            work: MAINTENANCE_NAME,
            ...vehicleOf(view.objectId),
            ...customerOf(owner.party.id),
            dueOn,
            nextOn: view.state.nextOn,
            nextKm: view.state.nextMeter,
            forecastOn: view.state.forecastOn,
            currentKm: view.state.currentMeter,
            dailyKm: dailyOf(view.state.usageDelta, view.state.usageDays),
            lastDoneOn: view.state.lastDoneOn,
            isOverdue: dueOn < today,
            calledAt: recall?.invited_at ?? null,
            isBooked: recall?.status === "booked",
            bookedFor: bookedFor(world, recall?.appointment_id ?? null),
          },
        ];
      })
      .concat(deferred(today), papers(today, until))
      .filter((row) => findsText([row.plate, row.customer, row.phone], search))
      .sort(
        (a, b) =>
          a.dueOn.localeCompare(b.dueOn) || a.plate.localeCompare(b.plate)
      );
  };

  /**
   * The vehicle's last maintenance as the card prints it: the job that completed its plan, else
   * (a plan made after the job) its last delivered job of a maintenance type;
   * what was done, the oil (if any), the day and the kilometres.
   */
  const lastWorkOf = (
    plan: string,
    objectId: string
  ): {
    on: string | null;
    km: number | null;
    done: string | null;
    oil: string | null;
  } => {
    const completion = asset.plans
      .completions(plan as never)
      .find((each) => !each.voided && each.source?.type === WORK_ORDER_TYPE);
    const types = world.setting("maintenance.workTypes") as string[];
    const order =
      completion === undefined
        ? (db
            .prepare(
              `SELECT w.id AS id, COALESCE(w.completed_on, w.opened_on) AS day
                 FROM workorder_work_order w JOIN workorder_type t ON t.id = w.type_id
                WHERE w.object_type = 'asset.object' AND w.object_id = ? AND w.deleted_at IS NULL
                  AND w.status IN ('delivered', 'closed')
                  AND t.code IN (SELECT value FROM json_each(?))
                ORDER BY day DESC, w.id DESC LIMIT 1`
            )
            .get(objectId, JSON.stringify(types)) as
            { id: string; day: string } | undefined)
        : {
            id: (completion.source as { id: string }).id,
            day: completion.doneOn,
          };
    if (order === undefined)
      return { on: null, km: null, done: null, oil: null };
    const lines = db
      .prepare(
        `SELECT description, kind FROM workorder_line WHERE work_order_id = ? AND deleted_at IS NULL ORDER BY created_at, id`
      )
      .all(order.id) as { description: string; kind: string }[];
    const oil = lines.find(
      (line) =>
        line.kind === "part" &&
        /yağ/iu.test(line.description) &&
        !/filtre/iu.test(line.description)
    );
    const reading = asset.meters
      .history(objectId as never)
      .find((each) => each.source?.id === order.id && !each.voided);
    return {
      on: completion?.doneOn ?? order.day,
      km: completion?.meter ?? reading?.value ?? null,
      done:
        lines
          .filter((line) => line.kind === "part")
          .map((line) => line.description)
          .join(", ") || null,
      oil: oil === undefined ? null : oilOf(oil.description),
    };
  };

  /** A job cancelled after its maintenance was done: the object is due again, as it was. */
  const undone = (orderId: string): void => {
    const { object } = db
      .prepare(
        "SELECT object_id AS object FROM workorder_work_order WHERE id = ?"
      )
      .get(orderId) as { object: string | null };
    const plan = object === null ? null : planOf(object);
    if (plan === null) return;
    for (const each of asset.plans.completions(plan as never))
      if (!each.voided && each.source?.id === orderId)
        asset.plans.voidCompletion(each.id, world.texts.jobCancelReason);
  };

  // A periodic maintenance job completes the object's plan: the next day and kilometres count
  // from it and the object leaves the reminders. A workshop job counts when it is handed over (or
  // closed); a field job when it is done on site (Saha dönüşü's Tamamlandı), once.
  if (world.isModuleOn("recall"))
    world.engine.context.events.on(
      "workorder.work_order.transitioned",
      (raised) => {
        const event = raised as unknown as Extract<
          WorkOrderEvent,
          { type: "workorder.work_order.transitioned" }
        >;
        if (event.to === "cancelled") undone(event.workOrderId);
        if (!["completed", "delivered", "closed"].includes(event.to)) return;
        const order = db
          .prepare(
            `SELECT w.object_id AS object, t.code AS type, t.workshop AS workshop
               FROM workorder_work_order w
               JOIN workorder_type t ON t.id = w.type_id WHERE w.id = ?`
          )
          .get(event.workOrderId) as {
          object: string | null;
          type: string;
          workshop: number;
        };
        if (event.to === "completed" && order.workshop !== 0) return;
        const types = world.setting("maintenance.workTypes") as string[];
        if (order.object === null || !types.includes(order.type)) return;
        const plan = planOf(order.object);
        if (plan === null) return;
        // A field job done, then handed over: its completion stands once.
        if (
          asset.plans
            .completions(plan as never)
            .some(
              (each) =>
                !each.voided &&
                each.source?.type === WORK_ORDER_TYPE &&
                each.source.id === event.workOrderId
            )
        )
          return;
        const reading = asset.meters
          .history(order.object as never)
          .find(
            (each) => each.source?.id === event.workOrderId && !each.voided
          );
        asset.plans.complete({
          ruleId: plan as never,
          doneOn: world.today(),
          ...(reading === undefined ? {} : { meter: reading.value }),
          source: { type: WORK_ORDER_TYPE, id: event.workOrderId },
        });
        for (const recall of rows.list({
          where:
            "deleted_at IS NULL AND source_type = ? AND source_id = ? AND status <> 'converted'",
          params: [PLAN_SOURCE, plan],
        }))
          rows.update(recall.id, recall.version, {
            status: "converted",
            work_order_id: event.workOrderId,
          });
      }
    );

  return {
    "maintenance.plans.ensure": operation({
      input: z.object({}).optional(),
      write: true,
      run: () => ({ made: ensurePlans() }),
    }),
    "maintenance.due": operation({
      input: z.object({ search: z.string().optional() }).optional(),
      run: (input) => {
        const found = list(input?.search ?? "");
        return { rows: found, total: found.length };
      },
    }),
    "maintenance.called": operation({
      input: subject,
      undo: "Arandı",
      run: (given) => {
        const row = rowFor(given);
        const at = world.moment();
        rows.update(row.id, row.version, {
          status: row.status === "booked" ? "booked" : "invited",
          invited_at: at,
        });
        return { calledAt: at };
      },
    }),
    "maintenance.postpone": operation({
      input: subject.and(z.object({ until: day })),
      undo: "Ertelendi",
      run: ({ until, ...given }) => {
        if (until <= world.today())
          throw serviceError(
            "INVALID",
            "Erteleme günü bugünden sonra olmalı.",
            {
              fields: [
                {
                  field: "until",
                  message: "Erteleme günü bugünden sonra olmalı.",
                },
              ],
              details: { reason: "postponePast" },
            }
          );
        const row = rowFor(given);
        rows.update(row.id, row.version, { postponed_until: until });
        return { until };
      },
    }),
    // "Listeden kaldır" of a paper: renewed elsewhere, or the customer wants none of it.
    "maintenance.dismiss": operation({
      input: subject,
      undo: "Listeden kaldırıldı",
      run: (given) => {
        const row = rowFor(given);
        rows.update(row.id, row.version, { status: "dismissed" });
        return {};
      },
    }),
    "maintenance.booked": operation({
      input: subject.and(z.object({ appointment: id.optional() })),
      undo: "Randevu verildi",
      run: ({ appointment, ...given }) => {
        const row = rowFor(given);
        rows.update(row.id, row.version, {
          status: "booked",
          ...(appointment === undefined ? {} : { appointment_id: appointment }),
        });
        return { booked: true };
      },
    }),
    "maintenance.interval.get": operation({
      input: z.object({ object: id }),
      run: ({ object }) => {
        const plan = planOf(object);
        const view =
          plan === null
            ? null
            : asset.plans.get(plan as never, { today: world.today() });
        const fallback = defaultInterval();
        return {
          plan,
          version: view?.version ?? null,
          months: view?.interval?.every ?? fallback.months,
          km: view?.meterEvery ?? fallback.km,
          nextOn: view?.state.nextOn ?? null,
          nextKm: view?.state.nextMeter ?? null,
          forecastOn: view?.state.forecastOn ?? null,
          dueOn: view?.state.dueOn ?? null,
          dailyKm:
            view === null
              ? null
              : dailyOf(view.state.usageDelta, view.state.usageDays),
          lastDoneOn: view?.state.lastDoneOn ?? null,
          lastDoneKm: view?.state.lastDoneMeter ?? null,
        };
      },
    }),
    "maintenance.interval.save": operation({
      input: z.object({
        object: id,
        months: z.number().int().min(1).max(120),
        km: z.number().int().min(500).max(200_000),
      }),
      undo: "Bakım aralığı",
      run: ({ object, months, km }) => {
        const plan = planOf(object);
        const view = plan === null ? null : asset.plans.get(plan as never);
        return asset.plans.save({
          id: (plan ?? null) as never,
          ...(view === null ? {} : { version: view.version }),
          objectId: object as never,
          name: MAINTENANCE_NAME,
          kind: MAINTENANCE_KIND,
          interval: { unit: "month", every: months },
          meterEvery: km,
          ...(view === null
            ? {}
            : { startOn: view.startOn, startMeter: view.startMeter }),
          reminderDays: reminderDays(),
        });
      },
    }),
    // Araç bakım kartı (ux/oto-servis.md 1.10, 100×50): the approved design of
    // `@handijitcom/barcode`.
    "maintenance.card.render": operation({
      input: z.object({ object: id }),
      run: ({ object }) => {
        const plan = planOf(object);
        const view =
          plan === null
            ? null
            : asset.plans.get(plan as never, { today: world.today() });
        if (view === null || view.state.nextOn === null)
          throw serviceError(
            "WRONG_STATUS",
            "Bu aracın bakım aralığı yok; araç sayfasında bakım aralığını girin.",
            { details: { reason: "planMissing" } }
          );
        const company = readCompany(world.engine.context.data);
        if (company === null || company.name.trim() === "")
          throw serviceError(
            "WRONG_STATUS",
            "Firma adını Ayarlar › Firma bölümünde yazın; bakım kartında basılır.",
            { details: { reason: "companyMissing" } }
          );
        const card = asset.objects.get(object as never) as { code: string };
        const printed = (value: string | null): string | null =>
          value === null ? null : value.split("-").reverse().join(".");
        const work = lastWorkOf(plan as string, object);
        return {
          title: "Araç bakım kartı",
          ...maintenanceCardDocument(
            {
              logo: companyLogoUrl(world.engine.context.data),
              company: company.name,
              phone: readablePhone(company.phone),
              plate: shownCode(world, object, card.code),
              nextDate: printed(view.state.nextOn) as string,
              nextKm: view.state.nextMeter,
              lastDate: printed(work.on),
              lastKm: work.km,
              done: work.done,
              oil: work.oil,
            },
            { fontCss: labelFonts(world.stylesheet) }
          ),
        };
      },
    }),
  };
};

export type { MaintenanceDue };
export {
  bookedFor,
  deferredWork,
  LINE_SOURCE,
  MAINTENANCE_KIND,
  maintenanceOperations,
  PAPER_SOURCE,
  paperName,
  PLAN_KIND_OPTIONS,
};
