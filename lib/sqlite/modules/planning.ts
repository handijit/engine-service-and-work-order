import { findsText } from "@handijitcom/engine-service-and-work-order";
import { addDays } from "@handijitcom/date";
import {
  addMinutes,
  isSchedulingError,
  SchedulingError,
  wallOfInstant,
} from "@handijitcom/domain-scheduling";
import type { Appointment, Resource } from "@handijitcom/domain-scheduling";
import {
  SIDE_STATES,
  WORK_ORDER_STATES,
  WORK_ORDER_TYPE,
  WORKSHOP_FLOW,
} from "@handijitcom/domain-work-order";
import type { WorkOrder } from "@handijitcom/domain-work-order";
import type { WorkflowStageSet } from "@handijitcom/workflow";
import type { RecordServiceRow } from "@handijitcom/engine-kit";
import {
  APPOINTMENT,
  RESOURCE,
  WORK_ORDER_STATUS_OPTIONS,
} from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import { fieldOf, textOf } from "../values";
import { notFound, SYSTEM_ACTOR } from "../world";
import type { PlanAssignment, ServiceWorld } from "../world";
import { shownCode } from "../object-card";
import { PERSON } from "./staff";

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

/** The states that leave the workshop board: the delivered, closed and cancelled work. */
const OFF_BOARD: readonly string[] = ["delivered", "closed", "cancelled"];

/** A stage of the board's columns: its key, its words and the core state it belongs to. */
type BoardStage = {
  readonly key: string;
  readonly label: string;
  readonly state: string;
};

/**
 * The board of a program without a stage set: a column for each state that stays on the board
 * (the delivered, closed and cancelled leave it).
 */
const STATE_COLUMNS: { readonly stages: readonly BoardStage[] } = {
  stages: WORK_ORDER_STATUS_OPTIONS.map((option) => ({
    key: option.value,
    label: option.label,
    state: option.value,
  })),
};

/** A state's place in the flow (domain-work-order's order of states). */
const stateIndex = (state: string): number =>
  (WORK_ORDER_STATES as readonly string[]).indexOf(state);

/**
 * The stage of `set` a card stands in: its own stage when the set has it for the card's state;
 * else the state's first stage; a side state (approval, parts, outside repairer) the set has no
 * stage for stands in the work's stage (`in_progress`); any other state in the last stage of
 * the states before it (a planned job waits in the intake's last stage).
 */
const stageOfCard = (
  set: { readonly stages: readonly BoardStage[] },
  card: { status: string; stage: string | null }
): string => {
  const own = set.stages.find((stage) => stage.key === card.stage);
  if (own !== undefined && own.state === card.status) return own.key;
  const state =
    (SIDE_STATES as readonly string[]).includes(card.status) &&
    !set.stages.some((stage) => stage.state === card.status)
      ? "in_progress"
      : card.status;
  const first = set.stages.find((stage) => stage.state === state);
  if (first !== undefined) return first.key;
  const before = set.stages.filter(
    (stage) => stateIndex(stage.state) < stateIndex(state)
  );
  return (before.at(-1) ?? (set.stages[0] as { key: string })).key;
};

const STAFF = "employee.staff";
/** What holds a resource for a plan entry (domain-scheduling's allocation owner). */
const PLAN_TYPE = "scheduling.plan";

/**
 * The planning module (`planning`, section 5.2): the staff's places in the plan (domain-
 * scheduling's person resources, one a staff member; 7.0: no lift, team or vehicle) and the
 * appointments as records, the day plan and its pool of unplanned work, a work order's assignment
 * (its plan entry, its planned times and the `plan` step of its flow), the workshop board by state
 * or by usta with the time spent in each, a card moved to a stage or an usta, the ustas who come
 * free first (a broken one never) and the candidates for the work of someone who could not come.
 */
