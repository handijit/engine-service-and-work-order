import {
  checkRecordInput,
  createOpCaller,
  EngineError,
  ENGINE_KIT_TEXTS,
  recordChannels,
  refusalOf,
} from "@handijitcom/engine-kit";
import type {
  FilterValue,
  RecordDefinition,
  RecordSort,
  Refusal,
} from "@handijitcom/engine-kit";
import { serviceError } from "@handijitcom/engine-service-and-work-order";
import type { ServiceTexts } from "@handijitcom/engine-service-and-work-order";

/** A row as a record screen reads it: the common columns and the record's fields. */
type BridgeRow = Readonly<Record<string, unknown>> & {
  readonly id: string;
  readonly version: number;
};

/** A list request, read from the record query. */
type BridgeQuery = {
  readonly search: string;
  readonly filters: Readonly<Record<string, FilterValue>>;
  readonly sort: RecordSort;
  readonly offset: number;
  readonly limit: number;
};

/** A save, read field by field by engine-kit's checks. */
type BridgeSave = {
  /** Null for a new record. */
  readonly id: string | null;
  readonly version: number | null;
  /** The given fields' values as kept (a new record's defaults filled in). */
  readonly values: Readonly<Record<string, string | number | boolean | null>>;
};

/**
 * The owner's service face behind a record (engine document section 4.1: "domain paketinin
 * sahip olduğu kayıtta tanım, sahibin hizmet yüzünü çağıran bir bağdır"): engine-kit makes a
 * record's repository only over the engine's own `<prefix><id>` table, so a record whose table
 * is a domain package's (or one of section 3.1 with its own column rules) reads and writes
 * through these functions. Live records only: the bin lists nothing, a removal is brought back
 * by `restore` or the undo.
 */
type BridgeAdapter = {
  readonly list: (query: BridgeQuery) => {
    readonly rows: readonly BridgeRow[];
    readonly total: number;
  };
  /** A live record, or null. */
  readonly get: (id: string) => BridgeRow | null;
  /** Adds or changes the record; answers its id. */
  readonly save: (save: BridgeSave, previous: BridgeRow | null) => string;
  readonly remove: (id: string, version: number) => void;
  /**
   * Answers the record brought back; none when the owner has no restore (the undo brings a
   * removal back then).
   */
  readonly restore?: (id: string, version: number) => BridgeRow;
};

/** What a bridge's operations are made with. */
type BridgeOptions = {
  readonly isModuleOn: (module: string) => boolean;
  /** One undo step a write (data's undo stack). */
  readonly track: <T>(label: string, work: () => T) => T;
  /** Raises an event in the write's transaction, where a sector's hooks may refuse it. */
  readonly emit: (event: { type: string; id: string }) => void;
  readonly term: (key: string) => string;
  readonly texts: ServiceTexts;
};

const offsetOf = (cursor: unknown): number => {
  const offset = typeof cursor === "string" ? Number(cursor) : 0;
  return Number.isSafeInteger(offset) && offset > 0 ? offset : 0;
};

/**
 * A record's channels over its owner's service (`<channel>:list`, `get`, `save`, `remove`,
 * `restore`), each input read by engine-kit's schema of the channel first. A write is one undo
 * step and raises `service.<record>.saved` (`removed`, `restored`) in its transaction.
 */
