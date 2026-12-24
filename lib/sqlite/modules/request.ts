import { uniqueKey } from "@handijitcom/data";
import { normalizePhone } from "@handijitcom/tr";
import { createSequences, createStore } from "@handijitcom/data/sqlite";
import { OBJECT_ENTITY } from "@handijitcom/domain-asset";
import { checkGradeOverride } from "@handijitcom/domain-sla";
import type { PriorityScore } from "@handijitcom/domain-sla";
import { createSlaService } from "@handijitcom/domain-sla/sqlite";
import { WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";
import type { RecordServiceRow } from "@handijitcom/engine-kit";
import {
  OPEN_REQUEST_STATUSES,
  REQUEST,
  REQUEST_GRADE_ORDER,
  serviceError,
  triageFacts,
} from "@handijitcom/engine-service-and-work-order";
import type {
  PriorityRuleSpec,
  RequestGrade,
  ServiceRefusalCode,
  TriageField,
} from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import {
  allOf,
  inClause,
  readPage,
  searchClause,
} from "@handijitcom/engine-kit/sqlite";
import { SERVICE_TABLE } from "../schema";
import { pastDay, pastJobs } from "../past-jobs";
import { fieldOf } from "../values";
import { notFound } from "../world";
import type { ServiceWorld } from "../world";
import { SHOWN_GRADE_SQL } from "./request-today";

type RequestRaw = {
  id: string;
  version: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  code: string;
  code_key: string;
  received_at: string;
  account_id: string | null;
  caller_name: string;
  phone_e164: string;
  address: string;
  device: string;
  object_type: string | null;
  object_id: string | null;
  work_order_type_id: string | null;
  channel: string;
  description: string;
  triage_json: string;
  priority_grade_override: string | null;
  priority_override_reason: string;
  requested_window: string;
  status: string;
  callback_due_at: string | null;
  lost_reason: string;
  converted_type: string | null;
  converted_id: string | null;
};

type PriorityRaw = {
  request_id: string;
  score: number;
  grade: string;
  breakdown_json: string;
  computed_at: string;
};

/** A row of the queue (Çağrılar): the call, its caller and its priority. */
type QueueRow = {
  readonly id: string;
  readonly version: number;
  readonly code: string;
  readonly receivedAt: string;
  /** The day a call of a past day was entered on; null for one entered on its own. */
  readonly enteredOn: string | null;
  readonly callerName: string;
  readonly phone: string;
  readonly account: { readonly id: string; readonly name: string } | null;
  readonly address: string;
  readonly device: string;
  readonly object: { readonly id: string; readonly code: string } | null;
  readonly description: string;
  readonly window: string;
  readonly status: string;
  readonly grade: RequestGrade;
  readonly score: number;
  readonly isOverridden: boolean;
  readonly waitingHours: number;
  readonly callbackDueAt: string | null;
  readonly lostReason: string;
  readonly workOrder: { readonly id: string; readonly code: string } | null;
  /** The quote the call became (`request.quote`), its number once given. */
  readonly quote: {
    readonly id: string;
    readonly number: string | null;
  } | null;
};

/** A call's tab on the screen and the statuses it holds. */
const TABS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  new: ["new"],
  callback: ["callback"],
  awaiting_appointment: ["awaiting_appointment"],
  open: OPEN_REQUEST_STATUSES,
  all: [],
});

/** A refresh scores at most this many calls at once (domain-sla's batch limit). */
const BATCH = 1_000;

/** The waiting points change every hour: a stored score older than this is scored again. */
const STALE_MS = 60 * 60 * 1000;

const id = z.string().min(1);
const version = z.number().int().min(1);
const instant = z.iso.datetime({ offset: true });
const triage = z.record(z.string(), z.union([z.string(), z.boolean()]));
const window = z.enum(["", "morning", "noon", "evening"]);

/** The sequence a call's number comes from: `TL-000001` (section 3.1, the call's number). */
const REQUEST_SERIES = { key: "service.request", prefix: "TL-", width: 6 };

/** A quote (domain-commercial-document's document) a call became. */
const QUOTE_RECORD = "commercialdocument.document";

