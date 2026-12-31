import { instantToZonedTime } from "@handijitcom/date";
import { createStore } from "@handijitcom/data/sqlite";
import type { WorkOrder } from "@handijitcom/domain-work-order";
import { serviceError } from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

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
   * Opens a job of a past day (`open` runs on that day; nothing is proposed, sent or reminded). One
   * that was handed over is written first, as any job: its day is kept for Teslim et.
   */
  readonly enter: <T extends { readonly id: string }>(
    days: JobDays,
    open: () => T
  ) => T;
  /**
   * Runs the step that ends a job, or opens it again. One written with the day it was handed over
   * is ended on that day: its stock leaves, its maintenance and its support period count from
   * there. Once it was handed over on an earlier day than today, what changes of it is told today.
   */
  readonly onItsDay: <T>(orderId: string, work: () => T) => T;
  /**
   * The day a step taken now is told on: today, but the delivery day of a past job handed over
   * today, which nobody was told of yet.
   */
  readonly bookedOn: (orderId: string) => string;
  /** Runs the cancel of an order, told on `bookedOn`. */
  readonly cancelling: (orderId: string, work: () => void) => void;
};

/** The jobs entered after their day (ux/oto-servis.md 1.5, "Kabul tarihi"). */
const pastJobs = (world: ServiceWorld): PastJobs => {
  const { workOrders } = world.services;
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
  const isOver = (orderId: string): boolean =>
    ["delivered", "closed"].includes(
      (workOrders.getWorkOrder({ id: orderId }) as WorkOrder).status
    );
  const dayOf = (instant: string): string =>
    instantToZonedTime(Date.parse(instant), { timeZone: world.timeZone }).date;
  const refuseDay = (
    field: "receivedOn" | "deliveredOn",
    reason: "pastDayAhead" | "pastDeliveredOn"
  ): never => {
    throw serviceError("INVALID", world.texts[reason], {
      fields: [{ field, message: world.texts[reason] }],
      details: { reason },
    });
  };
  const firstEnd = world.engine.context.db.prepare(
    "SELECT MIN(created_at) AS at FROM service_job_finish WHERE work_order_id = ?"
  );
  /** Whether the job's end was written on an earlier day than today: that day is told already. */
  const isTold = (orderId: string): boolean => {
    const { at } = firstEnd.get(orderId) as { at: string | null };
    return at !== null && dayOf(at) < dayOf(world.engine.context.now());
  };
  /** The delivery day of a past job nobody was told of yet, else null. */
  const untoldDay = (orderId: string): string | null => {
    const deliveredOn = of(orderId)?.delivered_on ?? null;
    return deliveredOn === null || isTold(orderId) ? null : deliveredOn;
  };
  return {
    of,
    bookedOn: (orderId) => untoldDay(orderId) ?? world.today(),
    cancelling: (orderId, work) => {
      const day = isOver(orderId) ? untoldDay(orderId) : null;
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
      return opened;
    },
    onItsDay: (orderId, work) => {
      const deliveredOn = of(orderId)?.delivered_on ?? null;
      return deliveredOn === null
        ? work()
        : world.onDay(
            deliveredOn,
            DELIVERED_AT,
            {
              isDelivered: true,
              ...(isTold(orderId) ? { bookedOn: world.today() } : {}),
            },
            work
          );
    },
  };
};

export type { PastJobRow, PastJobs };
export { pastDay, pastJobs };
