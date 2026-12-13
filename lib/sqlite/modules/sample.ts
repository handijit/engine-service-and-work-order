import type { TableRegistry } from "@handijitcom/data";
import {
  countSamples,
  markSample,
  removeSampleData,
} from "@handijitcom/data/sqlite";
import { serviceError } from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import type { ServiceWorld } from "../world";

/**
 * Calls one of the engine's operations from a sample script: its value, or its refusal thrown
 * (the whole load is then undone).
 */
type SampleCall = <T = Record<string, unknown>>(
  channel: string,
  input?: unknown
) => T;

/**
 * A program's sample script (engine document section 10): it writes through the engine's
 * operations, never by SQL, so every rule and hook holds for sample rows too.
 */
type SampleScript = (call: SampleCall) => void;

/**
 * The engine's own tiny sample set, used when the sector gives no script (the host; the full
 * script of each program is M4): two customers, their vehicles, a labour card and a part.
 */
const SERVICE_SAMPLE_SCRIPT: SampleScript = (call) => {
  const ayse = call<{ row: { id: string } }>("party.account:save", {
    name: "Ayşe Yılmaz (örnek)",
    kind: "individual",
    phone: "0532 111 22 33",
  }).row;
  const kaya = call<{ row: { id: string } }>("party.account:save", {
    name: "Kaya Lojistik (örnek)",
    kind: "fleet",
    phone: "0212 444 55 66",
  }).row;
  call("vehicle.profile:save", { plate: "34 ORN 001", owner: ayse.id });
  call("vehicle.profile:save", { plate: "06 ORN 002", owner: kaya.id });
  call("catalog.product:save", {
    code: "ORN-ISC",
    name: "İşçilik (örnek)",
    kind: "service",
    unit: "adet",
    sale_price: 1_000_000,
    vat_rate: 2000,
  });
  call("catalog.product:save", {
    code: "ORN-FLT",
    name: "Yağ filtresi (örnek)",
    kind: "stock",
    unit: "adet",
    sale_price: 350_000,
    vat_rate: 2000,
  });
};

/** The tables whose rows a sample load may write: the ones with a text `id`. */
const idTables = (world: ServiceWorld): string[] =>
  world.engine.db
    .all<{ name: string }>(
      `SELECT m.name FROM sqlite_master m
        WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite\\_%' ESCAPE '\\'
          AND m.name NOT LIKE 'data\\_%' ESCAPE '\\'
          AND EXISTS (SELECT 1 FROM pragma_table_info(m.name) c
                       WHERE c.name = 'id' AND c.type = 'TEXT')
        ORDER BY m.name`
    )
    .map((row) => row.name);

/**
 * The sample module (`sample`): the frame of a program's sample data (engine document section
 * 10, ORTAK section 11). `sample.load` runs the program's script (or the engine's tiny set) in one
 * transaction and marks every row it wrote in `data_sample`, so the trial counters skip them;
 * `sample.clear` removes exactly those rows. The full script of each program and the tour are M4.
 */
const sampleOperations = (
  world: ServiceWorld,
  ops: ModuleOps,
  { script, registry }: { script: SampleScript; registry: TableRegistry }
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
        const tables = idTables(world);
        const before = new Map(
          tables.map((table) => [
            table,
            new Set(
              world.engine.db
                .all<{ id: string }>(`SELECT id FROM "${table}"`)
                .map((row) => row.id)
            ),
          ])
        );
        script(call);
        let rows = 0;
        for (const table of tables) {
          const seen = before.get(table) as Set<string>;
          const added = world.engine.db
            .all<{ id: string }>(`SELECT id FROM "${table}"`)
            .map((row) => row.id)
            .filter((id) => !seen.has(id));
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

export type { SampleCall, SampleScript };
export { SERVICE_SAMPLE_SCRIPT, sampleOperations };
