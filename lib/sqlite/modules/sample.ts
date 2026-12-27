import type { TableRegistry } from "@handijitcom/data";
import { zonedTimeToInstant } from "@handijitcom/date";
import {
  countSamples,
  isSampleable,
  markSample,
  removeSampleData,
} from "@handijitcom/data/sqlite";
import { serviceError } from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { operation, operationTable } from "../operation";
import { settleSample } from "../sample-kept";
import type { SampleCall, SampleScript } from "./sample-script";
import type { ModuleOps } from "../operation";
import type { ServiceWorld } from "../world";

/**
 * The tables whose rows a sample load may write, each with its key column: every registered
 * table of one key column (the engine's chain and the sector's modules; a derived one too, as a
 * work order's totals: data's `removeSampleData` removes a marked row by that key, so nothing is
 * left pointing at a removed row) but data's own bookkeeping (`isSampleable`: the journal stays
 * whole). A number series the load started is marked too: it starts again at 1 when the sample
 * goes, unless a number was drawn from it after.
 */
const keyedTables = (
  registry: TableRegistry
): { table: string; key: string }[] =>
  registry
    .list()
    .filter((table) => table.key.length === 1 && isSampleable(table.name))
    .map((table) => ({ table: table.name, key: table.key[0] as string }));

/**
 * The till, the bank and their balances a load opened stay the company's: money taken on them
 * beside the sample is not the sample's to take away.
 */
const COMPANY_TABLES: ReadonlySet<string> = new Set([
  "treasury_account",
  "treasury_balance",
]);

/**
 * The company's moment of the open file as a sample load moves it (`ServiceWorld.today`): while
 * the script writes a moment of its past, every date a service takes from the day (an opening, a
 * completion, an invoice, a payment, a goods receipt, a task's due day) is that moment's day,
 * and the moments kept as business facts (a work order's transitions, a kept item's intake) are
 * that moment, running on from it. A row's stamps and the journal stay the file's clock, which
 * only goes forward.
 */
type SampleClock = {
  /** The milliseconds the moment is moved by now (0 outside a sample load's moment). */
  readonly offset: () => number;
  /** Runs `work` with the moment moved by `by` milliseconds (negative: back), then puts it back. */
  readonly shifted: (by: number, work: () => void) => void;
};

const createSampleClock = (): SampleClock => {
  let moved = 0;
  return {
    offset: () => moved,
    shifted: (by, work) => {
      const previous = moved;
      moved = by;
      try {
        work();
      } finally {
        moved = previous;
      }
    },
  };
};

/**
 * The sample module (`sample`): the frame of a program's sample data (engine document section
 * 10, ORTAK section 11). `sample.load` runs the program's script (or the engine's workshop set) in one
 * transaction and marks every row it wrote in `data_sample`; `sample.clear` removes exactly
 * those rows. The tour is the shell's (`SERVICE_TOUR`).
 */
const sampleOperations = (
  world: ServiceWorld,
  ops: ModuleOps,
  {
    script,
    registry,
    clock,
  }: {
    script: SampleScript;
    registry: TableRegistry;
    clock: SampleClock;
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
          // The moment's local time in the company's time zone, from the file's clock; an hour of
          // today still to come is now: loaded early in the morning, no call waits from the future.
          on: (on, work, time = "09:00") =>
            clock.shifted(
              Math.min(
                0,
                zonedTimeToInstant(on, time, { timeZone: world.timeZone }) -
                  Date.parse(world.engine.context.now())
              ),
              work
            ),
          has: world.isModuleOn,
          documentLines: (document) =>
            (world.services.documents.get(document)?.lines ?? []).map(
              (line) => ({ id: line.id, quantity: line.quantity })
            ),
        });
        let rows = 0;
        for (const keyed of tables) {
          const { table } = keyed;
          if (COMPANY_TABLES.has(table)) continue;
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
        settleSample(world, registry);
        removeSampleData(context, registry);
        // What is left on the accounts is what the company moved itself.
        world.services.treasury.rebuildBalances();
        world.services.party.ledger.rebuildBalances();
        if (variants.length > 0)
          world.services.stock.rebuild(variants as never);
        return { rows };
      },
    }),
  });
};

export type { SampleClock };
export { createSampleClock, sampleOperations };
