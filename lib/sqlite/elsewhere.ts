import { WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";

/**
 * Whether the live match `a` of a job's own payment with the debt `d` closes another debt of the
 * customer: not the job's, nor money given back.
 */
const elsewhereMatch = (a: string, d: string, job: string): string =>
  `${a}.reversal_of IS NULL AND ${a}.reversed_by IS NULL
      AND ${d}.source_type <> 'treasury.movement'
      AND NOT (${d}.source_type = '${WORK_ORDER_TYPE}' AND ${d}.source_id = ${job})`;

/** What the own payment `pay` of the job `job` closed of the customer's other debts (kuruş). */
const elsewhereSql = (job: string, pay: string): string =>
  `(SELECT COALESCE(SUM(ea.amount), 0) FROM party_allocation ea
     JOIN party_movement ed ON ed.id = ea.debit_id
    WHERE ea.credit_id = ${pay} AND ${elsewhereMatch("ea", "ed", job)})`;

export { elsewhereMatch, elsewhereSql };