const planningOperations = (world: ServiceWorld): ModuleOps => {
  const { scheduling, employees, workOrders, workflow } = world.services;
  const db = world.engine.context.db;
  const actor = (): string => world.actor() ?? SYSTEM_ACTOR;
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
  });
  const appointmentOf = (appointmentId: string): Appointment | null => {
    try {
      return scheduling.appointments.get(appointmentId);
    } catch {
      return null;
    }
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
            `SELECT id, title FROM scheduling_appointment
             WHERE deleted_at IS NULL
               AND (? IS NULL OR EXISTS (SELECT 1 FROM json_each(resources)
                 WHERE json_extract(value, '$.resourceId') = ?))
               ${statuses.length === 0 ? "" : `AND status IN (${statuses.map(() => "?").join(", ")})`}
             ORDER BY ends_at < ?, CASE WHEN ends_at < ? THEN '' ELSE starts_at END,
               starts_at DESC, id`
          )
          .all(
            resource ?? null,
            resource ?? null,
            ...statuses,
            today,
            today
          ) as { id: string; title: string | null }[]
      ).filter((row) => findsText([row.title], search));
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
      const saved = inFormNames(() =>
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
            title: textOf(value("title")) || null,
            accountId: value("account") as string | null,
            subjectType: object === null ? null : "asset.object",
            subjectId: object,
            note: textOf(value("note")) || null,
          },
          reason === "" ? {} : { override: { reason } }
        )
      );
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
    // An appointment is never deleted: it is cancelled and stays in the day's history.
    remove: ({ id: appointmentId }) => {
      scheduling.appointments.cancel(
        appointmentId,
        world.texts.appointmentRemoved
      );
    },
  });

  const requiredOrder = (orderId: string): WorkOrder =>
    workOrders.getWorkOrder({ id: orderId }) ??
    notFound(world, "workOrder", "workOrderNotFound");
  const planOf = (orderId: string) =>
    scheduling.plan.list({ ownerType: WORK_ORDER_TYPE, ownerId: orderId })[0];

  /** A work order's plan entry, planned times and, from `open`, its `plan` step (section 5.2). */
  const assign = ({
    workOrder,
    resources,
    startsAt,
    durationMin,
    override,
  }: PlanAssignment): string => {
    const order = requiredOrder(workOrder);
    const endsAt = addMinutes(startsAt, durationMin);
    const previous = planOf(order.id);
    const entry = scheduling.plan.save(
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
    const updated = workOrders.updateWorkOrder({
      id: order.id,
      version: order.version,
      plannedStart: startsAt,
      plannedEnd: endsAt,
    });
    if (updated.status === "open")
      workflow.transition(actor(), {
        subjectType: WORK_ORDER_TYPE,
        subjectId: order.id,
        transition: "plan",
        version: updated.version,
      });
    return entry.id;
  };
  if (world.isModuleOn("planning")) {
    world.registry.planning.assign = assign;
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
                CASE w.status ${WORK_ORDER_STATUS_OPTIONS.map(
                  ({ value, label }) =>
                    `WHEN '${value}' THEN '${label.replace(/'/g, "''")}'`
                ).join(" ")} ELSE w.status END AS status
              FROM scheduling_plan p
              JOIN workorder_work_order w ON w.id = p.owner_id AND p.owner_type = ?
              LEFT JOIN asset_object o ON o.id = w.object_id
             WHERE p.deleted_at IS NULL AND w.deleted_at IS NULL
               AND w.status NOT IN (${OFF_BOARD.map(() => "?").join(", ")})
               AND substr(p.starts_at, 1, 10) = ?
             ORDER BY p.starts_at, w.code`,
        params: [WORK_ORDER_TYPE, ...OFF_BOARD, values.today as string],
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

  /** Open work orders as the board shows them, with the minutes since their last step. */
  const cards = () => {
    const at = Date.parse(world.engine.context.now());
    const rows = db
      .prepare(
        `SELECT w.id AS id, w.version AS version, w.code AS code, w.status AS status,
           w.stage AS stage, y.stage_set AS stageSet, y.workshop AS workshop,
           c.name AS account, service_object_code(o.id, o.code) AS object, o.id AS objectId,
           w.planned_start AS plannedStart,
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
      stage: string | null;
      stageSet: string | null;
      workshop: number;
      account: string;
      object: string | null;
      objectId: string | null;
      plannedStart: string | null;
      since: string;
    }[];
    return rows.map(({ stageSet, objectId, workshop, ...row }) => ({
      ...row,
      flow: workshop === 1 ? ("workshop" as const) : ("field" as const),
      // The object as people read it ("34 ORN 100").
      object:
        objectId === null || row.object === null
          ? null
          : shownCode(world, objectId, row.object),
      stageSet,
      minutes: Math.max(0, Math.floor((at - Date.parse(row.since)) / 60_000)),
      resources: planOf(row.id)?.resources.map((use) => use.resourceId) ?? [],
    }));
  };

  /**
   * The stages the board's columns follow: of the workshop flow's sets, the first one a type of
   * the open work names, else the flow's first; the engine's states when the sector gives none.
   */
  const boardStageSet = (
    named: readonly (string | null)[]
  ): { readonly stages: readonly BoardStage[] } => {
    const sets: readonly WorkflowStageSet[] = workflow
      .getWorkflow(actor(), { workflow: WORKSHOP_FLOW })
      .stageSets.filter((set) => set.stages.length > 0);
    return (
      sets.find((set) => named.includes(set.key)) ?? sets[0] ?? STATE_COLUMNS
    );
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
        const items = board.items.map((item) => ({
          ...item,
          workOrder:
            item.ownerType === PLAN_TYPE
              ? scheduling.plan.get(item.ownerId).ownerId
              : null,
        }));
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
    "planning.appointment.cancel": operation({
      input: z.object({ id, reason: z.string().trim().min(1) }),
      undo: "Randevu iptal edildi",
      run: ({ id: appointmentId, reason }) => {
        scheduling.appointments.cancel(appointmentId, reason);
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
      }),
      undo: "İş emri planlandı",
      run: (input) => ({ plan: assign(input) }),
    }),
    "planning.workshopBoard": operation({
      input: z.object({ by: z.enum(["status", "resource"]).optional() }),
      run: ({ by = "status" }) => {
        const all = cards();
        if (by === "status") {
          // The sector's stages (oto servis: Kabul … Hazır), the delivered ones left out; the
          // engine's states only for a program without a stage set.
          const set = boardStageSet(all.map((card) => card.stageSet));
          return {
            columns: set.stages
              .filter((stage) => !OFF_BOARD.includes(stage.state))
              .map((stage) => ({ key: stage.key, label: stage.label })),
            cards: all.map((card) => ({
              ...card,
              column: stageOfCard(set, card),
            })),
          };
        }
        const resources = scheduling.resources.list({ kind: PERSON });
        return {
          columns: [
            { key: "", label: world.texts.unassigned },
            ...resources.map((resource) => ({
              key: resource.id,
              label: resource.name,
            })),
          ],
          cards: all.map((card) => ({
            ...card,
            column: card.resources[0] ?? "",
          })),
        };
      },
    }),
    "planning.moveCard": operation({
      input: z
        .object({
          workOrder: id,
          version: z.number().int().min(1),
          stage: z.string().min(1).optional(),
          resource: id.optional(),
        })
        .refine(
          (input) =>
            (input.stage === undefined) !== (input.resource === undefined)
        ),
      undo: "Kart taşındı",
      run: ({ workOrder, version, stage, resource }) => {
        const order = requiredOrder(workOrder);
        if (stage !== undefined)
          return {
            version: workflow.moveStage(actor(), {
              subjectType: WORK_ORDER_TYPE,
              subjectId: order.id,
              stage,
              version,
            }).version,
          };
        const entry =
          planOf(order.id) ?? notFound(world, "workOrder", "notPlanned");
        scheduling.plan.save({
          id: entry.id,
          version: entry.version,
          ownerType: WORK_ORDER_TYPE,
          ownerId: order.id,
          title: entry.title,
          startsAt: entry.startsAt,
          endsAt: entry.endsAt,
          resources: [{ resourceId: resource as string }],
        });
        return { version: order.version };
      },
    }),
    "planning.suggestResource": operation({
      input: z.object({
        workOrder: id,
        at: wall.optional(),
        durationMin: z.number().int().min(1).optional(),
        skills: z.array(id).optional(),
      }),
      run: ({ workOrder, at, durationMin, skills }) => {
        requiredOrder(workOrder);
        const query = {
          at: at ?? now(),
          ...(durationMin === undefined ? {} : { durationMin }),
        };
        const free = (
          found: ReturnType<typeof scheduling.resources.firstFree>
        ) =>
          found.map((row) => ({
            resource: { id: row.resource.id, name: row.resource.name },
            freeAt: row.freeAt,
          }));
        // The technicians whose skills fit, the one with the fewest open jobs first.
        const openJobs = db.prepare(
          `SELECT COUNT(DISTINCT w.id) AS n FROM scheduling_allocation a
             JOIN scheduling_plan p ON p.id = a.owner_id AND a.owner_type = 'scheduling.plan'
             JOIN workorder_work_order w ON w.id = p.owner_id AND p.owner_type = ?
            WHERE a.resource_id = ?
              AND w.status NOT IN ('completed', 'delivered', 'closed', 'cancelled')`
        );
        const technicians = free(
          scheduling.resources.firstFree({
            ...query,
            kind: PERSON,
            ...(skills === undefined ? {} : { skills: codesOf(skills) }),
          })
        )
          .map((row) => ({
            ...row,
            openJobs: (
              openJobs.get(WORK_ORDER_TYPE, row.resource.id) as { n: number }
            ).n,
          }))
          .sort((a, b) => a.openJobs - b.openJobs);
        return { technicians };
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

export { PLAN_TYPE, planningOperations };
