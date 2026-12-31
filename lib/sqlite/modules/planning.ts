import { findsText } from "@handijitcom/engine-service-and-work-order";
import { addDays } from "@handijitcom/date";
import {
  addMinutes,
  isSchedulingError,
  SchedulingError,
  wallOfInstant,
} from "@handijitcom/domain-scheduling";
import type { Appointment, Resource } from "@handijitcom/domain-scheduling";
import { WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";
import type { WorkOrder } from "@handijitcom/domain-work-order";
import type { RecordServiceRow } from "@handijitcom/engine-kit";
import {
  APPOINTMENT,
  RESOURCE,
  serviceError,
} from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { OBJECT_NAME_SQL } from "../object-name";
import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import { fieldOf, textOf } from "../values";
import { orderStatusSql } from "../order-flow";
import { askBusy, askPastDay } from "../plan-questions";
import { callOf, TYPED_CUSTOMER, typedCustomer } from "../typed-customer";
import { plannedLoad } from "../planned-load";
import { notFound } from "../world";
import type { JobMove, PlanAssignment, ServiceWorld } from "../world";
import { jobAddress } from "../job-address";
import { shownCode } from "../object-card";
import { PERSON } from "./staff";

/** One of a day's appointments (the row `v`), the cancelled ones left out (takes the day). */
const TODAYS_APPOINTMENTS_SQL =
  "v.status <> 'cancelled' AND substr(v.starts_at, 1, 10) = ?";

const id = z.string().min(1);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const wall = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);

/** An appointment's fields as the record names them, by domain-scheduling's names. */
const APPOINTMENT_NAMES: Readonly<Record<string, string>> = {
  startsAt: "starts_at",
  endsAt: "ends_at",
  accountId: "account",
  subjectId: "object",
};

/** A refused save with its fields as the form knows them, so each message stands at its field. */
const inFormNames = <T>(work: () => T): T => {
  try {
    return work();
  } catch (error) {
    if (!isSchedulingError(error)) throw error;
    throw new SchedulingError(error.message, error.code, {
      fields: error.fields.map((each) => ({
        ...each,
        field: APPOINTMENT_NAMES[each.field] ?? each.field,
      })),
      details: error.details,
      cause: error,
    });
  }
};

/** The least a done job shows on the plan, when it ended before its hour. */
const LEAST_MINUTES = 15;

/** The hours a job that can wait is offered in. */
const DAY_STARTS = "09:00";
const DAY_ENDS = "18:00";

const minutesBetween = (from: string, to: string): number =>
  (Date.parse(`${to}Z`) - Date.parse(`${from}Z`)) / 60_000;

/**
 * The first whole hour on or after a wall-clock time a job may be offered at: any for an urgent
 * one, the working day's for the rest.
 */
const workingHour = (wallTime: string, isUrgent: boolean): string => {
  const hour = wallTime.endsWith(":00")
    ? wallTime
    : `${addMinutes(wallTime, 60).slice(0, 13)}:00`;
  if (isUrgent) return hour;
  const day = hour.slice(0, 10);
  const time = hour.slice(11);
  if (time >= DAY_ENDS) return `${addDays(day, 1)}T${DAY_STARTS}`;
  return time < DAY_STARTS ? `${day}T${DAY_STARTS}` : hour;
};

/** The states of a job that is over: it leaves the plan. */
const OVER: readonly string[] = ["delivered", "closed", "cancelled"];

const STAFF = "employee.staff";
/** What holds a resource for a plan entry (domain-scheduling's allocation owner). */
const PLAN_TYPE = "scheduling.plan";
const APPOINTMENT_TYPE = "scheduling.appointment";

/**
 * The planning module (`planning`, section 5.2): the staff's places in the plan (domain-
 * scheduling's person resources, one a staff member; 7.0: no lift, team or vehicle) and the
 * appointments as records, the day plan and its pool of unplanned work, a work order's assignment
 * (its plan entry, its planned times), the ustas who come
 * free first (a broken one never) and the candidates for the work of someone who could not come.
 */
