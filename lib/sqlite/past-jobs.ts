import { instantToZonedTime } from "@handijitcom/date";
import { createStore } from "@handijitcom/data/sqlite";
import { WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";
import type { WorkOrder } from "@handijitcom/domain-work-order";
import { serviceError } from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { SERVICE_TABLE } from "./schema";
import { SYSTEM_ACTOR } from "./world";
import type { ServiceWorld } from "./world";

/** A job, a call or a kept set entered after its day (`service_past_job`). */
type PastJobRow = {
  readonly id: string;
  readonly version: number;
  readonly work_order_id: string | null;
  readonly request_id: string | null;
  readonly item_id: string | null;
  readonly received_on: string;
  readonly delivered_on: string | null;
  readonly created_at: string;
};

/** When a past day's work is told to have happened, in the company's time. */
const RECEIVED_AT = "09:00";
const DELIVERED_AT = "18:00";

/** The days of a job written after its day; today, and not over, when they are not given. */
type JobDays = {
  readonly receivedOn: string;
  readonly deliveredOn: string | null;
};

/** A past day as an operation takes it. */
const pastDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

type PastJobs = {
  /** The days as given, or the refusal of the one that cannot be: ahead of today, out of order. */
  readonly daysOf: (given: {
    readonly receivedOn?: string | undefined;
    readonly deliveredOn?: string | undefined;
  }) => JobDays;
  /** Keeps that a call or a kept set was entered after its day. */
  readonly note: (
    record: { readonly request_id: string } | { readonly item_id: string },
    receivedOn: string
  ) => void;
  /** The day a call or a kept set was entered on, or null for one entered on its own day. */
  readonly enteredOn: (
    column: "request_id" | "item_id",
    recordId: string
  ) => string | null;
  /** The job's row, or null for one entered on its own day. */
  readonly of: (orderId: string) => PastJobRow | null;
  /**
   * Opens a job of a past day (`open` runs on that day) and, when it was handed over, completes and
   * delivers it on its delivery day: its stock leaves, its maintenance and its support period
   * count from there; nothing is proposed, sent or reminded.
   */
  readonly enter: <T extends { readonly id: string }>(
    days: JobDays,
    open: () => T
  ) => T;
  /**
   * Runs a change of an order. A past job already handed over is locked like any delivered one, but
   * its lines are written after it was entered: the change is made on its delivery day and the order
   * is delivered again within the same transaction.
   */
  readonly change: <T>(orderId: string, work: () => T) => T;
};

/** The jobs entered after their day (ux/oto-servis.md 1.5, "Kabul tarihi"). */
const pastJobs = (world: ServiceWorld): PastJobs => {
  const { workOrders, workflow } = world.services;
  const store = createStore<PastJobRow>(
    world.engine.context.data,
    SERVICE_TABLE.service_past_job
  );
  const rowOf = (
    column: "work_order_id" | "request_id" | "item_id",
    recordId: string
  ): PastJobRow | null =>
    store.list({ where: `${column} = ?`, params: [recordId] })[0] ?? null;
  const of = (orderId: string): PastJobRow | null =>
    rowOf("work_order_id", orderId);
  const none = { work_order_id: null, request_id: null, item_id: null };
  const order = (orderId: string): WorkOrder =>
    workOrders.getWorkOrder({ id: orderId }) as WorkOrder;
  const step = (orderId: string, transition: string): void => {
    workflow.transition(world.actor() ?? SYSTEM_ACTOR, {
      subjectType: WORK_ORDER_TYPE,
      subjectId: orderId,
      transition,
      version: order(orderId).version,
      reason: world.texts.pastJob,
    });
  };
  /** Hands the order over: a past job's lines need no answer of the customer any more. */
  const deliver = (orderId: string): void => {
    for (const line of workOrders.listLines({ workOrderId: orderId as never }))
      if (line.approvalStatus === "pending")
        workOrders.setLineApproval({
          id: line.id,
          version: line.version,
          status: "approved",
        });
    step(orderId, "complete");
    step(orderId, "deliver");
  };
  const refuseDay = (
    field: "receivedOn" | "deliveredOn",
    reason: "pastDayAhead" | "pastDeliveredOn"
  ): never => {
    throw serviceError("INVALID", world.texts[reason], {
      fields: [{ field, message: world.texts[reason] }],
      details: { reason },
    });
  };
  return {
    of,
    note: (record, receivedOn) => {
      store.insert({
        ...none,
        ...record,
        received_on: receivedOn,
        delivered_on: null,
      });
    },
    enteredOn: (column, recordId) => {
      const row = rowOf(column, recordId);
      return row === null
        ? null
        : instantToZonedTime(Date.parse(row.created_at), {
            timeZone: world.timeZone,
          }).date;
    },
    daysOf: (given) => {
      const today = world.today();
      const receivedOn = given.receivedOn ?? today;
      const deliveredOn = given.deliveredOn ?? null;
      if (receivedOn > today) refuseDay("receivedOn", "pastDayAhead");
      if (
        deliveredOn !== null &&
        (receivedOn === today ||
          deliveredOn < receivedOn ||
          deliveredOn > today)
      )
        refuseDay("deliveredOn", "pastDeliveredOn");
      return { receivedOn, deliveredOn };
    },
    enter: ({ receivedOn, deliveredOn }, open) => {
      const past = { isDelivered: deliveredOn !== null };
      const opened = world.onDay(receivedOn, RECEIVED_AT, past, () => {
        const made = open();
        if (deliveredOn !== null) step(made.id, "start");
        return made;
      });
      store.insert({
        ...none,
        work_order_id: opened.id,
        received_on: receivedOn,
        delivered_on: deliveredOn,
      });
      if (deliveredOn !== null)
        world.onDay(deliveredOn, DELIVERED_AT, past, () => {
          deliver(opened.id);
        });
      return opened;
    },
    change: (orderId, work) => {
      const deliveredOn = of(orderId)?.delivered_on ?? null;
      if (deliveredOn === null || order(orderId).status !== "delivered")
        return work();
      if (world.registry.invoices.has?.(orderId) === true)
        throw serviceError("WRONG_STATUS", world.texts.pastJobInvoiced, {
          details: { reason: "invoiced" },
        });
      return world.onDay(
        deliveredOn,
        DELIVERED_AT,
        { isDelivered: true },
        () => {
          step(orderId, "reopen");
          const done = work();
          deliver(orderId);
          return done;
        }
      );
    },
  };
};

export type { PastJobRow, PastJobs };
export { pastDay, pastJobs };
