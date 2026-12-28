import { WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";
import type { WorkOrder } from "@handijitcom/domain-work-order";
import { serviceError } from "@handijitcom/engine-service-and-work-order";

import { lira } from "./debt";
import { jobMoney } from "./job-money";
import type { JobMoneys } from "./job-money";
import { RESTORE, RESTORE_OPEN } from "./job-layers";
import { orderFlow } from "./order-flow";
import type { PastJobs } from "./past-jobs";
import { SYSTEM_ACTOR } from "./world";
import type { ServiceWorld } from "./world";

/** What became of the money taken for a cancelled job: given back, or left on the account. */
const CANCEL_MONEY = ["refunded", "kept"] as const;
/** Of a job brought back, whose money was given back: with the customer, or here (again). */
const RESTORE_MONEY = ["given", "here"] as const;

type CancelJob = {
  /**
   * Cancels a job from any state: its parts come back to the shelf, its debt and its invoices are
   * taken off, and of what was taken for it the answer says whether it was given back. `move` is
   * the flow's own step.
   */
  readonly cancel: (
    order: WorkOrder,
    money: (typeof CANCEL_MONEY)[number] | undefined,
    move: () => void,
    /** What was asked and answered yes: a till that holds less than is given back. */
    accept: readonly string[]
  ) => void;
  /** Brings a cancelled job back to where it was, on its own days; its invoices stay cancelled. */
  readonly restore: (
    order: WorkOrder,
    money: (typeof RESTORE_MONEY)[number] | undefined
  ) => void;
  /** What bringing the job back asks: how much was given back as it was cancelled. */
  readonly refunded: (order: WorkOrder) => number;
};

/** The states a job had not begun in. */
const NOT_BEGUN = ["open", "planned", "en_route"];
/** The steps that end a job, in their order. */
const ENDING = ["complete", "deliver", "close"] as const;

/** Cancelling a job and taking it back (ux/oto-servis.md 1.6). */
const cancelJob = (
  world: ServiceWorld,
  { past, money: jobs }: { readonly past: PastJobs; readonly money: JobMoneys }
): CancelJob => {
  const { workflow, workOrders } = world.services;
  const flow = orderFlow(world);
  const ask = (message: string, amount: number): never => {
    const said = message.replace("{amount}", lira(amount));
    throw serviceError("INVALID", said, {
      fields: [{ field: "money", message: said }],
      details: { reason: "moneyAnswer", amount },
    });
  };
  const cancelledAt = world.engine.context.db.prepare(
    `SELECT created_at AS at FROM workflow_transition
      WHERE subject_type = ? AND subject_id = ? AND to_state = 'cancelled' AND deleted_at IS NULL
      ORDER BY seq DESC LIMIT 1`
  );
  const since = (order: WorkOrder): string =>
    (cancelledAt.get(WORK_ORDER_TYPE, order.id) as { at: string }).at;

  return {
    cancel: (order, answer, move, accept) => {
      const { received } = jobs.of(order);
      if (received > 0 && answer === undefined)
        ask(world.texts.cancelMoney, received);
      const credits = jobs.credits(order);
      world.registry.invoices.cancel?.(order.id);
      past.cancelling(order.id, move);
      if (answer === "refunded" && received > 0)
        jobs.refund(order, received, credits, accept);
    },
    refunded: (order) =>
      order.status === "cancelled" ? jobs.refunded(order, since(order)) : 0,
    restore: (order, answer) => {
      const refunded = jobs.refunded(order, since(order));
      if (refunded > 0 && answer === undefined)
        ask(world.texts.restoreMoney, refunded);
      const history = workflow.history(world.actor() ?? SYSTEM_ACTOR, {
        subjectType: WORK_ORDER_TYPE,
        subjectId: order.id,
      });
      const last = history.findLastIndex((row) => row.toState === "cancelled");
      const from = history[last]?.fromState as string;
      const at = since(order);
      if (NOT_BEGUN.includes(from)) flow.step(order.id, RESTORE_OPEN);
      else flow.step(order.id, RESTORE);
      if (from === "awaiting_parts") flow.hold(order.id, "await_parts");
      const reached = ["completed", "delivered", "closed"].indexOf(from);
      // Each step it had been through, at its own moment: the job keeps its days.
      for (const step of ENDING.slice(0, reached + 1)) {
        const taken = history
          .slice(0, last)
          .findLast(
            (row) => row.transition === step
          ) as (typeof history)[number];
        world.again(taken.occurredAt, past.bookedOn(order.id), () => {
          flow.step(order.id, step, taken.reason);
        });
      }
      if (answer === "here" && refunded > 0)
        jobs.takeRefundsBack(
          workOrders.getWorkOrder({ id: order.id }) as WorkOrder,
          at
        );
    },
  };
};

export type { CancelJob };
/** Asks what becomes of the money taken over what a job comes to, and gives it back if told. */
const restReturner = (
  world: ServiceWorld
): ((
  order: WorkOrder,
  answer: (typeof CANCEL_MONEY)[number] | undefined,
  accept: readonly string[],
  /** The words its two answers are resent with, where the question is asked by itself. */
  words?: { readonly accept: string; readonly refuse: string }
) => void) => {
  const money = jobMoney(world);
  return (order, answer, accept, words = undefined) => {
    const { toReturn } = money.of(order);
    if (toReturn === 0) return;
    if (answer === undefined) {
      const said = world.texts.overpaidMoney.replace(
        "{amount}",
        lira(toReturn)
      );
      throw serviceError("INVALID", said, {
        fields: [{ field: "overpaid", message: said }],
        details: { reason: "moneyAnswer", amount: toReturn, ...words },
      });
    }
    if (answer === "refunded")
      money.refund(order, toReturn, money.credits(order), accept);
  };
};

export { CANCEL_MONEY, cancelJob, RESTORE_MONEY, restReturner };
