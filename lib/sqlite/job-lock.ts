import { serviceError } from "@handijitcom/engine-service-and-work-order";

import type { ServiceWorld } from "./world";

/** The states nothing of a job is changed in: it is over, or given up. */
const LOCKED_STATES: readonly string[] = [
  "completed",
  "delivered",
  "closed",
  "cancelled",
];

/**
 * Refuses a change of a job that is over or cancelled: it is opened again first ("Yeniden aç",
 * "İptali geri al"), the one way to correct it. domain-work-order refuses its own fields so; this is
 * for what the engine keeps beside them (the kilometres, the program's own fields, the fault code,
 * the measurements).
 */
const jobLock =
  (world: ServiceWorld): ((orderId: string) => void) =>
  (orderId) => {
    const status = world.services.workOrders.getWorkOrder({
      id: orderId,
    })?.status;
    if (status === undefined || !LOCKED_STATES.includes(status)) return;
    throw serviceError(
      "WRONG_STATUS",
      status === "cancelled" ? world.texts.jobCancelled : world.texts.jobLocked,
      { details: { reason: "jobLocked" } }
    );
  };

export { jobLock };
