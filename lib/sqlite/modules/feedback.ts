import { addDays } from "@handijitcom/date";
import { createStore } from "@handijitcom/data/sqlite";
import { SCORE_RANGE } from "@handijitcom/domain-communication";
import { PARTY_RECORD_TYPES } from "@handijitcom/domain-party";
import { WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";
import type { WorkOrderEvent } from "@handijitcom/domain-work-order";
import type { RecordServiceRow } from "@handijitcom/engine-kit";
import {
  COMPLAINT,
  serviceError,
} from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import { allOf, inClause, readPage, searchClause } from "../read";
import { SERVICE_TABLE } from "../schema";
import { fieldOf, textOf } from "../values";
import { notFound } from "../world";
import type { ServiceWorld } from "../world";

type ComplaintRaw = {
  id: string;
  version: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  account_id: string;
  work_order_id: string | null;
  source: string;
  description: string;
  assignee_user_id: string | null;
  task_id: string | null;
  opened_at: string;
  closed_at: string | null;
  resolution: string;
};

/** What a complaint is opened with. */
type ComplaintInput = {
  account: string;
  workOrder?: string | null | undefined;
  source: string;
  description: string;
  assignee?: string | null | undefined;
};

const id = z.string().min(1);
const version = z.number().int().min(1);
const SOURCES = ["call", "low_score", "walk_in", "message"] as const;

/** The task type domain-communication keeps with a low score (domain-reminder's task). */
const TASK_TYPE = "reminder.task";

/** The satisfaction call's task kind: one a work order. */
const CALL_KIND = "feedback.call";

/**
 * The feedback module (`feedback`, section 5.2): a delivered work order gets its satisfaction
 * call's task `feedback.callAfterDays` days later (`feedback.scheduleCall`, in the delivery's
 * write; with the message add-on the `feedback_score` template also goes to the customer), a score
 * is recorded once per work order (domain-communication's `communication_satisfaction`), and a
 * score at or below `feedback.lowScore` opens a complaint (`low_score`) with its task. A complaint
 * (`service_complaint`) opens its task to the one responsible and closes only with its resolution,
 * which closes the task with the same note.
 */
const feedbackOperations = (world: ServiceWorld): ModuleOps => {
  const { communication, party } = world.services;
  const db = world.engine.context.db;
  const complaints = createStore<ComplaintRaw>(
    world.engine.context.data,
    SERVICE_TABLE.service_complaint
  );
  const tasks = world.registry.tasks as {
    add: NonNullable<typeof world.registry.tasks.add>;
    complete: NonNullable<typeof world.registry.tasks.complete>;
  };

  const complaintRow = (raw: ComplaintRaw): RecordServiceRow => ({
    id: raw.id,
    version: raw.version,
    created_at: raw.created_at,
    updated_at: raw.updated_at,
    deleted_at: raw.deleted_at,
    account: raw.account_id,
    work_order: raw.work_order_id,
    source: raw.source,
    description: raw.description,
    assignee: raw.assignee_user_id,
    opened_at: raw.opened_at,
    closed_at: raw.closed_at,
    resolution: raw.resolution === "" ? null : raw.resolution,
    open: raw.closed_at === null,
  });
  const requiredComplaint = (complaintId: string): ComplaintRaw =>
    complaints.get(complaintId) ?? notFound(world, "id", "complaintNotFound");

  /** A new complaint and its task (to the one responsible, else the one who opens it). */
  const open = (input: ComplaintInput): ComplaintRaw => {
    const account =
      party.accounts.get(input.account) ??
      notFound(world, "account", "accountNotFound");
    const raw = complaints.insert({
      account_id: input.account,
      work_order_id: input.workOrder ?? null,
      source: input.source,
      description: input.description,
      assignee_user_id: input.assignee ?? null,
      opened_at: world.moment(),
    });
    const taskId = tasks.add({
      title: world.texts.complaintTask.replace("{account}", account.name),
      kind: "feedback.complaint",
      subjectType: "service.complaint",
      subjectId: raw.id,
      assignee: input.assignee ?? world.actor() ?? "system",
      due: world.today(),
    });
    return complaints.update(raw.id, raw.version, { task_id: taskId });
  };

  const complaintOps = world.bridge(COMPLAINT as never, {
    list: ({ search, filters, offset, limit }) => {
      const state =
        typeof filters.open === "boolean"
          ? {
              sql: filters.open
                ? "c.closed_at IS NULL"
                : "c.closed_at IS NOT NULL",
              params: [],
            }
          : { sql: "", params: [] };
      const page = readPage<{ id: string }>(db, {
        select: "c.id AS id",
        // The search is the customer's name (the complaint keeps no search text of its own).
        from: `service_complaint c JOIN party_account a ON a.id = c.account_id
          JOIN party_contact pc ON pc.id = a.contact_id`,
        where: allOf([
          { sql: "c.deleted_at IS NULL", params: [] },
          searchClause("pc.search", search),
          inClause("c.source", filters.source),
          state,
        ]),
        orderBy: "c.opened_at DESC, c.id",
        offset,
        limit,
      });
      return {
        rows: page.rows.map((row) => complaintRow(requiredComplaint(row.id))),
        total: page.total,
      };
    },
    get: (complaintId) => {
      const raw = complaints.get(complaintId);
      return raw === undefined ? null : complaintRow(raw);
    },
    save: ({ values, version: stored }, previous) => {
      const value = fieldOf(values, previous);
      const assignee = textOf(value("assignee"));
      const fields = {
        account: textOf(value("account")),
        workOrder: (value("work_order") as string | null) ?? null,
        source: textOf(value("source")),
        description: textOf(value("description")),
        assignee: assignee === "" ? null : assignee,
      };
      if (previous === null) return open(fields).id;
      if (previous.closed_at !== null)
        throw serviceError("WRONG_STATUS", world.texts.complaintClosed, {
          details: { reason: "complaintClosed" },
        });
      return complaints.update(previous.id, stored as number, {
        account_id: fields.account,
        work_order_id: fields.workOrder,
        source: fields.source,
        description: fields.description,
        assignee_user_id: fields.assignee,
      }).id;
    },
    remove: ({ id: complaintId, version: stored }) => {
      complaints.remove(complaintId, stored);
    },
  });

  /**
   * The satisfaction call's task of a delivered work order, `feedback.callAfterDays` days on (with
   * the message add-on the `feedback_score` template goes to the customer too, once a work order).
   */
  const scheduleCall = (order: {
    id: string;
    code: string;
    account: string;
  }): void => {
    tasks.add({
      title: world.texts.feedbackCall.replace("{code}", order.code),
      kind: CALL_KIND,
      subjectType: WORK_ORDER_TYPE,
      subjectId: order.id,
      assignee: world.actor() ?? "system",
      due: addDays(
        world.today(),
        Number(world.setting("feedback.callAfterDays"))
      ),
    });
    if (world.addons.messageSender !== undefined)
      communication.send({
        templateCode: "feedback_score",
        recipients: [
          (
            world.registry.recipient.of as NonNullable<
              typeof world.registry.recipient.of
            >
          )(order.account),
        ],
        data: (
          world.registry.subjects.get(WORK_ORDER_TYPE) as (
            id: string
          ) => Readonly<Record<string, unknown>>
        )(order.id),
        sourceType: WORK_ORDER_TYPE,
        sourceId: order.id,
        idempotencyKey: `feedback.score:${order.id}`,
      });
  };

  if (world.isModuleOn("feedback")) {
    // A low score: a complaint of its own (`low_score`), whose task the score keeps.
    world.registry.feedback.lowScore = (request) => {
      if (request.score > Number(world.setting("feedback.lowScore")))
        return null;
      const order = db
        .prepare(
          "SELECT customer_account_id AS account FROM workorder_work_order WHERE id = ?"
        )
        .get(request.targetId) as { account: string };
      const complaint = open({
        account: order.account,
        workOrder: request.targetId,
        source: "low_score",
        description:
          request.note === null
            ? request.title
            : `${request.title}: ${request.note}`,
      });
      return { type: TASK_TYPE, id: complaint.task_id as string };
    };
    // `feedback.scheduleCall`: the delivery's write opens the call's task.
    world.engine.context.events.on(
      "workorder.work_order.transitioned",
      (raised) => {
        const event = raised as unknown as Extract<
          WorkOrderEvent,
          { type: "workorder.work_order.transitioned" }
        >;
        if (event.transition !== "deliver") return;
        scheduleCall({
          id: event.workOrderId,
          code: event.code,
          account: event.customerAccountId as string,
        });
      }
    );
    world.registry.tiles.push({
      id: "feedback.open",
      module: "feedback",
      place: "attention",
      order: 40,
      title: "Açık şikâyetler",
      restricted: "service.feedback.read",
      kind: "list",
      source: `SELECT c.id AS id, pc.name AS name, c.opened_at AS opened_at
                 FROM service_complaint c
                 JOIN party_account a ON a.id = c.account_id
                 JOIN party_contact pc ON pc.id = a.contact_id
                WHERE c.deleted_at IS NULL AND c.closed_at IS NULL
                ORDER BY c.opened_at`,
      rowKey: "id",
      columns: [
        { key: "name", label: "Müşteri", kind: "text" },
        { key: "opened_at", label: "Açılış", kind: "instant" },
      ],
      link: "feedback",
    });
  }

  const handwritten = operationTable(world, "feedback", {
    // The nightly run of `feedback.scheduleCall` (section 5.3): a delivered work order without
    // its call's task (delivered while the module was off, or by an import) gets it once.
    "feedback.scheduleCall": operation({
      input: z.object({}).optional(),
      write: true,
      run: () => {
        const missing = db
          .prepare(
            `SELECT w.id AS id, w.code AS code, w.customer_account_id AS account
               FROM workorder_work_order w
              WHERE w.deleted_at IS NULL AND w.status = 'delivered'
                AND NOT EXISTS (SELECT 1 FROM reminder_task t
                  WHERE t.target_type = ? AND t.target_id = w.id AND t.kind = ?
                    AND t.deleted_at IS NULL)
              ORDER BY w.code`
          )
          .all(WORK_ORDER_TYPE, CALL_KIND) as {
          id: string;
          code: string;
          account: string;
        }[];
        for (const order of missing) scheduleCall(order);
        return { opened: missing.length };
      },
    }),
    "feedback.score.record": operation({
      input: z.object({
        workOrder: id,
        score: z.number().int().min(SCORE_RANGE.min).max(SCORE_RANGE.max),
        note: z.string().optional(),
        channel: z.enum(["phone", "sms", "whatsapp", "email", "visit"]),
      }),
      undo: "Memnuniyet puanı girildi",
      run: ({ workOrder, score, note, channel }) => {
        const order =
          (db
            .prepare(
              `SELECT customer_account_id AS account, status FROM workorder_work_order
                WHERE id = ? AND deleted_at IS NULL`
            )
            .get(workOrder) as
            { account: string; status: string } | undefined) ??
          notFound(world, "workOrder", "workOrderNotFound");
        if (!["delivered", "closed"].includes(order.status))
          throw serviceError("WRONG_STATUS", world.texts.feedbackNotDelivered, {
            details: { reason: "notDelivered" },
          });
        if (communication.satisfactionFor(WORK_ORDER_TYPE, workOrder) !== null)
          throw serviceError("CONFLICT", world.texts.feedbackScored, {
            details: { reason: "alreadyRated" },
          });
        const recorded = communication.recordSatisfaction({
          subjectType: WORK_ORDER_TYPE,
          subjectId: workOrder,
          // The engine opens a work order for an account only.
          partyType: PARTY_RECORD_TYPES.account,
          partyId: order.account,
          score,
          note: note === undefined || note.trim() === "" ? null : note.trim(),
          channel,
        });
        // The satisfaction call is made: its task closes with the score (audit N05; the
        // dashboard's overdue calls are the ones nobody has made yet).
        const call = db
          .prepare(
            `SELECT id FROM reminder_task
              WHERE target_type = ? AND target_id = ? AND kind = ? AND status = 'open'
                AND deleted_at IS NULL`
          )
          .get(WORK_ORDER_TYPE, workOrder, CALL_KIND) as
          { id: string } | undefined;
        if (call !== undefined)
          tasks.complete(call.id, `Puan: ${String(score)}`);
        return { id: recorded.id, task: recorded.taskId };
      },
    }),
    "feedback.complaint.open": operation({
      input: z.object({
        account: id,
        workOrder: id.optional(),
        source: z.enum(SOURCES),
        description: z.string().trim().min(1),
        assignee: id.optional(),
      }),
      undo: "Şikâyet açıldı",
      run: (input) => {
        const raw = open(input);
        return { id: raw.id, task: raw.task_id };
      },
    }),
    "feedback.complaint.close": operation({
      input: z.object({ id, version, resolution: z.string() }),
      undo: "Şikâyet kapandı",
      run: ({ id: complaintId, version: stored, resolution }) => {
        const raw = requiredComplaint(complaintId);
        if (raw.closed_at !== null)
          throw serviceError("WRONG_STATUS", world.texts.complaintClosed, {
            details: { reason: "complaintClosed" },
          });
        if (resolution.trim() === "")
          throw serviceError("INVALID", world.texts.complaintResolution, {
            fields: [
              {
                field: "resolution",
                message: world.texts.complaintResolution,
              },
            ],
            details: { reason: "resolutionRequired" },
          });
        const closed = complaints.update(complaintId, stored, {
          closed_at: world.moment(),
          resolution: resolution.trim(),
        });
        tasks.complete(raw.task_id as string, resolution.trim());
        return closed.version;
      },
    }),
  });

  return { ...complaintOps, ...handwritten };
};

export { feedbackOperations };
