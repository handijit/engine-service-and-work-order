import {
  EngineError,
  ENGINE_KIT_TEXTS,
  refusalOf,
} from "@handijitcom/engine-kit";
import type { Refusal } from "@handijitcom/engine-kit";
import { z } from "zod";

/**
 * A hand-written operation (engine document section 5.2): its input's Zod schema and its work.
 * `undo` names the undo step of a write that the undo stack takes back (G); `write` alone is a
 * write taken back by its reverse operation (T), in one transaction all the same.
 */
type OperationSpec<S extends z.ZodType = z.ZodType> = {
  readonly input: S;
  readonly undo?: string;
  readonly write?: boolean;
  readonly run: (input: z.output<S>) => unknown;
};

/** Who a job's invoices are made out to, by their payer; the payer itself when not said. */
const RECIPIENTS = z
  .array(z.object({ payer: z.string().min(1), account: z.string().min(1) }))
  .default([]);

/** GİB's exemption code for the invoice's lines without VAT that do not say it themselves. */
const EXEMPTION = z.string().nullable().default(null);

/** The answer of every hand-written operation: its value, or the refusal. */
type OperationAnswer<T = unknown> =
  { readonly ok: true; readonly value: T } | Refusal;

/** A module's operations by channel, for the data process's operation table. */
type ModuleOps = Readonly<Record<string, (input?: unknown) => unknown>>;

/** What an operation table is made with. */
type OperationWorld = {
  readonly isModuleOn: (module: string) => boolean;
  readonly track: <T>(label: string, work: () => T) => T;
  readonly transaction: <T>(work: () => T) => T;
};

/** An operation of a schema, typed by it. */
const operation = <S extends z.ZodType>(
  spec: OperationSpec<S>
): OperationSpec<S> => spec;

/**
 * A module's operations as the data process's table: the module off refuses each as
 * `ENGINE_MODULE_OFF`, an input its schema refuses is `INVALID` with a field per issue, a
 * refusal thrown by the work (the engine's or a domain package's `ServiceError`) is answered,
 * anything else is a fault and thrown.
 */
const operationTable = (
  world: OperationWorld,
  module: string,
  specs: Readonly<Record<string, OperationSpec>>
): Record<string, (input?: unknown) => OperationAnswer> =>
  Object.fromEntries(
    Object.entries(specs).map(([channel, spec]) => [
      channel,
      (input?: unknown): OperationAnswer => {
        try {
          if (!world.isModuleOn(module))
            throw new EngineError(
              ENGINE_KIT_TEXTS.moduleOff,
              "ENGINE_MODULE_OFF"
            );
          const parsed = spec.input.safeParse(input);
          if (!parsed.success)
            throw new EngineError(ENGINE_KIT_TEXTS.invalidInput, "INVALID", {
              fields: parsed.error.issues.map((issue) => ({
                field: issue.path.map(String).join("."),
                message: issue.message,
              })),
            });
          const work = (): unknown => spec.run(parsed.data);
          const value =
            spec.undo !== undefined
              ? world.track(spec.undo, work)
              : spec.write === true
                ? world.transaction(work)
                : work();
          return { ok: true, value };
        } catch (error) {
          return refusalOf(error);
        }
      },
    ])
  );

/** What was asked and answered (`details.accept`, `details.refuse`), sent again with the same input. */
const ACCEPT = z.array(z.string()).default([]);

export type { ModuleOps, OperationAnswer, OperationSpec, OperationWorld };
export { ACCEPT, operation, operationTable, EXEMPTION, RECIPIENTS };
