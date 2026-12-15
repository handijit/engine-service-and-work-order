import { createStore } from "@handijitcom/data/sqlite";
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
/** Where a complaint comes from; `low_score` (a satisfaction score's, before 7.0) is gone. */
const SOURCES = ["call", "walk_in", "message"] as const;

/**
 * The complaints module (`feedback` by its frozen name, section 5.2): a complaint
 * (`service_complaint`) opens its task to the one responsible and closes only with its resolution,
 * which closes the task with the same note. There is no satisfaction call or score (7.0, the
 * owner's decision of 15 Dec 2026).
 */
const feedbackOperations = (world: ServiceWorld): ModuleOps => {
  const { party } = world.services;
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

  if (world.isModuleOn("feedback"))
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

  const handwritten = operationTable(world, "feedback", {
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
