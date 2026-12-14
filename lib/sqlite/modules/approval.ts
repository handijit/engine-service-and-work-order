import { instantToZonedTime } from "@handijitcom/date";
import { CHANNELS, MODES } from "@handijitcom/domain-customer-approval";
import type { ApprovalRequest } from "@handijitcom/domain-customer-approval";
import {
  computeTotal,
  DEFER_URGENCIES,
  WORK_ORDER_TYPE,
} from "@handijitcom/domain-work-order";
import type { WorkOrder, WorkOrderLine } from "@handijitcom/domain-work-order";
import {
  APPROVAL_LIST_TEMPLATES,
  serviceError,
} from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import { notFound, SYSTEM_ACTOR } from "../world";
import type { ServiceWorld } from "../world";
import { angleLabels, imagesOf } from "./intake-data";

const id = z.string().min(1);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** A line's polymorphic type in a request (domain-work-order's line). */
const LINE_TYPE = "workorder.line";
/** A request's polymorphic type (a task's subject). */
const REQUEST_TYPE = "customerapproval.request";

/**
 * K-3: an answer is approved, rejected or deferred; a deferral needs its urgency and its day
 * (`partial` is not used by this engine: the schema refuses it).
 */
const decision = z
  .object({
    line: id,
    outcome: z.enum(["approved", "rejected", "deferred"]),
    urgency: z.enum(DEFER_URGENCIES).optional(),
    until: day.optional(),
    note: z.string().optional(),
  })
  .refine(
    (line) =>
      line.outcome !== "deferred" ||
      (line.urgency !== undefined && line.until !== undefined),
    { message: "Ertelenen iş için aciliyet ve tarih seçin.", path: ["until"] }
  );

/**
 * The approval module (`approval`, section 5.2): domain-customer-approval's request for chosen
 * lines of a work order with the six-digit code or without one, the answer line by line (the
 * work order's lines follow it in the same transaction), the queue, the withdrawal, the new
 * request, the evidence, the engine's rules over the package's (K-2: under the threshold the lines
 * are approved without a request, the reason in the work order's journal; K-3: a deferral carries
 * its urgency and day; K-4: one task for a request unanswered too long) and the `approval-list`
 * printout. Without the message add-on (wave 1) the code is answered once, for the screen and the
 * printed list.
 */
