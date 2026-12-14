import { createRecordClient } from "@handijitcom/app-kit/records";
import type { RecordInvoke } from "@handijitcom/app-kit/records";
import type { RecordClient, RecordDefinition } from "@handijitcom/engine-kit";
import { serviceRecord } from "@handijitcom/engine-service-and-work-order";

type Row = Readonly<Record<string, unknown>>;

/**
 * What a record screen's `ref` fields ask (app-kit's `options` and `refLabels`): the records the
 * field names that match what was typed, and the names of those its rows point at, each by the
 * named record's title field.
 */
const createRefLookups = (
  invoke: RecordInvoke
): {
  options: (
    record: string,
    search: string,
    filters?: Readonly<Record<string, readonly string[]>>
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
      client: createRecordClient(definition, invoke) as RecordClient,
      title: (row) => String(row[definition.title] ?? ""),
    };
  };
  return {
    // A picker may list only some of the record (a supplier among the accounts, audit N04).
    options: async (record, search, filters) => {
      const { client, title } = named(record);
      const page = (await client.list({
        search,
        limit: 20,
        ...(filters === undefined ? {} : { filters }),
      })) as {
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

export { createRefLookups };
