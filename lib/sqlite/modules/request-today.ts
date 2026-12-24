import { z } from "zod";

import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import type { ServiceWorld } from "../world";

/** A call's grade as the queue shows it: the user's, else the score's (`r` the call, `p` its score). */
const SHOWN_GRADE_SQL =
  "COALESCE(r.priority_grade_override, p.grade, 'normal')";

/**
 * Bugün of a program whose job starts with a call (ux section 1, the call-led programs): the new
 * calls, the urgent ones among them (the grade the queue shows: the user's, else the score's) and
 * the calls to ring back, counted in one read.
 */
const requestTodayOperations = (world: ServiceWorld): ModuleOps => {
  const db = world.engine.context.db;
  return operationTable(world, "request", {
    "request.today": operation({
      input: z.object({}).optional(),
      run: () =>
        db
          .prepare(
            `SELECT
               COALESCE(SUM(CASE WHEN r.status = 'new' THEN 1 ELSE 0 END), 0) AS new,
               COALESCE(SUM(CASE WHEN r.status = 'new'
                 AND ${SHOWN_GRADE_SQL} = 'urgent'
                 THEN 1 ELSE 0 END), 0) AS urgent,
               COALESCE(SUM(CASE WHEN r.status = 'callback' THEN 1 ELSE 0 END), 0) AS callbacks
             FROM service_request r
             LEFT JOIN service_request_priority p ON p.request_id = r.id
             WHERE r.deleted_at IS NULL`
          )
          .get() as { new: number; urgent: number; callbacks: number },
    }),
  });
};

export { requestTodayOperations, SHOWN_GRADE_SQL };
