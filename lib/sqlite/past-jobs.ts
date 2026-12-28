import { instantToZonedTime } from "@handijitcom/date";
import { createStore } from "@handijitcom/data/sqlite";
import type { WorkOrder } from "@handijitcom/domain-work-order";
import { serviceError } from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { orderFlow } from "./order-flow";
import { SERVICE_TABLE } from "./schema";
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
  /**
   * The day a step taken now is told on: today, but the delivery day of a past job entered today,
   * which nobody was told of yet.
   */
  readonly bookedOn: (orderId: string) => string;
  /** Runs the cancel of an order, told on `bookedOn`. */
  readonly cancelling: (orderId: string, work: () => void) => void;
};

/** The jobs entered after their day (ux/oto-servis.md 1.5, "Kabul tarihi"). */
const pastJobs = (world: ServiceWorld): PastJobs => {
  const { workOrders } = world.services;
  const flow = orderFlow(world);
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
  const dayOf = (instant: string): string =>
    instantToZonedTime(Date.parse(instant), { timeZone: world.timeZone }).date;
  /** Hands the order over on its day. */
  const deliver = (orderId: string): void => {
    flow.finish(orderId, world.texts.pastJob);
    flow.step(orderId, "deliver", world.texts.pastJob);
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
  /** The delivery day of a past job entered today, else null. */
  const untoldDay = (orderId: string): string | null => {
    const row = of(orderId);
    return row === null ||
      dayOf(row.created_at) < dayOf(world.engine.context.now())
      ? null
      : row.delivered_on;
  };
  return {
    of,
    bookedOn: (orderId) => untoldDay(orderId) ?? world.today(),
    cancelling: (orderId, work) => {
      const day = untoldDay(orderId);
      if (day === null) work();
      else world.onDay(day, DELIVERED_AT, { isDelivered: true }, work);
    },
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
      return row === null ? null : dayOf(row.created_at);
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
      const opened = world.onDay(receivedOn, RECEIVED_AT, past, open);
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
      const row = of(orderId);
      const deliveredOn = row?.delivered_on ?? null;
      if (
        row === null ||
        deliveredOn === null ||
        order(orderId).status !== "delivered"
      )
        return work();
      if (world.registry.invoices.has?.(orderId) === true)
        throw serviceError("WRONG_STATUS", world.texts.pastJobInvoiced, {
          details: { reason: "invoiced" },
        });
      return world.onDay(
        deliveredOn,
        DELIVERED_AT,
        // Changed on a later day than it was entered on, the difference is that day's.
        {
          isDelivered: true,
          ...(dayOf(row.created_at) < dayOf(world.engine.context.now())
            ? { bookedOn: world.today() }
            : {}),
        },
        () => {
          flow.step(orderId, "reopen", world.texts.pastJob);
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