const bridgeRecordOps = (
  definition: RecordDefinition,
  adapter: BridgeAdapter,
  { isModuleOn, track, emit, term, texts }: BridgeOptions
): Record<string, (input?: unknown) => unknown> => {
  // Every record of the engine names its channel base (`party-account`).
  const base = definition.channel as string;
  const moduleOff = (): void => {
    if (!isModuleOn(definition.module))
      throw new EngineError(ENGINE_KIT_TEXTS.moduleOff, "ENGINE_MODULE_OFF");
  };
  const required = (id: string): BridgeRow => {
    const row = adapter.get(id);
    if (row === null)
      throw serviceError("NOT_FOUND", texts.notFound, {
        details: { reason: "notFound" },
      });
    return row;
  };
  const label = (row: BridgeRow, done: string): string =>
    `${term(definition.terms.one)} ${String(row[definition.title])} ${done}`;
  const answer =
    (work: (input: never) => unknown) =>
    (input: never): unknown => {
      try {
        moduleOff();
        return work(input);
      } catch (error) {
        return refusalOf(error) satisfies Refusal;
      }
    };
  const ops: Record<string, (input: never) => unknown> = {
    [`${base}:list`]: (query: {
      // engine-kit's query schema fills each default in (the list's sort and page size).
      search: string;
      filters: Readonly<Record<string, FilterValue>>;
      sort: RecordSort;
      cursor: string | null;
      limit: number;
      deleted: "exclude" | "only";
    }) => {
      moduleOff();
      if (query.deleted === "only")
        return { rows: [], nextCursor: null, total: 0 };
      const offset = offsetOf(query.cursor);
      const page = adapter.list({
        search: query.search.trim(),
        filters: query.filters,
        sort: query.sort,
        offset,
        limit: query.limit,
      });
      const next = offset + page.rows.length;
      return {
        rows: page.rows,
        nextCursor: next < page.total ? String(next) : null,
        total: page.total,
      };
    },
    [`${base}:get`]: answer((id: string) => ({ ok: true, row: required(id) })),
    [`${base}:save`]: answer((input: unknown) => {
      // The channel's schema refused a wrong input already (`INVALID`); this reads the values.
      const checked = checkRecordInput(definition, input);
      const previous = checked.id === null ? null : required(checked.id);
      return track(`${term(definition.terms.one)} ${texts.saved}`, () => {
        const id = adapter.save(
          { id: checked.id, version: checked.version, values: checked.values },
          previous
        );
        emit({ type: `service.${definition.id}.saved`, id });
        return { ok: true, row: required(id) };
      });
    }),
    [`${base}:remove`]: answer(
      ({ id, version }: { id: string; version: number }) => {
        const row = required(id);
        return track(label(row, texts.removed), () => {
          adapter.remove(id, version);
          emit({ type: `service.${definition.id}.removed`, id });
          // A removal moves the version by one (data's store); the bin's row is what `restore`
          // and the screen's undo name.
          return {
            ok: true,
            row: {
              ...row,
              version: version + 1,
              deleted_at: new Date().toISOString(),
            },
          };
        });
      }
    ),
    [`${base}:restore`]: answer(
      ({ id, version }: { id: string; version: number }) =>
        track(`${term(definition.terms.one)} ${texts.restored}`, () => {
          if (adapter.restore === undefined)
            throw serviceError("WRONG_STATUS", texts.restoreByUndo, {
              details: { reason: "restoreByUndo" },
            });
          const row = adapter.restore(id, version);
          emit({ type: `service.${definition.id}.restored`, id });
          return { ok: true, row };
        })
    ),
  };
  const call = createOpCaller(
    recordChannels(definition),
    ops as never
  ) as unknown as (channel: string, input?: unknown) => unknown;
  return Object.fromEntries(
    Object.keys(ops).map((channel) => [
      channel,
      (input?: unknown) => call(channel, input),
    ])
  );
};

/**
 * A field's value after a save: the one given, else the stored one (null on a new record). The
 * owners' services write a record whole, so a change sends every field.
 */
const fieldOf =
  (values: BridgeSave["values"], previous: BridgeRow | null) =>
  (field: string): unknown =>
    Object.hasOwn(values, field) ? values[field] : (previous?.[field] ?? null);

/** Text of a field (empty for none). */
const textOf = (value: unknown): string =>
  typeof value === "string" ? value : "";

export type {
  BridgeAdapter,
  BridgeOptions,
  BridgeQuery,
  BridgeRow,
  BridgeSave,
};
export { bridgeRecordOps, fieldOf, textOf };