const approvalOperations = (world: ServiceWorld): ModuleOps => {
  const { approvals, workOrders, attachments, workflow } = world.services;
  const data = world.engine.context.data;
  const db = world.engine.context.db;

  const requiredOrder = (orderId: string): WorkOrder =>
    workOrders.getWorkOrder({ id: orderId }) ??
    notFound(world, "workOrder", "workOrderNotFound");
  const requiredRequest = (requestId: string): ApprovalRequest =>
    approvals.get(requestId as never) ??
    notFound(world, "request", "requestNotFound");
  /** A line's amount as the customer is quoted: its total with VAT. */
  const amountOf = (line: WorkOrderLine): number =>
    computeTotal([{ ...line, approvalStatus: "approved" }], "TRY").gross;
  /** Sets the approval of lines of an order, each at its current version. */
  const setLines = (
    orderId: string,
    decisions: readonly {
      line: string;
      status: "approved" | "rejected" | "deferred" | "pending";
      urgency?: (typeof DEFER_URGENCIES)[number] | undefined;
      until?: string | undefined;
    }[]
  ): void => {
    const lines = new Map(
      workOrders
        .listLines({ workOrderId: orderId })
        .map((line) => [line.id, line])
    );
    for (const { line, status, urgency, until } of decisions) {
      const current = lines.get(line) as WorkOrderLine;
      workOrders.setLineApproval({
        id: current.id,
        version: current.version,
        status,
        ...(urgency === undefined ? {} : { deferUrgency: urgency }),
        ...(until === undefined ? {} : { deferUntil: until }),
      });
    }
    world.registry.parts.sync?.(orderId);
  };
  /**
   * The work order follows its approval (the sector's stage "Onay bekliyor"): an order at work
   * waits while a request is open, and goes back to work once no line waits any more.
   */
  const follow = (orderId: string, to: "await_approval" | "resume"): void => {
    const order = requiredOrder(orderId);
    const isWaiting = workOrders
      .listLines({ workOrderId: orderId })
      .some((line) => line.approvalStatus === "pending");
    if (
      to === "await_approval"
        ? order.status !== "in_progress" || !isWaiting
        : order.status !== "awaiting_approval" || isWaiting
    )
      return;
    workflow.transition(world.actor() ?? SYSTEM_ACTOR, {
      subjectType: WORK_ORDER_TYPE,
      subjectId: orderId,
      transition: to,
      version: order.version,
    });
  };
  /**
   * Where a code goes when none is written (S27): the customer's mobile for a text or WhatsApp,
   * the e-mail for an e-mail. Without the message add-on nothing is sent; the code is shown and
   * printed, and the customer gives it back.
   */
  const recipientOf = (order: WorkOrder, channel: string): string | null => {
    const contact = db
      .prepare(
        `SELECT NULLIF(c.phone_e164, '') AS phone, NULLIF(c.email, '') AS email
         FROM party_account a JOIN party_contact c ON c.id = a.contact_id WHERE a.id = ?`
      )
      // The engine's orders have their customer (the record requires the account).
      .get(order.customerAccountId) as {
      phone: string | null;
      email: string | null;
    };
    return channel === "email" ? contact.email : contact.phone;
  };
  /** A request as the queue shows it: its work order and its customer. */
  const queueRow = (request: {
    id: string;
    createdAt: string;
    subject: { id: string };
    mode: string;
    channel: string;
    amount: number;
    expiresAt: string | null;
    status: string;
  }) => {
    const order = db
      .prepare(
        `SELECT w.code AS code, c.name AS customer FROM workorder_work_order w
           JOIN party_account a ON a.id = w.customer_account_id
           JOIN party_contact c ON c.id = a.contact_id WHERE w.id = ?`
      )
      // The engine asks only about its own work orders, whose customer every one has.
      .get(request.subject.id) as { code: string; customer: string };
    return {
      id: request.id,
      createdAt: request.createdAt,
      workOrder: { id: request.subject.id, code: order.code },
      customer: order.customer,
      mode: request.mode,
      channel: request.channel,
      amount: request.amount,
      expiresAt: request.expiresAt,
      status: request.status,
      waitingHours: Math.floor(
        (Date.parse(world.engine.context.now()) -
          Date.parse(request.createdAt)) /
          3_600_000
      ),
    };
  };

  if (world.isModuleOn("approval"))
    world.registry.tiles.push({
      id: "approval.waiting",
      module: "approval",
      place: "figure",
      order: 30,
      title: "Onay bekleyen",
      description: "Müşteri onayı bekleyen iş emirleri",
      restricted: "service.approval.read",
      kind: "value",
      source: `SELECT COUNT(DISTINCT l.work_order_id) AS count FROM workorder_line l
                 JOIN workorder_work_order w ON w.id = l.work_order_id
                WHERE l.deleted_at IS NULL AND w.deleted_at IS NULL AND l.approval_status = 'pending'`,
      columns: [{ key: "count", label: "İş emri", kind: "integer" }],
      link: "approvals",
    });
  /**
   * A request as people name it (audit N11): its work order's number, its place among the
   * order's requests and its day ("IE000041 · 2. istek · 14.12.2026"), never a piece of its id.
   */
  const requestName = (request: ApprovalRequest): string => {
    const all = approvals.list({
      subject: { type: WORK_ORDER_TYPE, id: request.subject.id },
      order: "asc",
      limit: 500,
    }).rows;
    const place = all.findIndex((row) => row.id === request.id) + 1;
    const day = instantToZonedTime(Date.parse(request.createdAt), {
      timeZone: world.timeZone,
    }).date;
    return [
      requiredOrder(request.subject.id).code,
      `${String(place)}. istek`,
      day.split("-").reverse().join("."),
    ].join(" · ");
  };
  if (world.isModuleOn("approval"))
    world.registry.outputs.set("approval-list", {
      code: "approval-list",
      module: "approval",
      layouts: APPROVAL_LIST_TEMPLATES,
      data: (requestId, company, params) => {
        const request = requiredRequest(requestId);
        const order = world.registry.subjects.get(WORK_ORDER_TYPE) as (
          orderId: string
        ) => Readonly<Record<string, unknown>>;
        return {
          ...order(request.subject.id),
          company,
          document: { title: "ONAY LİSTESİ", subtitle: requestName(request) },
          request: { amount: request.amount, expiresAt: request.expiresAt },
          lines: request.lines.map((line) => ({
            position: line.position,
            label: line.label,
            amount: line.amount,
          })),
          code: typeof params.code === "string" ? params.code : null,
          photos: imagesOf(
            params,
            ["approval", "diagnosis"],
            angleLabels(world.setting("intake.angles"))
          ),
        };
      },
    });

  return operationTable(world, "approval", {
    "approval.request": operation({
      input: z.object({
        workOrder: id,
        lines: z.array(id).min(1),
        mode: z.enum(MODES),
        channel: z.enum(CHANNELS),
        recipient: z.string().optional(),
        note: z.string().optional(),
      }),
      write: true,
      run: ({ workOrder, lines: chosen, mode, channel, recipient, note }) => {
        const order = requiredOrder(workOrder);
        const byId = new Map(
          workOrders
            .listLines({ workOrderId: order.id })
            .map((line) => [line.id, line])
        );
        const lines = chosen.map(
          (lineId) =>
            byId.get(lineId) ?? notFound(world, "lines", "lineNotFound")
        );
        const total = lines.reduce((sum, line) => sum + amountOf(line), 0);
        const threshold = Number(world.setting("approval.autoThreshold"));
        // K-2: under the threshold the lines are approved without asking.
        if (threshold > 0 && total < threshold) {
          setLines(
            order.id,
            lines.map((line) => ({
              line: line.id,
              status: "approved" as const,
            }))
          );
          data.journal.event({
            type: "service.approval.auto_approved",
            table: "workorder_work_order",
            rowId: order.id,
            data: { lines: chosen, total, threshold },
            reason: world.texts.autoApproved,
          });
          return {
            request: null,
            code: null,
            expiresAt: null,
            autoApproved: true,
          };
        }
        const to =
          recipient ?? (mode === "code" ? recipientOf(order, channel) : null);
        const made = approvals.request({
          subject: { type: WORK_ORDER_TYPE, id: order.id },
          party: {
            type: "party.account",
            id: order.customerAccountId as string,
          },
          mode,
          channel,
          ...(to === null ? {} : { recipient: to }),
          ...(note === undefined ? {} : { note }),
          lines: lines.map((line) => ({
            lineType: LINE_TYPE,
            lineId: line.id,
            label: line.description,
            amount: amountOf(line),
          })),
        });
        setLines(
          order.id,
          lines.map((line) => ({ line: line.id, status: "pending" as const }))
        );
        follow(order.id, "await_approval");
        return {
          request: made.request.id,
          code: made.code,
          expiresAt: made.request.expiresAt,
          recipient: made.request.recipient,
          autoApproved: false,
        };
      },
    }),
    "approval.answer": operation({
      input: z.object({
        request: id,
        code: z.string().optional(),
        responder: z.string().optional(),
        replyChannel: z.enum(CHANNELS),
        lines: z.array(decision).min(1),
        note: z.string().optional(),
      }),
      write: true,
      run: ({
        request: requestId,
        code,
        responder,
        replyChannel,
        lines,
        note,
      }) => {
        const request = requiredRequest(requestId);
        const answer = {
          replyChannel,
          ...(note === undefined ? {} : { note }),
          ...(responder === undefined ? {} : { responderName: responder }),
          lines: lines.map((line) => ({
            lineId: line.line,
            outcome: line.outcome,
            ...(line.note === undefined ? {} : { note: line.note }),
          })),
        };
        if (request.mode === "code") {
          // A wrong code is answered, not thrown: its attempt (and the lock) stays written.
          const outcome = approvals.recordCoded(request.id, {
            ...answer,
            code: code ?? "",
          });
          if (outcome.status === "wrong-code")
            return {
              status: "wrong-code",
              attemptsLeft: outcome.attemptsLeft,
              locked: outcome.locked,
              message: outcome.message,
            };
        } else
          approvals.recordCodeless(request.id, {
            ...answer,
            responderName: responder ?? "",
          });
        setLines(
          request.subject.id,
          lines.map((line) => ({
            line: line.line,
            status: line.outcome,
            urgency: line.urgency,
            until: line.until,
          }))
        );
        follow(request.subject.id, "resume");
        return { status: "recorded" };
      },
    }),
    "approval.queue": operation({
      input: z.object({
        status: z
          .enum([
            "pending",
            "answered",
            "locked",
            "expired",
            "withdrawn",
            "superseded",
          ])
          .optional(),
        workOrder: id.optional(),
        offset: z.number().int().min(0).optional(),
        limit: z.number().int().min(1).max(500).optional(),
      }),
      run: ({ status = "pending", workOrder, offset, limit }) => {
        const page = approvals.list({
          status,
          order: "asc",
          ...(workOrder === undefined
            ? {}
            : { subject: { type: WORK_ORDER_TYPE, id: workOrder } }),
          ...(offset === undefined ? {} : { offset }),
          ...(limit === undefined ? {} : { limit }),
        });
        return { rows: page.rows.map(queueRow), total: page.total };
      },
    }),
    "approval.get": operation({
      input: z.object({ id }),
      run: ({ id: requestId }) => requiredRequest(requestId),
    }),
    "approval.remind": operation({
      input: z.object({}).optional(),
      write: true,
      run: () => {
        const hours = Number(world.setting("approval.remindAfterHours"));
        const now = Date.parse(world.engine.context.now());
        const told = db.prepare(
          `SELECT 1 FROM reminder_task WHERE target_type = ? AND target_id = ?
             AND kind = 'approval.unanswered' AND deleted_at IS NULL`
        );
        const add = world.registry.tasks.add as NonNullable<
          typeof world.registry.tasks.add
        >;
        // K-4: one task per request unanswered for the hours set, to the one who asked.
        const opened = approvals
          .list({ status: "pending", order: "asc", limit: 500 })
          .rows.filter(
            (request) =>
              now - Date.parse(request.createdAt) >= hours * 3_600_000 &&
              told.get(REQUEST_TYPE, request.id) === undefined
          )
          .map((request) =>
            add({
              title: world.texts.approvalUnanswered.replace(
                "{code}",
                queueRow(request).workOrder.code
              ),
              kind: "approval.unanswered",
              subjectType: REQUEST_TYPE,
              subjectId: request.id,
              assignee: request.createdBy ?? "system",
              due: world.today(),
            })
          );
        return { opened: opened.length };
      },
    }),
    "approval.withdraw": operation({
      input: z.object({ id, reason: z.string().trim().min(1) }),
      write: true,
      run: ({ id: requestId, reason }) => {
        approvals.withdraw(requiredRequest(requestId).id, reason);
        return {};
      },
    }),
    "approval.reissue": operation({
      input: z.object({
        id,
        mode: z.enum(MODES).optional(),
        channel: z.enum(CHANNELS).optional(),
        recipient: z.string().optional(),
      }),
      write: true,
      run: ({ id: requestId, ...changes }) => {
        const made = approvals.reissue(
          requiredRequest(requestId).id,
          Object.fromEntries(
            Object.entries(changes).filter(([, value]) => value !== undefined)
          )
        );
        return {
          request: made.request.id,
          code: made.code,
          expiresAt: made.request.expiresAt,
        };
      },
    }),
    "approval.evidence.attach": operation({
      input: z
        .object({
          request: id,
          document: id.optional(),
          text: z.string().optional(),
        })
        .refine(
          (input) =>
            (input.document === undefined) !== (input.text === undefined)
        ),
      write: true,
      run: ({ request: requestId, document, text }) => {
        const request = requiredRequest(requestId);
        if (request.result === null)
          throw serviceError("WRONG_STATUS", world.texts.notAnswered, {
            details: { reason: "notAnswered", status: request.status },
          });
        if (document === undefined) {
          approvals.addEvidence(request.result.id, [
            { kind: "text", text: text as string },
          ]);
          return {};
        }
        const file =
          attachments.getDocument(document) ??
          notFound(world, "document", "documentNotFound");
        approvals.addEvidence(request.result.id, [
          {
            kind: "file",
            fileHash: file.current.hash,
            fileName: file.current.fileName,
            mediaType: file.current.mime,
          },
        ]);
        return {};
      },
    }),
  });
};

export { approvalOperations, REQUEST_TYPE };