/**
 * The request module (`request`, section 5.2 request; ux/service-and-work-order.md "Çağrılar"): a
 * call is written by `request.create` (its number, the caller found by the phone, its triage) and
 * ordered by its priority: domain-sla's score of the program's rules over the call's facts (its
 * triage answers, its channel), one point an hour waited, at most 48; the grade from the score
 * unless a user set it with a reason. The scores are kept in `service_request_priority` (a
 * derived table): written with every change of a call and scored again when older than an hour
 * (the queue's read, the hourly job `request.refresh`). A call is called back, waits for an
 * appointment, is lost with its reason or becomes a service slip: its customer (the caller made
 * a customer when none is known), its device, its complaint and, for a field job, the
 * technician's plan.
 */
const requestOperations = (world: ServiceWorld, ops: ModuleOps): ModuleOps => {
  const { context } = world.engine;
  const db = context.db;
  const rows = createStore<RequestRaw & Record<string, unknown>>(
    context.data,
    SERVICE_TABLE.service_request
  );
  // A derived table: rebuilt from the calls and the rules, never journaled (section 3.1).
  const priorities = {
    get: (requestId: string): PriorityRaw | undefined =>
      db
        .prepare("SELECT * FROM service_request_priority WHERE request_id = ?")
        .get(requestId) as PriorityRaw | undefined,
    put: (row: PriorityRaw): void => {
      db.prepare(
        `INSERT INTO service_request_priority (request_id, score, grade, breakdown_json, computed_at)
           VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (request_id) DO UPDATE SET score = excluded.score, grade = excluded.grade,
           breakdown_json = excluded.breakdown_json, computed_at = excluded.computed_at`
      ).run(
        row.request_id,
        row.score,
        row.grade,
        row.breakdown_json,
        row.computed_at
      );
    },
  };
  const sla = createSlaService(context.data);
  const sequences = createSequences(context.data);

  /** Another module's channel: its row or value, its refusal thrown. */
  const call = <T>(channel: string, input?: unknown): T => {
    const answer = (
      ops[channel] as (input?: unknown) => Record<string, unknown>
    )(input);
    if (answer.ok !== true)
      throw serviceError(
        answer.code as ServiceRefusalCode,
        answer.message as string,
        {
          fields: answer.fields as { field: string; message: string }[],
          details: answer.details as never,
        }
      );
    return ("row" in answer ? answer.row : answer.value) as T;
  };

  if (world.isModuleOn("request"))
    // The program's rules over its triage (section 8 `priorityRules`), once per condition.
    sla.installPriorityRules(
      (
        world.setting("request.priorityRules") as unknown as PriorityRuleSpec[]
      ).map((rule) => ({ ...rule }))
    );

  const requiredRow = (rowId: string): RequestRaw =>
    rows.get(rowId) ?? notFound(world, "id", "requestNotFound");

  /** A call's facts for the rules: its triage answers and how it came. */
  const factsOf = (raw: RequestRaw): Record<string, string | boolean> => ({
    channel: raw.channel,
    ...triageFacts(
      JSON.parse(raw.triage_json) as Record<string, string | boolean>
    ),
  });

  const overrideOf = (raw: RequestRaw) =>
    raw.priority_grade_override === null
      ? null
      : {
          grade: raw.priority_grade_override as RequestGrade,
          reason: raw.priority_override_reason,
        };

  /** Writes a call's score (the derived row: replaced, never journaled as a business fact). */
  const keep = (
    requestId: string,
    priority: PriorityScore,
    at: string
  ): void => {
    priorities.put({
      request_id: requestId,
      score: priority.score,
      grade: priority.grade,
      breakdown_json: JSON.stringify(priority.breakdown),
      computed_at: at,
    });
  };

  /** Scores calls again now. */
  const score = (raws: readonly RequestRaw[]): void => {
    const at = world.moment();
    for (let start = 0; start < raws.length; start += BATCH) {
      const batch = raws.slice(start, start + BATCH);
      for (const { key, priority } of sla.scorePriorities(
        batch.map((raw) => ({
          key: raw.id,
          facts: factsOf(raw),
          receivedAt: raw.received_at,
          override: overrideOf(raw),
          at,
        }))
      ))
        keep(key, priority, at);
    }
  };

  /** Scores the open calls whose score is older than an hour (or missing). */
  const refresh = (): number => {
    const stale = new Date(Date.parse(world.moment()) - STALE_MS).toISOString();
    const due = rows.list({
      where: `status IN (${OPEN_REQUEST_STATUSES.map(() => "?").join(", ")}) AND id NOT IN (
          SELECT request_id FROM service_request_priority WHERE computed_at > ?)`,
      params: [...OPEN_REQUEST_STATUSES, stale] as never,
      orderBy: "received_at, id",
    });
    score(due);
    return due.length;
  };

  const nameOf = (accountId: string): string =>
    (
      db
        .prepare(
          "SELECT c.name AS name FROM party_account a JOIN party_contact c ON c.id = a.contact_id WHERE a.id = ?"
        )
        .get(accountId) as { name: string }
    ).name;

  const objectCodeOf = (objectId: string): string =>
    (
      db
        .prepare("SELECT code FROM asset_object WHERE id = ?")
        .get(objectId) as {
        code: string;
      }
    ).code;

  const workOrderOf = (
    raw: RequestRaw
  ): { readonly id: string; readonly code: string } | null =>
    raw.converted_type === WORK_ORDER_TYPE && raw.converted_id !== null
      ? {
          id: raw.converted_id,
          code: (
            db
              .prepare("SELECT code FROM workorder_work_order WHERE id = ?")
              .get(raw.converted_id) as { code: string }
          ).code,
        }
      : null;

  const quoteOf = (
    raw: RequestRaw
  ): { readonly id: string; readonly number: string | null } | null =>
    raw.converted_type === QUOTE_RECORD && raw.converted_id !== null
      ? {
          id: raw.converted_id,
          number: (
            db
              .prepare(
                "SELECT number FROM commercialdocument_document WHERE id = ?"
              )
              .get(raw.converted_id) as { number: string | null }
          ).number,
        }
      : null;

  /** A call as the screens show it, with its stored score. */
  const shown = (raw: RequestRaw): QueueRow => {
    const priority = priorities.get(raw.id);
    const breakdown =
      priority === undefined
        ? { waitingHours: 0 }
        : (JSON.parse(priority.breakdown_json) as { waitingHours: number });
    return {
      id: raw.id,
      version: raw.version,
      code: raw.code,
      receivedAt: raw.received_at,
      callerName: raw.caller_name,
      phone: raw.phone_e164,
      account:
        raw.account_id === null
          ? null
          : { id: raw.account_id, name: nameOf(raw.account_id) },
      address: raw.address,
      device: raw.device,
      object:
        raw.object_id === null
          ? null
          : { id: raw.object_id, code: objectCodeOf(raw.object_id) },
      description: raw.description,
      window: raw.requested_window,
      status: raw.status,
      grade: (raw.priority_grade_override ??
        priority?.grade ??
        "normal") as RequestGrade,
      score: priority?.score ?? 0,
      isOverridden: raw.priority_grade_override !== null,
      waitingHours: breakdown.waitingHours,
      callbackDueAt: raw.callback_due_at,
      lostReason: raw.lost_reason,
      workOrder: workOrderOf(raw),
      quote: quoteOf(raw),
      enteredOn: past.enteredOn("request_id", raw.id),
    };
  };

  const past = pastJobs(world);

  /** A call that is still to be handled, else the refusal (a converted or lost call stays). */
  const openRow = (rowId: string, stored: number): RequestRaw => {
    const raw = requiredRow(rowId);
    if (!(OPEN_REQUEST_STATUSES as readonly string[]).includes(raw.status))
      throw serviceError("WRONG_STATUS", world.texts.requestClosed, {
        details: { reason: "requestClosed" },
      });
    if (raw.version !== stored)
      throw serviceError("CONFLICT", world.texts.requestChanged, {
        details: { reason: "requestChanged" },
      });
    return raw;
  };

  /** The phone in E.164, or the field's refusal. */
  const phoneOf = (phone: string): string => {
    const normalized = normalizePhone(phone);
    if (normalized === undefined)
      throw serviceError("INVALID", world.texts.phoneUnreadable, {
        fields: [{ field: "phone", message: world.texts.phoneUnreadable }],
        details: { reason: "phoneUnreadable" },
      });
    return normalized;
  };

  /** The customer a phone belongs to: the one account it names, else none. */
  const accountByPhone = (phone: string): string | null => {
    const found = world.services.party.contacts
      .findByPhone(phone)
      .map(
        ({ contact }) =>
          (
            db
              .prepare(
                "SELECT id FROM party_account WHERE contact_id = ? AND deleted_at IS NULL"
              )
              .get(contact.id) as { id: string } | undefined
          )?.id
      )
      .filter((account): account is string => account !== undefined);
    return new Set(found).size === 1 ? (found[0] as string) : null;
  };

  const requestOps = world.bridge(REQUEST as never, {
    list: ({ search, filters, offset, limit }) => {
      const page = readPage<{ id: string }>(db, {
        select: "id",
        from: "service_request",
        where: allOf([
          { sql: "deleted_at IS NULL", params: [] },
          searchClause("search", search),
          inClause("status", filters.status),
        ]),
        orderBy: "received_at DESC, id",
        offset,
        limit,
      });
      return {
        rows: page.rows.map((row) => recordRow(requiredRow(row.id))),
        total: page.total,
      };
    },
    get: (rowId) => {
      const raw = rows.get(rowId);
      return raw === undefined ? null : recordRow(raw);
    },
    // A call is made by `request.create`; the record changes what the caller said.
    save: ({ values, version: stored }, previous) => {
      if (previous === null)
        throw serviceError("INVALID", world.texts.requestFromCall, {
          details: { reason: "requestFromCall" },
        });
      const raw = openRow(previous.id, stored as number);
      const field = fieldOf(values, previous);
      const phone = field("phone") as string | null;
      const object = field("object") as string | null;
      const saved = rows.update(raw.id, raw.version, {
        account_id: field("account") as string | null,
        caller_name: field("caller_name") as string,
        phone_e164: phone === null || phone === "" ? "" : phoneOf(phone),
        address: (field("address") as string | null) ?? "",
        device: (field("device") as string | null) ?? "",
        object_type: object === null ? null : OBJECT_ENTITY,
        object_id: object,
        description: field("description") as string,
        channel: field("channel") as string,
        requested_window: (field("requested_window") as string | null) ?? "",
      });
      score([saved]);
      return saved.id;
    },
    remove: ({ id: rowId, version: stored }) => {
      rows.remove(rowId, stored);
    },
    restore: ({ id: rowId, version: stored }) =>
      recordRow(rows.restore(rowId, stored)),
  });

  /** A call as the record shows it. */
  function recordRow(raw: RequestRaw): RecordServiceRow {
    return {
      id: raw.id,
      version: raw.version,
      created_at: raw.created_at,
      updated_at: raw.updated_at,
      deleted_at: raw.deleted_at,
      code: raw.code,
      received_at: raw.received_at,
      account: raw.account_id,
      caller_name: raw.caller_name,
      phone: raw.phone_e164 === "" ? null : raw.phone_e164,
      address: raw.address,
      device: raw.device,
      object: raw.object_id,
      description: raw.description,
      channel: raw.channel,
      requested_window:
        raw.requested_window === "" ? null : raw.requested_window,
      status: raw.status,
      callback_due_at: raw.callback_due_at,
      lost_reason: raw.lost_reason,
    };
  }

  /** The customer of a call: its own, else a new customer from the caller. */
  const customerOf = (raw: RequestRaw): string => {
    if (raw.account_id !== null) return raw.account_id;
    const account = call<{ id: string }>("party.account:save", {
      name: raw.caller_name,
      kind: "individual",
      ...(raw.phone_e164 === "" ? {} : { phone: raw.phone_e164 }),
    }).id;
    return account;
  };

  /** The call's work order; the call is its origin (section 4.2 İş emri, "talep (köken)"). */
  const openOrder = (
    raw: RequestRaw,
    type: string,
    account: string
  ): { readonly id: string; readonly code: string } => {
    const order = call<{ id: string; code: string }>(
      "workorder.work-order:save",
      {
        type,
        account,
        ...(raw.object_id === null ? {} : { object: raw.object_id }),
        complaint: [raw.device, raw.description]
          .filter((part) => part !== "")
          .join(" · "),
      }
    );
    db.prepare(
      "UPDATE workorder_work_order SET origin_type = ?, origin_id = ? WHERE id = ?"
    ).run("service.request", raw.id, order.id);
    return order;
  };
  /** The call is handled: it became this work order. */
  const turnInto = (
    raw: RequestRaw,
    type: string,
    account: string,
    order: string
  ): RequestRaw =>
    rows.update(raw.id, raw.version, {
      account_id: account,
      status: "converted",
      work_order_type_id: type,
      converted_type: WORK_ORDER_TYPE,
      converted_id: order,
      callback_due_at: null,
    });

  return Object.assign(
    {},
    requestOps,
    operationTable(world, "request", {
      "request.create": operation({
        input: z.object({
          phone: z.string().trim().default(""),
          name: z.string().trim().min(1).max(200),
          account: id.optional(),
          address: z.string().trim().max(500).default(""),
          device: z.string().trim().max(200).default(""),
          object: id.optional(),
          description: z.string().trim().min(1).max(2000),
          channel: z
            .enum(["phone", "walk_in", "message", "email", "field", "other"])
            .default("phone"),
          triage: triage.default({}),
          window: window.default(""),
          // A call of a past day ("Çağrı tarihi") and, when its job is over, the day it was
          // completed with its work type: the call is saved with its finished work order.
          receivedOn: pastDay.optional(),
          deliveredOn: pastDay.optional(),
          type: id.optional(),
        }),
        undo: "Çağrı kaydedildi",
        run: (input) => {
          const cameAt = world.moment();
          const days = past.daysOf(input);
          if (days.deliveredOn !== null && input.type === undefined)
            throw serviceError("INVALID", world.texts.workTypeRequired, {
              fields: [
                { field: "type", message: world.texts.workTypeRequired },
              ],
              details: { reason: "workTypeRequired" },
            });
          const today = world.today();
          const phone = input.phone === "" ? "" : phoneOf(input.phone);
          const account =
            input.account ?? (phone === "" ? null : accountByPhone(phone));
          // A known customer's only device is the call's (its job, its measurements, its
          // history); with several, the call names it in words and the job takes it later.
          const owned =
            account === null
              ? []
              : (db
                  .prepare(
                    `SELECT o.id AS id FROM asset_object o
                      WHERE o.deleted_at IS NULL AND (SELECT s.party_id FROM asset_ownership s
                        WHERE s.object_id = o.id AND s.role = 'owner' AND s.deleted_at IS NULL
                          AND s.to_date IS NULL ORDER BY s.from_date DESC LIMIT 1) = ?`
                  )
                  .all(account) as { id: string }[]);
          const object =
            input.object ??
            (owned.length === 1 ? (owned[0] as { id: string }).id : undefined);
          const number = sequences.next(REQUEST_SERIES.key, {
            prefix: REQUEST_SERIES.prefix,
            width: REQUEST_SERIES.width,
            node: false,
          });
          const saved = rows.insert({
            code: number.text,
            code_key: uniqueKey(number.text),
            received_at:
              days.receivedOn === today
                ? cameAt
                : world.onDay(
                    days.receivedOn,
                    "09:00",
                    { isDelivered: false },
                    world.moment
                  ),
            account_id: account,
            contact_id: null,
            caller_name: input.name,
            phone_e164: phone,
            location_id: null,
            address: input.address,
            device: input.device,
            object_type: object === undefined ? null : OBJECT_ENTITY,
            object_id: object ?? null,

            work_order_type_id: null,
            channel: input.channel,
            source: "",
            related_type: null,
            related_id: null,
            description: input.description,
            triage_json: JSON.stringify(input.triage),
            priority_grade_override: null,
            priority_override_reason: "",
            requested_window: input.window,
            status: "new",
            assignee_user_id: null,
            callback_due_at: null,
            lost_reason: "",
            converted_type: null,
            converted_id: null,
          });
          if (days.receivedOn !== today)
            past.note({ request_id: saved.id }, days.receivedOn);
          score([saved]);
          world.emit({ type: "service.request.created", id: saved.id });
          if (days.deliveredOn === null)
            return { id: saved.id, code: saved.code, workOrder: null };
          // The customer is made (or read) as of today, before the work of the past day.
          const type = input.type as string;
          const customer = customerOf(saved);
          const order = past.enter(days, () =>
            openOrder(saved, type, customer)
          );
          turnInto(saved, type, customer, order.id);
          return { id: saved.id, code: saved.code, workOrder: order.id };
        },
      }),
      "request.queue": operation({
        input: z
          .object({
            tab: z.enum([
              "new",
              "callback",
              "awaiting_appointment",
              "open",
              "all",
            ]),
            search: z.string().default(""),
            /** The calls of one grade, as shown (the user's, else the score's). */
            grade: z.enum(REQUEST_GRADE_ORDER).optional(),
            offset: z.number().int().min(0).default(0),
            limit: z.number().int().min(1).max(1000).default(100),
          })
          .default({ tab: "open", search: "", offset: 0, limit: 100 }),
        run: ({ tab, search, grade, offset, limit }) => {
          const where = (statuses: readonly string[]) =>
            allOf([
              { sql: "r.deleted_at IS NULL", params: [] },
              searchClause("r.search", search),
              inClause("r.status", statuses),
            ]);
          // The grade shown (the user's, else the score's) in the queue's order, then the score,
          // then the earlier call; a closed call after the open ones, the newest first.
          const rank = `CASE ${SHOWN_GRADE_SQL} ${REQUEST_GRADE_ORDER.map(
            (grade, index) => `WHEN '${grade}' THEN ${String(index)}`
          ).join(" ")} END`;
          const open = `r.status IN (${OPEN_REQUEST_STATUSES.map((status) => `'${status}'`).join(", ")})`;
          const page = readPage<{ id: string }>(db, {
            select: "r.id AS id",
            from: "service_request r LEFT JOIN service_request_priority p ON p.request_id = r.id",
            where: allOf([
              where(TABS[tab] as readonly string[]),
              grade === undefined
                ? { sql: "", params: [] }
                : { sql: `${SHOWN_GRADE_SQL} = ?`, params: [grade] },
            ]),
            orderBy: `CASE WHEN ${open} THEN 0 ELSE 1 END, CASE WHEN ${open} THEN ${rank} END, CASE WHEN ${open} THEN -coalesce(p.score, 0) END, CASE WHEN ${open} THEN r.received_at END, r.received_at DESC, r.id`,
            offset,
            limit,
          });
          const counts = Object.fromEntries(
            Object.entries(TABS).map(([key, statuses]) => [
              key,
              (
                db
                  .prepare(
                    `SELECT COUNT(*) AS n FROM service_request r WHERE ${where(statuses).sql}`
                  )
                  .get(...(where(statuses).params as never[])) as { n: number }
              ).n,
            ])
          );
          return {
            rows: page.rows.map((row) => shown(requiredRow(row.id))),
            total: page.total,
            counts,
          };
        },
      }),
      "request.refresh": operation({
        input: z.object({}).optional(),
        write: true,
        run: () => ({ scored: refresh() }),
      }),
      "request.get": operation({
        input: z.object({ id }),
        run: ({ id: rowId }) => shown(requiredRow(rowId)),
      }),
      "request.priority.explain": operation({
        input: z.object({ id }),
        run: ({ id: rowId }) => {
          const raw = requiredRow(rowId);
          const priority = sla.scorePriority({
            facts: factsOf(raw),
            receivedAt: raw.received_at,
            override: overrideOf(raw),
            at: world.moment(),
          });
          return {
            score: priority.score,
            grade: priority.grade,
            computedGrade: priority.computedGrade,
            isOverridden: priority.overridden,
            overrideReason: priority.overrideReason,
            rules: priority.breakdown.rules.map((rule) => ({
              description: rule.description,
              points: rule.points,
            })),
            waitingHours: priority.breakdown.waitingHours,
            waitingPoints: priority.breakdown.waitingPoints,
          };
        },
      }),
      "request.priority.override": operation({
        input: z.object({
          id,
          version,
          grade: z.enum(["urgent", "high", "normal", "low"]).nullable(),
          reason: z.string().default(""),
        }),
        undo: "Çağrının önceliği değişti",
        run: ({ id: rowId, version: stored, grade, reason }) => {
          const raw = openRow(rowId, stored);
          const checked =
            grade === null ? null : checkGradeOverride({ grade, reason });
          const saved = rows.update(raw.id, raw.version, {
            priority_grade_override: checked?.grade ?? null,
            priority_override_reason: checked?.reason ?? "",
          });
          score([saved]);
          return { version: saved.version };
        },
      }),
      "request.callback.add": operation({
        input: z.object({ id, version, dueAt: instant }),
        undo: "Geri aranacak",
        run: ({ id: rowId, version: stored, dueAt }) => {
          const raw = openRow(rowId, stored);
          return {
            version: rows.update(raw.id, raw.version, {
              status: "callback",
              callback_due_at: new Date(dueAt).toISOString(),
            }).version,
          };
        },
      }),
      "request.awaitAppointment": operation({
        input: z.object({ id, version }),
        undo: "Randevu bekliyor",
        run: ({ id: rowId, version: stored }) => {
          const raw = openRow(rowId, stored);
          return {
            version: rows.update(raw.id, raw.version, {
              status: "awaiting_appointment",
              callback_due_at: null,
            }).version,
          };
        },
      }),
      "request.markLost": operation({
        input: z.object({
          id,
          version,
          reason: z.string().trim().min(1).max(500),
        }),
        undo: "Çağrı kaybedildi",
        run: ({ id: rowId, version: stored, reason }) => {
          const raw = openRow(rowId, stored);
          return {
            version: rows.update(raw.id, raw.version, {
              status: "lost",
              lost_reason: reason,
              callback_due_at: null,
            }).version,
          };
        },
      }),
      "request.convert": operation({
        input: z.object({
          id,
          version,
          type: id,
          plan: z
            .object({
              resource: id,
              startsAt: z
                .string()
                .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/),
              durationMin: z
                .number()
                .int()
                .min(15)
                .max(24 * 60),
            })
            .optional(),
        }),
        undo: "Çağrı servis fişine döndü",
        run: ({ id: rowId, version: stored, type, plan }) => {
          const raw = openRow(rowId, stored);
          const account = customerOf(raw);
          const order = openOrder(raw, type, account);
          const planned =
            plan === undefined
              ? null
              : (
                  world.registry.planning.assign as NonNullable<
                    typeof world.registry.planning.assign
                  >
                )({
                  workOrder: order.id,
                  resources: [plan.resource],
                  startsAt: plan.startsAt,
                  durationMin: plan.durationMin,
                });
          const saved = turnInto(raw, type, account, order.id);
          return {
            version: saved.version,
            workOrder: { id: order.id, code: order.code },
            plan: planned,
          };
        },
      }),
      // A call that asks for a price first (a klima montajı, a replacement): its quote, the
      // call's customer (made from the caller when new) and what was said as its subject.
      "request.quote": operation({
        input: z.object({ id, version }),
        undo: "Çağrı teklife döndü",
        run: ({ id: rowId, version: stored }) => {
          const raw = openRow(rowId, stored);
          const account = customerOf(raw);
          const quote = call<{ id: string }>("sales.quote.create", {
            account,
            subject: [raw.device, raw.description]
              .filter((part) => part !== "")
              .join(" · "),
            request: raw.id,
          });
          const saved = rows.update(raw.id, raw.version, {
            account_id: account,
            status: "converted",
            converted_type: QUOTE_RECORD,
            converted_id: quote.id,
            callback_due_at: null,
          });
          return { version: saved.version, quote: quote.id };
        },
      }),
      "request.triage": operation({
        input: z.object({}).optional(),
        run: () => world.setting("request.triage") as unknown as TriageField[],
      }),
    })
  );
};

export { requestOperations };
