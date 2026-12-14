import type { TableRegistry } from "@handijitcom/data";
import { daysBetween } from "@handijitcom/date";
import {
  countSamples,
  markSample,
  removeSampleData,
} from "@handijitcom/data/sqlite";
import { serviceError } from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { operation, operationTable } from "../operation";
import type { SampleCall, SampleScript } from "./sample-script";
import type { ModuleOps } from "../operation";
import type { ServiceWorld } from "../world";

/**
 * The tables whose rows a sample load may write, each with its key column: every registered
 * table of one key column (the engine's chain and the sector's modules; a derived one too, as a
 * work order's totals: data's `removeSampleData` removes a marked row by that key, so nothing is
 * left pointing at a removed row).
 */
const keyedTables = (
  registry: TableRegistry
): { table: string; key: string }[] =>
  registry
    .list()
    .filter((table) => table.key.length === 1)
    .map((table) => ({ table: table.name, key: table.key[0] as string }));

/**
 * The company's day of the open file as a sample load moves it (`ServiceWorld.today`): while
 * the script writes one day of its past, every date a service takes from the day (an opening,
 * a completion, an invoice, a payment, a goods receipt) is that day's. The instants (a row's
 * stamps, the journal) stay the clock's, which only goes forward.
 */
type SampleDay = {
  /** The days the company's day is moved by now (0 outside a sample load's day). */
  readonly shift: () => number;
  /** Runs `work` with the day moved by `days` (negative: back), then puts it back. */
  readonly shifted: (days: number, work: () => void) => void;
};

const createSampleDay = (): SampleDay => {
  let days = 0;
  return {
    shift: () => days,
    shifted: (by, work) => {
      const previous = days;
      days = by;
      try {
        work();
      } finally {
        days = previous;
      }
    },
  };
};

/**
 * The sample module (`sample`): the frame of a program's sample data (engine document section
 * 10, ORTAK section 11). `sample.load` runs the program's script (or the engine's workshop set) in one
 * transaction and marks every row it wrote in `data_sample`, so the trial counters skip them;
 * `sample.clear` removes exactly those rows. The tour is the shell's (`SERVICE_TOUR`).
 */
const sampleOperations = (
  world: ServiceWorld,
  ops: ModuleOps,
  {
    script,
    registry,
    stageSet,
    day,
  }: {
    script: SampleScript;
    registry: TableRegistry;
    stageSet: string;
    day: SampleDay;
  }
): ModuleOps => {
  const context = world.engine.context.data;
  const call: SampleCall = <T>(channel: string, input?: unknown): T => {
    const answer = (ops[channel] as (input?: unknown) => unknown)(input) as {
      ok?: boolean;
      value?: unknown;
      code?: string;
      message?: string;
    };
    if (answer.ok === false)
      throw serviceError("BLOCKED", world.texts.sampleRefused, {
        details: {
          reason: "sampleRefused",
          channel,
          code: answer.code as string,
          message: answer.message as string,
        },
      });
    return ("value" in answer ? answer.value : answer) as T;
  };
  const total = (): number =>
    Object.values(countSamples(world.engine.context.db)).reduce(
      (sum, count) => sum + count,
      0
    );

  return operationTable(world, "sample", {
    "sample.status": operation({
      input: z.object({}).optional(),
      run: () => ({ rows: total() }),
    }),
    "sample.load": operation({
      input: z.object({}).optional(),
      write: true,
      run: () => {
        if (total() > 0)
          throw serviceError("CONFLICT", world.texts.sampleLoaded, {
            details: { reason: "sampleLoaded" },
          });
        const tables = keyedTables(registry);
        const keysOf = ({ table, key }: (typeof tables)[number]): string[] =>
          world.engine.db
            .all<{ key: string }>(`SELECT "${key}" AS key FROM "${table}"`)
            .map((row) => row.key);
        const before = new Map(
          tables.map((table) => [table.table, new Set(keysOf(table))])
        );
        const today = world.today();
        script(call, {
          today,
          stageSet,
          on: (on, work) => day.shifted(daysBetween(today, on), work),
          documentLines: (document) =>
            (world.services.documents.get(document)?.lines ?? []).map(
              (line) => ({ id: line.id, quantity: line.quantity })
            ),
        });
        let rows = 0;
        for (const keyed of tables) {
          const { table } = keyed;
          const seen = before.get(table) as Set<string>;
          const added = keysOf(keyed).filter((id) => !seen.has(id));
          if (added.length === 0) continue;
          markSample(context, table, added);
          rows += added.length;
        }
        return { rows };
      },
    }),
    "sample.clear": operation({
      input: z.object({}).optional(),
      write: true,
      run: () => {
        const rows = total();
        // The stock's derived tables (balances, summaries, days) are keyed by several columns,
        // so no sample row of theirs is marked: they are built again from the ledger, for the
        // sample's part cards, once the sample's movements are gone.
        const variants = world.engine.db
          .all<{ id: string }>(
            "SELECT row_id AS id FROM data_sample WHERE table_name = 'product_variant'"
          )
          .map((row) => row.id);
        removeSampleData(context, registry);
        if (variants.length > 0)
          world.services.stock.rebuild(variants as never);
        return { rows };
      },
    }),
  });
};

export type { SampleDay };
export { createSampleDay, sampleOperations };
