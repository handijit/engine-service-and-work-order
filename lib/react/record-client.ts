import { recordChannelNames } from "@handijitcom/engine-kit";
import type { RecordClient, RecordDefinition } from "@handijitcom/engine-kit";
import { serviceRecord } from "@handijitcom/engine-service-and-work-order";

/** Sends one operation to main (the program's bridge: `window.desktop.invoke`). */
type Invoke = (channel: string, input?: unknown) => Promise<unknown>;

/**
 * A record's client over its channels (engine-kit's `RecordClient` for app-kit's
 * `RecordScreen`): each call is the channel of its action; an action the record does not declare
 * (an import, a bulk update) is refused before anything is sent.
 *
 * TODO(owner): neither engine-kit nor app-kit has this client yet; it belongs beside
 * `recordChannels` (package gap).
 */
const createRecordClient = (
  invoke: Invoke,
  definition: RecordDefinition
): RecordClient => {
  const names = recordChannelNames(definition) as Readonly<
    Partial<Record<string, string>>
  >;
  const call =
    (action: string) =>
    (input?: unknown): Promise<never> => {
      const channel = names[action];
      return channel === undefined
        ? Promise.reject(
            new TypeError(`${definition.id} has no ${action} channel`)
          )
        : (invoke(channel, input) as Promise<never>);
    };
  return {
    list: call("list"),
    get: call("get"),
    save: call("save"),
    remove: call("remove"),
    restore: call("restore"),
    bulkUpdate: call("bulk-update"),
    bulkRemove: call("bulk-remove"),
    export: call("export"),
    importPreview: call("import-preview"),
    importCommit: call("import-commit"),
    importUndo: call("import-undo"),
    print: call("print"),
  };
};

type Row = Readonly<Record<string, unknown>>;

/**
 * What a record screen's `ref` fields ask (app-kit's `options` and `refLabels`): the records the
 * field names that match what was typed, and the names of those its rows point at, each by the
 * named record's title field.
 */
const createRefLookups = (
  invoke: Invoke
): {
  options: (
    record: string,
    search: string
  ) => Promise<{ value: string; label: string }[]>;
  refLabels: (
    record: string,
    ids: readonly string[]
  ) => Promise<ReadonlyMap<string, string>>;
} => {
  const named = (
    record: string
  ): { client: RecordClient; title: (row: Row) => string } => {
    const definition = serviceRecord(record) as RecordDefinition;
    return {
      client: createRecordClient(invoke, definition),
      title: (row) => String(row[definition.title] ?? ""),
    };
  };
  return {
    options: async (record, search) => {
      const { client, title } = named(record);
      const page = (await client.list({ search, limit: 20 })) as {
        rows: readonly Row[];
      };
      return page.rows.map((row) => ({
        value: String(row.id),
        label: title(row),
      }));
    },
    refLabels: async (record, ids) => {
      const { client, title } = named(record);
      const answers = (await Promise.all(ids.map((id) => client.get(id)))) as {
        ok: boolean;
        row?: Row;
      }[];
      return new Map(
        answers.flatMap((answer, index) =>
          answer.ok
            ? [[ids[index] as string, title(answer.row as Row)] as const]
            : []
        )
      );
    },
  };
};

export type { Invoke };
export { createRecordClient, createRefLookups };
