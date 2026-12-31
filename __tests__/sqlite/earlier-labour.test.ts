import { jobLabour } from "@handijitcom/engine-service-and-work-order";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { expect, it } from "vitest";

import {
  EARLIER_NOW,
  EARLIER_VERSIONS,
  jobsNow,
  readEarlier,
  withEarlier,
} from "../support/earlier";
import { SLOW, valueOf } from "../support/world";

type Told = {
  readonly lines: readonly {
    readonly id: string;
    readonly kind: string;
    readonly description: string;
    readonly quantity: number;
    readonly unitCode: string | null;
    readonly net: number;
  }[];
  readonly amount: { readonly before: number };
};
type Kept = { id: string; kind: string; quantity: number; price: number };

/** The versions that kept a job's works as rows of their own, each priced as it is now. */
const WITH_ROWS = ["16.0.4", "17.0.2"];

/**
 * A job's page says its labour in one amount. Whatever version wrote the file, and in however many
 * rows, nothing of a job is left out of it: the parts and the labour are the whole job.
 */
it.each([...EARLIER_VERSIONS, ...WITH_ROWS])(
  "a job of %s says all of its rows in its parts and its labour",
  (version) => {
    const world = withEarlier(version, (file) =>
      createTestWorld({ now: () => EARLIER_NOW, file })
    );
    try {
      const jobs = jobsNow(world);
      const told = new Map(
        jobs.map(({ id }) => [
          id,
          valueOf<Told>(world.call("workorder.line.list", { workOrder: id })),
        ])
      );
      const uneven = jobs.filter(({ id }) => {
        const { lines, amount } = told.get(id) as Told;
        const parts = lines
          .filter(({ kind }) => kind === "part")
          .reduce((sum, { net }) => sum + net, 0);
        return parts + jobLabour(lines, "").net !== amount.before;
      });
      expect(uneven).toEqual([]);
      const finished = world.read<{ labour: number }>(
        "SELECT labour_net AS labour FROM service_job_finish WHERE labour_net <> 0"
      );
      expect(finished.length).toBeGreaterThan(10);
      if (!WITH_ROWS.includes(version)) return;
      // Each row of the file is there still, at the price it was written with.
      const kept = readEarlier<Kept>(
        version,
        `SELECT l.id, l.kind, l.quantity, l.unit_price AS price FROM workorder_line l
           JOIN workorder_work_order w ON w.id = l.work_order_id
          WHERE l.deleted_at IS NULL AND w.deleted_at IS NULL ORDER BY l.id`
      );
      expect(
        kept.filter(({ kind }) => kind === "service").length
      ).toBeGreaterThan(50);
      expect(
        world
          .read<Kept>(
            `SELECT l.id, l.kind, l.quantity, l.unit_price AS price FROM workorder_line l
               JOIN workorder_work_order w ON w.id = l.work_order_id
              WHERE l.deleted_at IS NULL AND w.deleted_at IS NULL ORDER BY l.id`
          )
          .map((row) => ({ ...row }))
      ).toEqual(kept);
      const shown = [...told.values()].flatMap(({ lines }) =>
        lines.map(({ id }) => id)
      );
      expect(shown.sort()).toEqual(kept.map(({ id }) => id).sort());
    } finally {
      world.close();
    }
  },
  SLOW
);
