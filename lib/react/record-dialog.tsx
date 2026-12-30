import {
  createRecordClient,
  recordTerms,
  RecordFormDialog,
} from "@handijitcom/app-kit/records";
import type {
  AnyRecordDefinition,
  RecordInvoke,
  RecordRow,
  RefLabels,
} from "@handijitcom/app-kit/records";
import {
  serviceRecord,
  termLookupOf,
} from "@handijitcom/engine-service-and-work-order";
import type { ComponentProps, ReactElement } from "react";
import { useMemo } from "react";

import { useService } from "./kit";

/** What a reference offers in every form: who left is not chosen again; a kept one keeps its name. */
const OFFERED: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  employee: { active: true },
  resource: { status: ["in_service"] },
};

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
  shape,
  filters,
  more,
  hints,
  editors,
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
  /** The definition as this form asks it (a stage chosen by its name); kept the same between draws. */
  readonly shape?: (definition: AnyRecordDefinition) => AnyRecordDefinition;
  /** What a reference's choices are kept to, by the referenced record's id; the same between draws. */
  readonly filters?: Readonly<
    Record<string, Readonly<Record<string, readonly string[]>>>
  >;
  readonly onClose: () => void;
  readonly onSaved: (row: Row) => void;
} & Pick<ComponentProps<typeof RecordFormDialog>, "more"> & {
    /** A field's line in this form; one still being read is left out. */
    readonly hints?: Readonly<Record<string, string | undefined>>;
    /** The program's own editor of a field. */
    readonly editors?: ComponentProps<typeof RecordFormDialog>["renderField"];
  }): ReactElement => {
  const { bridge, profile } = useService();
  const definition = useMemo(() => {
    const own = serviceRecord(record) as AnyRecordDefinition;
    return shape === undefined ? own : shape(own);
  }, [record, shape]);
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
        filters: { ...OFFERED[target], ...filters?.[target] },
      } as never)) as {
        rows?: readonly (Readonly<Record<string, unknown>> & { id: string })[];
      };
      return (page.rows ?? []).map((each) => ({
        value: each.id,
        label: String(each[named.title] ?? ""),
      }));
    },
    [invoke, filters]
  );
  // A preset reference (Randevu ver's usta, customer, vehicle) is named on open, never its id.
  const refLabels = useMemo<RefLabels>(
    () => async (target, ids) => {
      const named = serviceRecord(target) as AnyRecordDefinition & {
        title: string;
      };
      const client = createRecordClient(named, invoke);
      const pairs = await Promise.all(
        ids.map(async (each) => {
          const found = (await client.get(each).catch(() => null)) as Readonly<
            Record<string, unknown>
          > | null;
          const label = found?.[named.title];
          return typeof label === "string" ? ([[each, label]] as const) : [];
        })
      );
      return new Map(pairs.flat());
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
      {...(more === undefined ? {} : { more })}
      {...(editors === undefined ? {} : { renderField: editors })}
      hints={Object.fromEntries(
        Object.entries(hints ?? {}).flatMap(([field, hint]) =>
          hint === undefined ? [] : [[field, hint]]
        )
      )}
      options={options}
      refLabels={refLabels}
      onSaved={(saved) => onSaved(saved as Row)}
      testId={`record-dialog-${record}`}
    />
  );
};

export { ServiceRecordDialog };
