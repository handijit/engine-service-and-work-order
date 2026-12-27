/**
 * The jobs written by the versions that priced their lines without the VAT and paid by the hour
 * and by the stages: `services-step.ts` marks them as it brings a file to today's tables.
 */

/** Whether the job named `id` is one: its VAT row has the job's own id. */
const earlierJobSql = (id: string): string =>
  `EXISTS (SELECT 1 FROM service_work_order_vat ev WHERE ev.id = ${id})`;

/** A prim rule's scope key: which jobs it pays, an earlier version's or today's. */
const RULE_JOBS = "jobs";
const JOBS_OF = { earlier: "earlier", now: "now" } as const;

/**
 * What an old surcharge and an outside repair were stays in the row's own note: they paid no prim,
 * whoever was on them, so they keep no staff member.
 */
const UNPAID_NOTES = { surcharge: "Ek ücret", external: "Dış servis" } as const;

export { earlierJobSql, JOBS_OF, RULE_JOBS, UNPAID_NOTES };
