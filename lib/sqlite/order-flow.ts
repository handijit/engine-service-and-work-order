import { WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";
import type { WorkOrder } from "@handijitcom/domain-work-order";
import {
  FIELD_STATUS_LABELS,
  READY_LABEL,
  WORK_ORDER_STATUS_OPTIONS,
} from "@handijitcom/engine-service-and-work-order";

import { SYSTEM_ACTOR } from "./world";
import type { ServiceWorld } from "./world";

const quoted = (text: string): string => `'${text.replace(/'/g, "''")}'`;

/** SQL of a work order's status in words, by its type's flow (`workshop` 0: a field job); `word`
 * says a label that is a term. */
const orderStatusSql = (
  status: string,
  workshop: string,
  word: (key: string) => string
): string =>
  `CASE ${Object.entries(FIELD_STATUS_LABELS)
    .map(
      ([value, label]) =>
        `WHEN ${workshop} = 0 AND ${status} = ${quoted(value)} THEN ${quoted(label)}`
    )
    .join(" ")} ${WORK_ORDER_STATUS_OPTIONS.map(
    ({ value, label }) =>
      `WHEN ${status} = ${quoted(value)} THEN ${quoted(typeof label === "string" ? label : word(label.term))}`
  ).join(" ")} WHEN ${status} = 'completed' THEN ${quoted(READY_LABEL)} END`;

type OrderFlow = {
  /** Moves a work order by its flow's transition, at its version now. */
  readonly step: (orderId: string, transition: string, reason?: string) => void;
  /** A workshop job is in work from its intake on; a field job waits for its day. */
  readonly begin: (orderId: string) => void;
  /** Holds the work for its parts or an outside repair; a field job not begun yet begins first. */
  readonly hold: (
    orderId: string,
    transition: "await_parts" | "send_external"
  ) => void;
  /** Ends the work: whatever it stood at, it is done (its parts leave the stock). */
  readonly finish: (orderId: string, reason?: string) => void;
};

/** The steps of a work order's flow the engine takes itself (engine document section 5.2). */
const orderFlow = (world: ServiceWorld): OrderFlow => {
  const { workOrders, workflow } = world.services;
  const order = (orderId: string): WorkOrder =>
    // Its caller read the order already.
    workOrders.getWorkOrder({ id: orderId }) as WorkOrder;
  const step: OrderFlow["step"] = (orderId, transition, reason) => {
    workflow.transition(world.actor() ?? SYSTEM_ACTOR, {
      subjectType: WORK_ORDER_TYPE,
      subjectId: orderId,
      transition,
      version: order(orderId).version,
      ...(reason === undefined ? {} : { reason }),
    });
    world.registry.parts.sync?.(orderId);
  };
  return {
    step,
    begin: (orderId) => {
      const { typeId, status } = order(orderId);
      if (status === "open" && workOrders.getType({ id: typeId })?.workshop)
        step(orderId, "start");
    },
    hold: (orderId, transition) => {
      if (order(orderId).status === "open") step(orderId, "start");
      step(orderId, transition);
    },
    finish: (orderId, reason) => {
      const { status } = order(orderId);
      // An earlier version's job whose work ended already: it is only handed over.
      if (status === "completed") return;
      if (status === "open") step(orderId, "start", reason);
      else if (status !== "in_progress") step(orderId, "resume", reason);
      step(orderId, "complete", reason);
    },
  };
};

export type { OrderFlow };
export { orderFlow, orderStatusSql };