const planningOperations = (world: ServiceWorld, ops: ModuleOps): ModuleOps => {
  const call = callOf(ops);
  const { scheduling, employees, workOrders } = world.services;
  const db = world.engine.context.db;
  const load = plannedLoad(world);
  const now = (): string =>
    wallOfInstant(Date.parse(world.engine.context.now()), world.timeZone);

  /** Skill record ids (employee_skill) and the codes scheduling keeps. */
  const codesOf = (ids: readonly string[]): string[] =>
    ids.map(
      (skillId) =>
        (
          employees.skills.get(skillId) ??
          notFound(world, "skills", "skillNotFound")
        ).code
    );
  const idsOf = (codes: readonly string[]): string[] => {
    const byCode = new Map(
      employees.skills
        .list({ all: true })
        .map((skill) => [skill.code, skill.id])
    );
    // A code whose skill is gone is left out.
    return codes.map((code) => byCode.get(code)).filter(Boolean) as string[];
  };

  const resourceRow = (resource: Resource): RecordServiceRow => ({
    id: resource.id,
    version: resource.version,
    created_at: resource.createdAt,
    updated_at: resource.updatedAt,
    deleted_at: null,
    name: resource.name,
    // Every resource is a staff member's (7.0; the service_ step 2 removed the others).
    employee: resource.subjectId,
    skills: idsOf(resource.skills),
    daily_capacity_min: resource.dailyCapacityMin,
    phone: (resource.attributes.phone as string | undefined) ?? null,
    status: resource.status,
  });
  const resourceOf = (resourceId: string): Resource | null => {
    try {
      return scheduling.resources.get(resourceId);
    } catch {
      return null;
    }
  };
  const resourceOps = world.bridge(RESOURCE as never, {
    list: ({ search, filters, offset, limit }) => {
      const statuses = Array.isArray(filters.status)
        ? (filters.status as string[])
        : [];
      const rows = scheduling.resources
        .list({ kind: PERSON, ...(search === "" ? {} : { search }) })
        .map(resourceRow)
        .filter(
          (row) =>
            statuses.length === 0 || statuses.includes(row.status as string)
        );
      return { rows: rows.slice(offset, offset + limit), total: rows.length };
    },
    get: (resourceId) => {
      const resource = resourceOf(resourceId);
      return resource === null ? null : resourceRow(resource);
    },
    save: ({ values, version }, previous) => {
      const value = fieldOf(values, previous);
      const phone = textOf(value("phone"));
      const before = previous === null ? null : resourceOf(previous.id);
      if (before !== null)
        load.capacity(before, value("daily_capacity_min") as number | null);
      return scheduling.resources.save({
        ...(previous === null
          ? {}
          : { id: previous.id, version: version as number }),
        kind: PERSON,
        name: textOf(value("name")),
        subjectType: STAFF,
        subjectId: value("employee") as string,
        skills: codesOf((value("skills") as string[] | null) ?? []),
        dailyCapacityMin: value("daily_capacity_min") as number | null,
        status: value("status") as Resource["status"],
        attributes: phone === "" ? {} : { phone },
      }).id;
    },
    remove: ({ id: resourceId, version }) => {
      const resource = resourceOf(resourceId);
      const { isUsed } = db
        .prepare(
          `SELECT EXISTS (SELECT 1 FROM scheduling_allocation WHERE resource_id = ?1)
             OR EXISTS (SELECT 1 FROM service_planned_load
               WHERE resource_id = ?1 AND deleted_at IS NULL)
             OR EXISTS (SELECT 1 FROM service_job_finish f, json_each(f.resources_json) r
               WHERE f.deleted_at IS NULL AND r.value = ?1) AS isUsed`
        )
        .get(resourceId) as { isUsed: number };
      if (resource !== null && isUsed === 1)
        throw serviceError(
          "WRONG_STATUS",
          world.texts.resourceInUse.replace("{name}", resource.name),
          { details: { reason: "resourceInUse" } }
        );
      scheduling.resources.remove(resourceId, version);
    },
  });

  const appointmentRow = (appointment: Appointment): RecordServiceRow => ({
    id: appointment.id,
    version: appointment.version,
    created_at: appointment.createdAt,
    updated_at: appointment.updatedAt,
    deleted_at: null,
    starts_at: appointment.startsAt,
    ends_at: appointment.endsAt,
    resources: appointment.resources.map((use) => use.resourceId),
    account: appointment.accountId,
    object: appointment.subjectId,
    work_order: appointment.linkId,
    title: appointment.title,
    note: appointment.note,
    override_reason: appointment.overrideReason,
    status: appointment.status,
    today:
      appointment.status !== "cancelled" &&
      appointment.startsAt.startsWith(world.today()),
  });
  const appointmentOf = (appointmentId: string): Appointment | null => {
    try {
      return scheduling.appointments.get(appointmentId);
    } catch {
      return null;
    }
  };
  /** What an appointment was given for follows it to its new day, or waits again (null). */
  const appointmentMoved = (
    appointmentId: string,
    startsAt: string | null
  ): void => {
    for (const follow of world.registry.appointmentFollowers)
      follow(appointmentId, startsAt === null ? null : startsAt.slice(0, 10));
  };
  const appointmentOps = world.bridge(APPOINTMENT as never, {
    list: ({ search, filters, offset, limit }) => {
      const resource = Array.isArray(filters.resource)
        ? (filters.resource as string[])[0]
        : undefined;
      const statuses = Array.isArray(filters.status)
        ? (filters.status as string[])
        : [];
      // The coming ones first, the nearest on top, then the past ones from the last: a screen
      // shows the first page alone, and the oldest stood there.
      const today = world.today();
      const found = (
        db
          .prepare(
            `SELECT v.id AS id, v.title AS title, c.name AS customer, c.phone_e164 AS phone,
               service_object_code(o.id, o.code) AS object
             FROM scheduling_appointment v
             LEFT JOIN party_account a ON a.id = v.account_id
             LEFT JOIN party_contact c ON c.id = a.contact_id
             LEFT JOIN asset_object o ON o.id = v.subject_id
             WHERE v.deleted_at IS NULL
               AND (? IS NULL OR EXISTS (SELECT 1 FROM json_each(v.resources)
                 WHERE json_extract(value, '$.resourceId') = ?))
               ${statuses.length === 0 ? "" : `AND v.status IN (${statuses.map(() => "?").join(", ")})`}
               ${filters.today === true ? `AND ${TODAYS_APPOINTMENTS_SQL}` : ""}
             ORDER BY v.ends_at < ?, CASE WHEN v.ends_at < ? THEN '' ELSE v.starts_at END,
               v.starts_at DESC, v.id`
          )
          .all(
            resource ?? null,
            resource ?? null,
            ...statuses,
            ...(filters.today === true ? [today] : []),
            today,
            today
          ) as {
          id: string;
          title: string | null;
          customer: string | null;
          phone: string | null;
          object: string | null;
        }[]
      ).filter((row) =>
        findsText([row.title, row.customer, row.object, row.phone], search)
      );
      return {
        rows: found
          .slice(offset, offset + limit)
          .map((row) => appointmentRow(scheduling.appointments.get(row.id))),
        total: found.length,
      };
    },
    get: (appointmentId) => {
      const appointment = appointmentOf(appointmentId);
      return appointment === null ? null : appointmentRow(appointment);
    },
    save: ({ values, version }, previous) => {
      const value = fieldOf(values, previous);
      const object = value("object") as string | null;
      const reason = textOf(value("override_reason"));
      const save = () =>
        scheduling.appointments.save(
          {
            ...(previous === null
              ? {}
              : { id: previous.id, version: version as number }),
            startsAt: textOf(value("starts_at")),
            endsAt: textOf(value("ends_at")),
            resources: ((value("resources") as string[] | null) ?? []).map(
              (resourceId) => ({ resourceId })
            ),
            // Who does it may be chosen later.
            unassigned: true,
            title: textOf(value("title")) || null,
            accountId: value("account") as string | null,
            subjectType: object === null ? null : "asset.object",
            subjectId: object,
            note: textOf(value("note")) || null,
          },
          reason === "" ? {} : { override: { reason } }
        );
      const saved = inFormNames(() =>
        previous === null
          ? save()
          : load.change({ type: APPOINTMENT_TYPE, id: previous.id }, save)
      );
      if (previous !== null) appointmentMoved(saved.id, saved.startsAt);
      const workOrder = value("work_order") as string | null;
      if (workOrder !== null && workOrder !== saved.linkId)
        scheduling.appointments.link(
          saved.id,
          saved.version,
          { type: WORK_ORDER_TYPE, id: workOrder },
          { arrive: false }
        );
      return saved.id;
    },
    // One written by mistake leaves the plan; what it answered (a reminder) waits again.
    remove: ({ id: appointmentId, version }) => {
      load.change({ type: APPOINTMENT_TYPE, id: appointmentId }, () =>
        scheduling.appointments.remove(appointmentId, version)
      );
      appointmentMoved(appointmentId, null);
    },
  });

  /** Whose an appointment or a job is and what it is about, as a list and the calendar read them. */
  const namesOf = (
    account: string | null,
    object: string | null
  ): {
    readonly customer: string;
    readonly phone: string;
    readonly plate: string;
  } => {
    const who =
      account === null
        ? undefined
        : (db
            .prepare(
              `SELECT c.name AS name, c.phone_e164 AS phone FROM party_account a
                 JOIN party_contact c ON c.id = a.contact_id WHERE a.id = ?`
            )
            .get(account) as { name: string; phone: string });
    return {
      customer: who?.name ?? "",
      phone: who?.phone ?? "",
      plate:
        object === null
          ? ""
          : shownCode(
              world,
              object,
              (
                db
                  .prepare("SELECT code FROM asset_object WHERE id = ?")
                  .get(object) as { code: string }
              ).code
            ),
    };
  };
  const ownerOf = (object: string): string | null =>
    call<{ rows: readonly { ownerId: string | null }[] }>(
      "workorder.view.objects",
      { id: object }
    ).rows[0]?.ownerId ?? null;

  const requiredOrder = (orderId: string): WorkOrder =>
    workOrders.getWorkOrder({ id: orderId }) ??
    notFound(world, "workOrder", "workOrderNotFound");
  const addressOf = (order: WorkOrder): string =>
    jobAddress(world, {
      locationId: order.locationId,
      originType: order.originType,
      originId: order.originId,
      account: order.customerAccountId as string,
    });
  const planOf = (orderId: string) =>
    scheduling.plan.list({ ownerType: WORK_ORDER_TYPE, ownerId: orderId })[0];

  /** A work order's plan entry and its planned times (section 5.2). */
  const assign = ({
    workOrder,
    resources,
    startsAt,
    durationMin,
    override,
  }: PlanAssignment): string | null => {
    const order = requiredOrder(workOrder);
    const endsAt = addMinutes(startsAt, durationMin);
    const previous = planOf(order.id);
    const save = () =>
      scheduling.plan.save(
        {
          ...(previous === undefined
            ? {}
            : { id: previous.id, version: previous.version }),
          ownerType: WORK_ORDER_TYPE,
          ownerId: order.id,
          title: order.code,
          startsAt,
          endsAt,
          resources: resources.map((resourceId) => ({ resourceId })),
        },
        override === undefined ? {} : { override: { reason: override } }
      );
    // A job without its person yet keeps its day and waits in the pool.
    const entry =
      resources.length === 0
        ? null
        : previous === undefined
          ? save()
          : load.change({ type: PLAN_TYPE, id: previous.id }, save);
    workOrders.updateWorkOrder({
      id: order.id,
      version: order.version,
      plannedStart: startsAt,
      plannedEnd: endsAt,
    });
    return entry?.id ?? null;
  };
  /** The entry a cancelled job left the plan with. */
  const leftPlan = db.prepare(
    `SELECT starts_at AS startsAt, ends_at AS endsAt, title, resources FROM scheduling_plan
      WHERE owner_type = ? AND owner_id = ? AND deleted_at IS NOT NULL
      ORDER BY deleted_at DESC, id DESC LIMIT 1`
  );
  /** A job's hours follow it: a cancelled one frees them, one brought back has them again, a done one keeps none ahead. */
  const follow = ({ workOrder, from, to }: JobMove): void => {
    const entry = planOf(workOrder);
    if (to === "cancelled") {
      if (entry !== undefined)
        load.change({ type: PLAN_TYPE, id: entry.id }, () => {
          scheduling.plan.remove(entry.id, entry.version);
        });
    } else if (from === "cancelled") {
      const left = leftPlan.get(WORK_ORDER_TYPE, workOrder) as
        | { startsAt: string; endsAt: string; title: string; resources: string }
        | undefined;
      // An earlier version left a cancelled job on the plan.
      if (entry === undefined && left !== undefined)
        scheduling.plan.save(
          {
            ownerType: WORK_ORDER_TYPE,
            ownerId: workOrder,
            title: left.title,
            startsAt: left.startsAt,
            endsAt: left.endsAt,
            resources: JSON.parse(left.resources) as { resourceId: string }[],
          },
          { override: { reason: world.texts.planBack } }
        );
    } else if (
      to === "completed" &&
      entry !== undefined &&
      entry.endsAt > now() &&
      !world.isPastDelivered()
    ) {
      const endsAt = now();
      const latest = addMinutes(endsAt, -LEAST_MINUTES);
      load.change({ type: PLAN_TYPE, id: entry.id }, () =>
        scheduling.plan.save(
          {
            id: entry.id,
            version: entry.version,
            ownerType: WORK_ORDER_TYPE,
            ownerId: workOrder,
            title: entry.title,
            startsAt: entry.startsAt < latest ? entry.startsAt : latest,
            endsAt,
            resources: entry.resources,
          },
          { override: { reason: world.texts.planDone } }
        )
      );
    }
  };
  if (world.isModuleOn("planning")) {
    world.registry.planning.assign = assign;
    world.registry.followers.push(follow);
    world.registry.tiles.push({
      id: "planning.today",
      module: "planning",
      place: "today",
      order: 10,
      title: "Bugünün planı",
      restricted: "service.planning.read",
      kind: "list",
      source: (values) => ({
        // The work that left the workshop (delivered, closed, cancelled) leaves the plan; the
        // rest says where it stands.
        sql: `SELECT p.id AS id, substr(p.starts_at, 12, 5) AS time, w.code AS code,
                COALESCE(service_object_code(o.id, o.code), '') AS object,
                ${orderStatusSql("w.status", "y.workshop", world.term)} AS status
              FROM scheduling_plan p
              JOIN workorder_work_order w ON w.id = p.owner_id AND p.owner_type = ?
              JOIN workorder_type y ON y.id = w.type_id
              LEFT JOIN asset_object o ON o.id = w.object_id
             WHERE p.deleted_at IS NULL AND w.deleted_at IS NULL
               AND w.status NOT IN (${OVER.map(() => "?").join(", ")})
               AND substr(p.starts_at, 1, 10) = ?
             ORDER BY p.starts_at, w.code`,
        params: [WORK_ORDER_TYPE, ...OVER, values.today as string],
      }),
      rowKey: "id",
      columns: [
        { key: "time", label: "Saat", kind: "text" },
        { key: "code", label: world.term("workOrder"), kind: "code" },
        { key: "object", label: world.term("object"), kind: "code" },
        { key: "status", label: "Durum", kind: "text" },
      ],
      limit: 20,
      link: "day-plan",
    });
  }

  /** The jobs in hand as the calendar's pool shows them. */
  const cards = () => {
    const at = Date.parse(world.engine.context.now());
    const rows = db
      .prepare(
        `SELECT w.id AS id, w.version AS version, w.code AS code, w.status AS status,
           y.workshop AS workshop,
           c.name AS account, service_object_code(o.id, o.code) AS object, o.id AS objectId,
           ${OBJECT_NAME_SQL} AS objectName, w.planned_start AS plannedStart,
           (SELECT MAX(t.occurred_at) FROM workflow_transition t
             WHERE t.subject_type = ? AND t.subject_id = w.id) AS since
         FROM workorder_work_order w
         JOIN workorder_type y ON y.id = w.type_id
         JOIN party_account a ON a.id = w.customer_account_id
         JOIN party_contact c ON c.id = a.contact_id
         LEFT JOIN asset_object o ON o.id = w.object_id
         WHERE w.deleted_at IS NULL
           AND w.status NOT IN ('delivered', 'closed', 'cancelled')
         ORDER BY w.code_key`
      )
      .all(WORK_ORDER_TYPE) as {
      id: string;
      version: number;
      code: string;
      status: string;
      workshop: number;
      account: string;
      object: string | null;
      objectId: string | null;
      objectName: string;
      plannedStart: string | null;
      since: string;
    }[];
    return rows.map(({ objectId, workshop, ...row }) => ({
      ...row,
      flow: workshop === 1 ? ("workshop" as const) : ("field" as const),
      // The object as people read it ("34 ORN 100").
      object:
        objectId === null || row.object === null
          ? null
          : shownCode(world, objectId, row.object),
      minutes: Math.max(0, Math.floor((at - Date.parse(row.since)) / 60_000)),
      resources: planOf(row.id)?.resources.map((use) => use.resourceId) ?? [],
    }));
  };

  const handwritten = operationTable(world, "planning", {
    "planning.board": operation({
      input: z.object({
        from: day,
        to: day,
        resources: z.array(id).optional(),
        // Gün planı's field jobs alone (`field`), or the workshop's jobs and appointments.
        flow: z.enum(["workshop", "field"]).optional(),
      }),
      run: ({ from, to, resources, flow }) => {
        const board = scheduling.plan.board({
          from: `${from}T00:00`,
          to: `${addDays(to, 1)}T00:00`,
          kind: PERSON,
          ...(resources === undefined ? {} : { resourceIds: resources }),
        });
        const all = cards();
        // A planned job's flow by its type, done or not.
        const isWorkshop = db.prepare(
          `SELECT y.workshop AS workshop FROM workorder_work_order w
             JOIN workorder_type y ON y.id = w.type_id WHERE w.id = ?`
        );
        const flowOf = (orderId: string): "workshop" | "field" =>
          (isWorkshop.get(orderId) as { workshop: number }).workshop === 1
            ? "workshop"
            : "field";
        const items = [
          ...board.items.map((item) => {
            const order =
              item.ownerType === PLAN_TYPE
                ? requiredOrder(scheduling.plan.get(item.ownerId).ownerId)
                : null;
            const visit = order === null ? appointmentOf(item.ownerId) : null;
            return {
              ...item,
              workOrder: order?.id ?? null,
              // A job is told by its state; one done or handed over is not moved any more.
              isDone:
                order !== null &&
                (order.status === "completed" || OVER.includes(order.status)),
              ...namesOf(
                order?.customerAccountId ?? visit?.accountId ?? null,
                order?.objectId ?? visit?.subjectId ?? null
              ),
              address: order === null ? "" : addressOf(order),
            };
          }),
          // An appointment nobody was chosen for yet holds no one's hours: it has its own column.
          ...(resources === undefined
            ? scheduling.appointments
                .list({
                  from: `${from}T00:00`,
                  to: `${addDays(to, 1)}T00:00`,
                })
                .filter(
                  (visit) =>
                    visit.resources.length === 0 && visit.status !== "cancelled"
                )
                .map((visit) => ({
                  ownerType: APPOINTMENT_TYPE,
                  ownerId: visit.id as string,
                  resourceId: null,
                  startsAt: visit.startsAt,
                  endsAt: visit.endsAt,
                  title: visit.title,
                  workOrder: null,
                  isDone: false,
                  ...namesOf(visit.accountId, visit.subjectId),
                  address: "",
                }))
            : []),
        ];
        return {
          resources: board.resources.map(resourceRow),
          // A plan entry's holding names its work order; an appointment's is the appointment
          // (the workshop's: a customer coming in).
          items:
            flow === undefined
              ? items
              : items.filter((item) =>
                  item.workOrder === null
                    ? flow === "workshop"
                    : flowOf(item.workOrder) === flow
                ),
          // The pool: work still to be done not on the plan yet (a resumed order waiting for its
          // place); a done job waiting to be handed over has nothing left to plan.
          pool: all.filter(
            (card) =>
              card.resources.length === 0 &&
              card.status !== "completed" &&
              (flow === undefined || card.flow === flow)
          ),
        };
      },
    }),
    /** The appointments as their list shows them: whose, which object, who does it. */
    "planning.appointments": operation({
      input: z.object({
        /** One alone (opened on the calendar). */
        id: id.optional(),
        search: z.string().default(""),
        today: z.boolean().default(false),
        limit: z.number().int().min(1).default(100),
      }),
      run: ({ id: appointmentId, today, ...asked }) => {
        const page =
          appointmentId === undefined
            ? call<{ rows: readonly RecordServiceRow[]; total: number }>(
                "planning.appointment:list",
                { ...asked, ...(today ? { filters: { today: true } } : {}) }
              )
            : {
                rows: [
                  call<RecordServiceRow>(
                    "planning.appointment:get",
                    appointmentId
                  ),
                ],
                total: 1,
              };
        return {
          rows: page.rows.map((row) => ({
            ...row,
            ...namesOf(
              row.account as string | null,
              row.object as string | null
            ),
            resourceNames: (row.resources as string[])
              .map((resourceId) => resourceOf(resourceId)?.name)
              .filter(Boolean)
              .join(", "),
          })),
          total: page.total,
        };
      },
    }),
    /**
     * An appointment as one form: the customer on record or typed (as at intake), the object, the
     * hours and who does it, or nobody yet.
     */
    "planning.appointment.write": operation({
      input: z.object({
        id: id.optional(),
        version: z.number().int().optional(),
        startsAt: wall,
        durationMin: z
          .number()
          .int()
          .min(1)
          .max(24 * 60),
        resource: id.nullable(),
        customer: TYPED_CUSTOMER.nullable().default(null),
        object: id.nullable().default(null),
        title: z.string().trim().max(200).default(""),
        note: z.string().trim().max(2000).default(""),
        accept: z.array(z.string()).default([]),
      }),
      undo: "Randevu yazıldı",
      run: ({
        id: appointmentId,
        version,
        startsAt,
        durationMin,
        resource,
        customer,
        object,
        title,
        note,
        accept,
      }) => {
        const before =
          appointmentId === undefined
            ? null
            : (appointmentOf(appointmentId) ??
              notFound(world, "appointment", "appointmentNotFound"));
        if (before?.startsAt.slice(0, 10) !== startsAt.slice(0, 10))
          askPastDay(world, startsAt.slice(0, 10), accept);
        const account =
          customer === null
            ? object === null
              ? null
              : ownerOf(object)
            : typedCustomer(world, call, customer, accept);
        // Who else was given to it stays while the first is not changed.
        const kept = before?.resources.map((use) => use.resourceId) ?? [];
        const resources =
          resource === null ? [] : kept[0] === resource ? kept : [resource];
        return {
          id: askBusy(
            world,
            accept,
            (override) =>
              call<{ id: string }>("planning.appointment:save", {
                ...(before === null
                  ? {}
                  : { id: before.id, version: version ?? before.version }),
                starts_at: startsAt,
                ends_at: addMinutes(startsAt, durationMin),
                resources,
                account,
                object,
                title,
                note,
                ...(override === undefined
                  ? {}
                  : { override_reason: override }),
              }).id
          ),
        };
      },
    }),
    /** Another hour, or another person's column: as long as it was. */
    "planning.appointment.move": operation({
      input: z.object({
        id,
        startsAt: wall,
        endsAt: wall.optional(),
        /** The one it goes to, and the one it is taken from when it holds several. */
        resource: id.nullable().optional(),
        from: id.nullable().optional(),
        accept: z.array(z.string()).default([]),
      }),
      undo: "Randevu taşındı",
      run: ({
        id: appointmentId,
        startsAt,
        endsAt,
        resource,
        from,
        accept,
      }) => {
        const before =
          appointmentOf(appointmentId) ??
          notFound(world, "appointment", "appointmentNotFound");
        if (before.startsAt.slice(0, 10) !== startsAt.slice(0, 10))
          askPastDay(world, startsAt.slice(0, 10), accept);
        const held = before.resources.map((use) => use.resourceId as string);
        const resources =
          resource === undefined
            ? held
            : [
                ...new Set(
                  [...held.filter((each) => each !== from), resource].filter(
                    (each) => each !== null
                  )
                ),
              ];
        return askBusy(world, accept, (override) => ({
          id: call<{ id: string }>("planning.appointment:save", {
            id: before.id,
            version: before.version,
            starts_at: startsAt,
            ends_at:
              endsAt ??
              addMinutes(
                startsAt,
                minutesBetween(before.startsAt, before.endsAt)
              ),
            resources,
            ...(override === undefined ? {} : { override_reason: override }),
          }).id,
        }));
      },
    }),
    "planning.appointment.cancel": operation({
      input: z.object({ id, reason: z.string().trim().min(1) }),
      undo: "Randevu iptal edildi",
      run: ({ id: appointmentId, reason }) => {
        load.change({ type: APPOINTMENT_TYPE, id: appointmentId }, () =>
          scheduling.appointments.cancel(appointmentId, reason)
        );
        return {};
      },
    }),
    "planning.assign": operation({
      input: z.object({
        workOrder: id,
        resources: z.array(id).min(1),
        startsAt: wall,
        durationMin: z
          .number()
          .int()
          .min(1)
          .max(24 * 60 * 14),
        override: z.string().trim().min(1).optional(),
        /** What was asked and answered yes (`details.accept`). */
        accept: z.array(z.string()).default([]),
      }),
      undo: "İş emri planlandı",
      run: ({ accept, ...input }) => {
        askPastDay(world, input.startsAt.slice(0, 10), accept);
        return {
          plan: askBusy(world, accept, (override = input.override) =>
            assign({
              ...input,
              ...(override === undefined ? {} : { override }),
            })
          ),
        };
      },
    }),
    "planning.suggestResource": operation({
      input: z.object({
        /** A job planned already keeps its own person and hour (`current`). */
        workOrder: id.optional(),
        at: wall.optional(),
        durationMin: z.number().int().min(1).optional(),
        /** Work that does not wait for the morning. */
        isUrgent: z.boolean().default(false),
        skills: z.array(id).optional(),
      }),
      run: ({ workOrder, at, durationMin, isUrgent, skills }) => {
        const planned =
          workOrder === undefined
            ? undefined
            : planOf(requiredOrder(workOrder).id);
        const offered = (wallTime: string): string =>
          at === undefined ? workingHour(wallTime, isUrgent) : wallTime;
        const free = (from: string) =>
          scheduling.resources.firstFree({
            at: from,
            kind: PERSON,
            ...(durationMin === undefined ? {} : { durationMin }),
            ...(skills === undefined ? {} : { skills: codesOf(skills) }),
          });
        /** A person's first whole hour free from then on. */
        const freeHour = (resourceId: string, from: string): string => {
          const hour = offered(from);
          if (hour === from) return hour;
          const found = free(hour).find(
            (row) => row.resource.id === resourceId
          ) as { freeAt: string };
          return freeHour(resourceId, found.freeAt);
        };
        // The technicians whose skills fit, the one with the fewest open jobs first.
        const openJobs = db.prepare(
          `SELECT COUNT(DISTINCT w.id) AS n FROM scheduling_allocation a
             JOIN scheduling_plan p ON p.id = a.owner_id AND a.owner_type = 'scheduling.plan'
             JOIN workorder_work_order w ON w.id = p.owner_id AND p.owner_type = ?
            WHERE a.resource_id = ?
              AND w.status NOT IN ('completed', 'delivered', 'closed', 'cancelled')`
        );
        const technicians = free(offered(at ?? now()))
          .map(({ resource, freeAt }) => ({
            resource: { id: resource.id, name: resource.name },
            freeAt: freeHour(resource.id, freeAt),
            openJobs: (
              openJobs.get(WORK_ORDER_TYPE, resource.id) as { n: number }
            ).n,
          }))
          .sort((a, b) => a.openJobs - b.openJobs);
        return {
          technicians,
          /** When nobody is asked for. */
          startsAt: offered(at ?? now()),
          current:
            planned === undefined
              ? null
              : {
                  resource: (planned.resources[0] as { resourceId: string })
                    .resourceId,
                  startsAt: planned.startsAt,
                  minutes: minutesBetween(planned.startsAt, planned.endsAt),
                },
        };
      },
    }),
    "planning.reschedule.suggest": operation({
      input: z.object({ employee: id, day }),
      run: ({ employee, day: date }) => {
        const resource = scheduling.resources
          .list({ kind: PERSON })
          .find(
            (row) => row.subjectType === STAFF && row.subjectId === employee
          );
        if (resource === undefined) return [];
        const visited = db.prepare(
          `SELECT COUNT(*) AS n FROM scheduling_allocation a
             JOIN scheduling_plan p ON p.id = a.owner_id AND a.owner_type = 'scheduling.plan'
             JOIN workorder_work_order w ON w.id = p.owner_id
            WHERE a.resource_id = ? AND w.customer_account_id = ? AND w.id <> ?`
        );
        return scheduling.plan
          .list({
            resourceId: resource.id,
            from: `${date}T00:00`,
            to: `${addDays(date, 1)}T00:00`,
          })
          .map((entry) => {
            const order = requiredOrder(entry.ownerId);
            const candidates = scheduling.resources
              .candidates({
                startsAt: entry.startsAt,
                endsAt: entry.endsAt,
                kind: PERSON,
                owner: { type: WORK_ORDER_TYPE, id: order.id },
              })
              .filter((candidate) => candidate.resource.id !== resource.id)
              .map((candidate) => ({
                resource: {
                  id: candidate.resource.id,
                  name: candidate.resource.name,
                },
                fits: candidate.fits,
                visited:
                  (
                    visited.get(
                      candidate.resource.id,
                      order.customerAccountId,
                      order.id
                    ) as { n: number }
                  ).n > 0,
              }))
              // Free first, then the one who worked for this customer before.
              .sort(
                (a, b) =>
                  Number(b.fits) - Number(a.fits) ||
                  Number(b.visited) - Number(a.visited)
              );
            return {
              workOrder: { id: order.id, code: order.code },
              startsAt: entry.startsAt,
              endsAt: entry.endsAt,
              candidates,
            };
          });
      },
    }),
  });

  return { ...resourceOps, ...appointmentOps, ...handwritten };
};

export { TODAYS_APPOINTMENTS_SQL, PLAN_TYPE, planningOperations };
