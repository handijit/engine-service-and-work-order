import { PARTY_RECORD_TYPES } from "@handijitcom/domain-party";
import { newId } from "@handijitcom/data";
import type {
  RecipientInput,
  Template,
} from "@handijitcom/domain-communication";
import type { Task } from "@handijitcom/domain-reminder";
import type { RecordServiceRow } from "@handijitcom/engine-kit";
import {
  MESSAGE_TEMPLATE,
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

/**
 * The messaging module (`messaging`), M1: templates (a ready text the user copies or prints
 * without the message add-on, `messaging.compose`), sending and the outbox only through the
 * add-on's `MessageSender` (none in wave 1: `NOT_ENTITLED`), and tasks (domain-reminder). The
 * triggers come with M4 (FAZ4 section 2).
 */
const messagingOperations = (world: ServiceWorld): ModuleOps => {
  const { communication, reminders } = world.services;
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
  /**
   * A new open task. TODO(package): domain-reminder's task service answers with promises, which
   * the data process cannot wait for; its synchronous store writes the task here, the kind's
   * result-note rule (E17) checked by `messaging.task.complete`.
   */
  const addTask = (fields: TaskFields): string => {
    const taskId = newId();
    reminders.apply({
      tasks: [
        {
          op: "insert",
          id: taskId as never,
          values: {
            title: fields.title,
            description: "",
            kind: fields.kind,
            target: { type: fields.subjectType, id: fields.subjectId },
            assigneeUserId: fields.assignee,
            dueDate: fields.due,
            status: "open",
            resultNote: "",
            closedAt: null,
            createdBy: world.actor(),
          },
        },
      ],
    });
    return taskId;
  };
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
      reminders.apply({
        tasks: [
          {
            op: "update",
            id: previous.id as never,
            version: stored as number,
            patch: {
              title: fields.title,
              kind: fields.kind,
              target: { type: fields.subjectType, id: fields.subjectId },
              assigneeUserId: fields.assignee,
              dueDate: fields.due,
            },
          },
        ],
      });
      return previous.id;
    },
    remove: ({ id: taskId, version: stored }) => {
      reminders.apply({
        tasks: [{ op: "remove", id: taskId as never, version: stored }],
      });
    },
  });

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
        reminders.apply({
          tasks: [
            {
              op: "update",
              id: task.id,
              version: stored,
              patch: {
                status: "done",
                resultNote: note.trim(),
                closedAt: world.engine.context.now(),
              },
            },
          ],
        });
        return {};
      },
    }),
  });

  return { ...templateOps, ...taskOps, ...handwritten };
};

export { messagingOperations };
