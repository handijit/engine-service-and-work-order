import type { TableRegistry } from "@handijitcom/data";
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
  }: { script: SampleScript; registry: TableRegistry; stageSet: string }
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
        script(call, { today: world.today(), stageSet });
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
        const removed = removeSampleData(context, registry);
        return {
          rows: Object.values(removed).reduce((sum, count) => sum + count, 0),
        };
      },
    }),
  });
};

export { sampleOperations };
