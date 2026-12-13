import { PARTY_RECORD_TYPES } from "@handijitcom/domain-party";
import type {
  Channel,
  RecipientInput,
  Template,
  Trigger,
} from "@handijitcom/domain-communication";
import type { WorkOrderEvent } from "@handijitcom/domain-work-order";
import { WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";
import type { Task } from "@handijitcom/domain-reminder";
import { createTaskService } from "@handijitcom/domain-reminder/sqlite";
import type { RecordServiceRow } from "@handijitcom/engine-kit";
import {
  MESSAGE_TEMPLATE,
  MESSAGE_TRIGGER,
  NOTE_REQUIRED_TASK_KINDS,
  serviceError,
  TASK,
  TASK_KIND_OPTIONS,
} from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import { allOf, inClause, readPage, searchClause } from "../read";
import { fieldOf, textOf } from "../values";
import { notFound } from "../world";
import type { ServiceWorld } from "../world";

const id = z.string().min(1);
const version = z.number().int().min(1);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const subject = z.object({ type: z.string().min(1), id });
const recipient = z.object({
  account: id.optional(),
  name: z.string().optional(),
  phone: z.string().optional(),
  email: z.string().optional(),
});
const TASK_KINDS = TASK_KIND_OPTIONS.map((kind) => kind.value) as [
  string,
  ...string[],
];

/** A part wait's row as a trigger reads it. */
type WaitEventRow = {
  id: string;
  version: number;
  status: string;
  work_order_id: string;
  account_id: string;
  code: string;
};

/**
 * The messaging module (`messaging`): templates (a ready text the user copies or prints without
 * the message add-on, `messaging.compose`), sending and the outbox only through the add-on's
 * `MessageSender` (none in wave 1: `NOT_ENTITLED`), tasks (domain-reminder) and the triggers
 * (`messaging.trigger`, E14): a work order's transition or a part wait's change, in its write,
 * sends each matching trigger's template to the work order's customer through the add-on, or,
 * without it, opens a "Müşteriye bilgi ver" task per matching trigger.
 */
const messagingOperations = (world: ServiceWorld): ModuleOps => {
  const { communication, reminders } = world.services;
  // domain-reminder's synchronous task service, in the operation's own transaction. The
  // result-note rule of a kind (E17) is the engine's (`NOTE_REQUIRED_TASK_KINDS`), checked by
  // `messaging.task.complete` with the engine's refusal.
  const tasks = createTaskService({
    store: reminders,
    now: world.engine.context.now,
    timeZone: world.timeZone,
    actor: world.actor,
  });
  const db = world.engine.context.db;

  const templateRow = (template: Template): RecordServiceRow => ({
    id: template.id,
    version: template.version,
    created_at: template.createdAt,
    updated_at: template.updatedAt,
    deleted_at: null,
    code: template.code,
    name: template.name,
    channel: template.channel,
    subject: template.subject,
    body: template.body,
    commercial: template.kind === "commercial",
  });
  const isLiveTemplate = (templateId: string): boolean =>
    db
      .prepare(
        "SELECT 1 FROM communication_template WHERE id = ? AND deleted_at IS NULL"
      )
      .get(templateId) !== undefined;
  const getTemplate = (templateId: string): RecordServiceRow | null =>
    isLiveTemplate(templateId)
      ? templateRow(communication.getTemplate(templateId as never))
      : null;
  const templateOps = world.bridge(MESSAGE_TEMPLATE as never, {
    list: ({ search, filters, offset, limit }) => {
      const page = readPage<{ id: string }>(db, {
        select: "t.id AS id",
        from: "communication_template t",
        where: allOf([
          { sql: "t.deleted_at IS NULL", params: [] },
          searchClause("t.search", search),
          inClause("t.channel", filters.channel),
        ]),
        orderBy: "t.code, t.channel, t.id",
        offset,
        limit,
      });
      return {
        rows: page.rows.map((row) => getTemplate(row.id) as RecordServiceRow),
        total: page.total,
      };
    },
    get: getTemplate,
    save: ({ values, version: stored }, previous) => {
      const value = fieldOf(values, previous);
      return communication.saveTemplate({
        ...(previous === null
          ? {}
          : { id: previous.id as never, version: stored as number }),
        code: textOf(value("code")),
        name: textOf(value("name")),
        channel: value("channel") as "sms" | "email",
        kind: value("commercial") === true ? "commercial" : "informational",
        subject: value("subject") as string | null,
        body: textOf(value("body")),
      }).id;
    },
    remove: ({ id: templateId, version: stored }) => {
      communication.removeTemplate(templateId as never, stored);
    },
  });

  /** The person a message is for: an account's card, or what was typed. */
  const recipientOf = (to: z.output<typeof recipient>): RecipientInput => {
    if (to.account === undefined)
      return {
        name: to.name ?? null,
        phone: to.phone ?? null,
        email: to.email ?? null,
      };
    const card =
      (db
        .prepare(
          `SELECT c.name AS name, NULLIF(c.phone_e164, '') AS phone, NULLIF(c.email, '') AS email,
            c.entity AS entity
           FROM party_account a JOIN party_contact c ON c.id = a.contact_id
           WHERE a.id = ? AND a.deleted_at IS NULL`
        )
        .get(to.account) as
        | {
            name: string;
            phone: string | null;
            email: string | null;
            entity: string;
          }
        | undefined) ?? notFound(world, "account", "accountNotFound");
    return {
      partyType: PARTY_RECORD_TYPES.account,
      partyId: to.account,
      name: card.name,
      phone: to.phone ?? card.phone,
      email: to.email ?? card.email,
      recipientType: card.entity === "person" ? "BIREYSEL" : "TACIR",
    };
  };
  if (world.isModuleOn("messaging"))
    world.registry.recipient.of = (account) => recipientOf({ account });
  /** A record's data for a template (its module's registration), under what was given. */
  const dataOf = (
    about: z.output<typeof subject> | undefined,
    given: Readonly<Record<string, unknown>> = {}
  ): Readonly<Record<string, unknown>> => {
    const source =
      about === undefined ? undefined : world.registry.subjects.get(about.type);
    return {
      ...(about === undefined || source === undefined ? {} : source(about.id)),
      ...given,
    };
  };
  /** The message add-on's sender, or `NOT_ENTITLED` (section 5: an add-on's operation). */
  const requireSender = (): void => {
    if (world.addons.messageSender === undefined)
      throw serviceError("NOT_ENTITLED", world.texts.addonOff, {
        details: { reason: "addonOff" },
      });
  };

  const taskRow = (task: Task): RecordServiceRow => ({
    id: task.id,
    version: task.version,
    created_at: task.createdAt,
    updated_at: task.updatedAt,
    deleted_at: null,
    title: task.title,
    kind: task.kind,
    subject_type: task.target?.type ?? null,
    subject_id: task.target?.id ?? null,
    assignee: task.assigneeUserId,
    due_on: task.dueDate,
    status: task.status,
    result_note: task.resultNote === "" ? null : task.resultNote,
  });
  const getTask = (taskId: string): RecordServiceRow | null => {
    const task = reminders.getTask(taskId as never);
    return task === null ? null : taskRow(task);
  };
  const openTask = (taskId: string): Task => {
    const task =
      reminders.getTask(taskId as never) ??
      notFound(world, "task", "taskNotFound");
    if (task.status !== "open")
      throw serviceError("WRONG_STATUS", world.texts.taskClosed, {
        details: { reason: "taskClosed" },
      });
    return task;
  };
  type TaskFields = {
    title: string;
    kind: string;
    subjectType: string;
    subjectId: string;
    assignee: string;
    due: string;
  };
  /** A new open task. */
  const addTask = (fields: TaskFields): string =>
    tasks.addTask({
      title: fields.title,
      kind: fields.kind,
      target: { type: fields.subjectType, id: fields.subjectId },
      assigneeUserId: fields.assignee,
      dueDate: fields.due,
    }).id;
  if (world.isModuleOn("messaging")) {
    world.registry.tiles.push({
      id: "messaging.overdue",
      module: "messaging",
      place: "attention",
      order: 10,
      title: "Günü geçen görevler",
      restricted: "service.messaging.read",
      kind: "list",
      source: (values) => ({
        sql: `SELECT id, title, due_date FROM reminder_task
               WHERE deleted_at IS NULL AND status = 'open' AND due_date < ?
               ORDER BY due_date, id`,
        params: [values.today as string],
      }),
      rowKey: "id",
      columns: [
        { key: "title", label: "Görev", kind: "text" },
        { key: "due_date", label: "Son gün", kind: "date" },
      ],
    });
    world.registry.tasks.add = addTask;
    world.registry.tasks.complete = (taskId, note) => {
      const task = reminders.getTask(taskId as never) as Task;
      if (task.status === "open")
        tasks.completeTask(task.id, task.version, note);
    };
  }
  const taskOps = world.bridge(TASK as never, {
    list: ({ search, filters, offset, limit }) => {
      const page = readPage<{ id: string }>(db, {
        select: "t.id AS id",
        from: "reminder_task t",
        where: allOf([
          { sql: "t.deleted_at IS NULL", params: [] },
          searchClause("t.search", search),
          inClause("t.kind", filters.kind),
          inClause("t.status", filters.status),
        ]),
        orderBy: "t.due_date, t.id",
        offset,
        limit,
      });
      return {
        rows: page.rows.map((row) => getTask(row.id) as RecordServiceRow),
        total: page.total,
      };
    },
    get: getTask,
    save: ({ values, version: stored }, previous) => {
      const value = fieldOf(values, previous);
      const fields: TaskFields = {
        title: textOf(value("title")),
        kind: textOf(value("kind")),
        subjectType: textOf(value("subject_type")),
        subjectId: textOf(value("subject_id")),
        assignee: textOf(value("assignee")),
        due: textOf(value("due_on")),
      };
      if (previous === null) return addTask(fields);
      openTask(previous.id);
      tasks.updateTask(previous.id as never, stored as number, {
        title: fields.title,
        kind: fields.kind,
        target: { type: fields.subjectType, id: fields.subjectId },
        assigneeUserId: fields.assignee,
        dueDate: fields.due,
      });
      return previous.id;
    },
    remove: ({ id: taskId, version: stored }) => {
      tasks.removeTask(taskId as never, stored);
    },
  });

  // --- Triggers (`messaging.trigger`, E14) ----------------------------------------------------
  const triggerRow = (trigger: Trigger): RecordServiceRow => ({
    id: trigger.id,
    version: trigger.version,
    created_at: trigger.createdAt,
    updated_at: trigger.updatedAt,
    deleted_at: null,
    name: trigger.name,
    event: trigger.event,
    status: trigger.status,
    stage: trigger.stage,
    template: trigger.templateCode,
    channel: trigger.channels[0] as Channel,
    active: trigger.isActive,
  });
  const isLiveTrigger = (triggerId: string): boolean =>
    db
      .prepare(
        "SELECT 1 FROM communication_trigger WHERE id = ? AND deleted_at IS NULL"
      )
      .get(triggerId) !== undefined;
  const getTrigger = (triggerId: string): RecordServiceRow | null =>
    isLiveTrigger(triggerId)
      ? triggerRow(communication.getTrigger(triggerId as never))
      : null;
  const triggerOps = world.bridge(MESSAGE_TRIGGER as never, {
    list: ({ search, filters, offset, limit }) => {
      const page = readPage<{ id: string }>(db, {
        select: "t.id AS id",
        from: "communication_trigger t",
        where: allOf([
          { sql: "t.deleted_at IS NULL", params: [] },
          searchClause("t.search", search),
          inClause("t.event", filters.event),
        ]),
        orderBy: "t.name, t.id",
        offset,
        limit,
      });
      return {
        rows: page.rows.map((row) => getTrigger(row.id) as RecordServiceRow),
        total: page.total,
      };
    },
    get: getTrigger,
    save: ({ values, version: stored }, previous) => {
      const value = fieldOf(values, previous);
      const text = (field: string): string | null =>
        textOf(value(field)) === "" ? null : textOf(value(field));
      return communication.saveTrigger({
        ...(previous === null
          ? {}
          : { id: previous.id as never, version: stored as number }),
        name: textOf(value("name")),
        event: textOf(value("event")),
        status: text("status"),
        stage: text("stage"),
        templateCode: textOf(value("template")),
        channels: [value("channel") as Channel],
        isActive: value("active") !== false,
      }).id;
    },
    remove: ({ id: triggerId, version: stored }) => {
      communication.removeTrigger(triggerId as never, stored);
    },
  });

  /** What an event concerns: its work order, customer, status, stage and occurrence. */
  type Occurrence = {
    event: string;
    subjectType: string;
    subjectId: string;
    workOrder: string;
    code: string;
    /** The work order's customer (the engine opens a work order for an account only). */
    account: string;
    status: string;
    stage: string | null;
    key: string;
  };
  /**
   * The occurrence's triggers: through the add-on each matching one sends (domain-communication's
   * `fire`, once per occurrence); without it each matching one opens a task to tell the customer.
   */
  const onOccurrence = (occurrence: Occurrence): void => {
    if (world.addons.messageSender !== undefined) {
      communication.fire({
        event: occurrence.event,
        subjectType: occurrence.subjectType,
        subjectId: occurrence.subjectId,
        status: occurrence.status,
        stage: occurrence.stage,
        eventKey: occurrence.key,
        data: dataOf({ type: WORK_ORDER_TYPE, id: occurrence.workOrder }),
        recipients: [recipientOf({ account: occurrence.account })],
      });
      return;
    }
    for (const trigger of communication.listTriggers({
      event: occurrence.event,
      active: true,
    }))
      if (
        (trigger.status === null || trigger.status === occurrence.status) &&
        (trigger.stage === null || trigger.stage === occurrence.stage)
      )
        addTask({
          title: world.texts.informCustomer
            .replace("{code}", occurrence.code)
            .replace("{template}", trigger.templateCode),
          kind: "messaging.inform",
          subjectType: WORK_ORDER_TYPE,
          subjectId: occurrence.workOrder,
          assignee: world.actor() ?? "system",
          due: world.today(),
        });
  };
  if (world.isModuleOn("messaging")) {
    world.engine.context.events.on(
      "workorder.work_order.transitioned",
      (raised) => {
        const event = raised as unknown as Extract<
          WorkOrderEvent,
          { type: "workorder.work_order.transitioned" }
        >;
        onOccurrence({
          event: event.type,
          subjectType: WORK_ORDER_TYPE,
          subjectId: event.workOrderId,
          workOrder: event.workOrderId,
          code: event.code,
          account: event.customerAccountId as string,
          status: event.to,
          stage: event.toStage,
          key: `${event.workOrderId}:${event.occurredAt}:${event.to}:${event.toStage ?? ""}`,
        });
      }
    );
    world.engine.context.events.on("parts.wait.changed", (raised) => {
      const wait = db
        .prepare(
          `SELECT p.id AS id, p.version AS version, p.status AS status,
             w.id AS work_order_id, w.customer_account_id AS account_id, w.code AS code
           FROM service_part_wait p
           JOIN workorder_line l ON l.id = p.work_order_line_id
           JOIN workorder_work_order w ON w.id = l.work_order_id
           WHERE p.id = ?`
        )
        .get((raised as unknown as { id: string }).id) as WaitEventRow;
      onOccurrence({
        event: "parts.wait.changed",
        subjectType: "service.part_wait",
        subjectId: wait.id,
        workOrder: wait.work_order_id,
        code: wait.code,
        account: wait.account_id,
        status: wait.status,
        stage: null,
        key: `${wait.id}:${String(wait.version)}`,
      });
    });
  }

  const handwritten = operationTable(world, "messaging", {
    "messaging.compose": operation({
      input: z.object({
        template: id,
        to: recipient,
        about: subject.optional(),
        data: z.record(z.string(), z.unknown()).optional(),
      }),
      run: ({ template, to, about, data }) => {
        if (!isLiveTemplate(template))
          notFound(world, "template", "templateNotFound");
        return communication.previewTemplate(
          template as never,
          dataOf(about, data),
          recipientOf(to)
        );
      },
    }),
    "messaging.send": operation({
      input: z.object({
        template: z.string().min(1),
        to: recipient,
        channels: z.array(z.enum(["sms", "whatsapp", "email"])).optional(),
        about: subject.optional(),
        data: z.record(z.string(), z.unknown()).optional(),
        key: z.string().min(1),
      }),
      write: true,
      run: ({ template, to, channels, about, data, key }) => {
        requireSender();
        return communication
          .send({
            templateCode: template,
            recipients: [recipientOf(to)],
            data: dataOf(about, data),
            ...(channels === undefined ? {} : { channels }),
            ...(about === undefined
              ? {}
              : { sourceType: about.type, sourceId: about.id }),
            idempotencyKey: key,
          })
          .map((outcome) =>
            outcome.status === "submitted"
              ? { id: outcome.send.id, status: outcome.messageStatus }
              : { id: null, status: "skipped", reason: outcome.reason }
          );
      },
    }),
    "messaging.outbox.list": operation({
      input: z.object({
        offset: z.number().int().min(0).optional(),
        limit: z.number().int().min(1).max(500).optional(),
      }),
      run: (query) => {
        requireSender();
        return communication.listOutbox(query);
      },
    }),
    "messaging.outbox.cancel": operation({
      input: z.object({ id, version }),
      write: true,
      run: ({ id: sendId, version: stored }) => {
        requireSender();
        communication.cancelMessage(sendId as never, stored);
        return {};
      },
    }),
    "messaging.task.create": operation({
      input: z.object({
        about: subject,
        kind: z.enum(TASK_KINDS),
        assignee: z.string().min(1),
        due: day,
        title: z.string().min(1).optional(),
      }),
      undo: "Görev eklendi",
      run: ({ about, kind, assignee, due, title }) =>
        addTask({
          title:
            title ??
            (
              TASK_KIND_OPTIONS.find((option) => option.value === kind) as {
                label: string;
              }
            ).label,
          kind,
          subjectType: about.type,
          subjectId: about.id,
          assignee,
          due,
        }),
    }),
    "messaging.task.complete": operation({
      input: z.object({ id, version, note: z.string().optional() }),
      undo: "Görev tamamlandı",
      run: ({ id: taskId, version: stored, note = "" }) => {
        const task = openTask(taskId);
        if (
          NOTE_REQUIRED_TASK_KINDS.includes(task.kind as string) &&
          note.trim() === ""
        )
          throw serviceError("INVALID", world.texts.taskNoteRequired, {
            fields: [{ field: "note", message: world.texts.taskNoteRequired }],
            details: { reason: "resultNoteRequired" },
          });
        tasks.completeTask(task.id, stored, note.trim());
        return {};
      },
    }),
  });

  return { ...templateOps, ...triggerOps, ...taskOps, ...handwritten };
};

export { messagingOperations };
