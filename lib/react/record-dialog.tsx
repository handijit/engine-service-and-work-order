import {
  createRecordClient,
  recordTerms,
  RecordFormDialog,
} from "@handijitcom/app-kit/records";
import type {
  AnyRecordDefinition,
  RecordInvoke,
  RecordRow,
} from "@handijitcom/app-kit/records";
import {
  serviceRecord,
  termLookupOf,
} from "@handijitcom/engine-service-and-work-order";
import type { ReactElement } from "react";
import { useMemo } from "react";

import { useService } from "./kit";

type Row = RecordRow & { readonly id: string; readonly version: number };

/**
 * A service record's form in a dialog: app-kit's `RecordFormDialog` (480 up to four fields, 640
 * above) over the engine's definition of the record, its words in the sector's and its channels
 * through the program's client.
 */
const ServiceRecordDialog = ({
  record,
  fields,
  row,
  title,
  submitLabel = "Kaydet",
  initial,
  onClose,
  onSaved,
}: {
  /** The record's definition id (`appointment`, `account`). */
  readonly record: string;
  readonly fields: readonly string[];
  readonly row?: Readonly<Record<string, unknown>> & {
    readonly id: string;
    readonly version: number;
  };
  readonly title: string;
  readonly submitLabel?: string;
  /** A new record's starting values. */
  readonly initial?: Readonly<Record<string, unknown>>;
  readonly onClose: () => void;
  readonly onSaved: (row: Row) => void;
}): ReactElement => {
  const { bridge, profile } = useService();
  const definition = serviceRecord(record) as AnyRecordDefinition;
  const invoke = useMemo<RecordInvoke>(
    () => (channel, input) =>
      bridge.invoke("program:invoke", { channel, input }) as never,
    [bridge]
  );
  const client = useMemo(
    () => createRecordClient(definition, invoke),
    [definition, invoke]
  );
  const terms = useMemo(
    () => recordTerms(definition, termLookupOf(profile.terms)),
    [definition, profile.terms]
  );
  const options = useMemo(
    () => async (target: string, search: string) => {
      const named = serviceRecord(target) as AnyRecordDefinition & {
        title: string;
      };
      const page = (await createRecordClient(named, invoke).list({
        search,
        limit: 20,
      })) as {
        rows?: readonly (Readonly<Record<string, unknown>> & { id: string })[];
      };
      return (page.rows ?? []).map((each) => ({
        value: each.id,
        label: String(each[named.title] ?? ""),
      }));
    },
    [invoke]
  );
  return (
    <RecordFormDialog
      isOpen
      onClose={onClose}
      definition={definition}
      terms={terms}
      client={client}
      row={(row ?? null) as RecordRow | null}
      fields={fields}
      {...(initial === undefined ? {} : { initial })}
      title={title}
      submitLabel={submitLabel}
      options={options}
      onSaved={(saved) => onSaved(saved as Row)}
      testId={`record-dialog-${record}`}
    />
  );
};

export { ServiceRecordDialog };
