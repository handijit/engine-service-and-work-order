import { RecordScreen } from "@handijitcom/app-kit/records";
import type { RecordDefinition } from "@handijitcom/engine-kit";
import {
  ACCOUNT,
  ASSET_OBJECT,
  ASSET_TYPE,
  BRAND,
  FAULT_CODE,
  FORM_TEMPLATE,
  PRODUCT,
  serviceRecord,
  VEHICLE,
} from "@handijitcom/engine-service-and-work-order";
import type { ComponentProps, ReactElement } from "react";
import { useMemo } from "react";

import { createRecordClient, createRefLookups } from "./record-client";
import type { Invoke } from "./record-client";

/**
 * The record screens of the modules built so far (engine document section 6.1, "tanım"): each
 * screen code, its module and its record. The settings lists (`object-types`, `brands`,
 * `fault-codes`) are shown under Settings by the shell (M1b).
 */
const SERVICE_RECORD_SCREENS: Readonly<
  Record<string, { readonly module: string; readonly record: RecordDefinition }>
> = Object.freeze({
  accounts: { module: "party", record: ACCOUNT as unknown as RecordDefinition },
  objects: {
    module: "asset",
    record: ASSET_OBJECT as unknown as RecordDefinition,
  },
  vehicles: {
    module: "vehicle",
    record: VEHICLE as unknown as RecordDefinition,
  },
  catalog: {
    module: "catalog",
    record: PRODUCT as unknown as RecordDefinition,
  },
  "form-templates": {
    module: "forms",
    record: FORM_TEMPLATE as unknown as RecordDefinition,
  },
  "object-types": {
    module: "asset",
    record: ASSET_TYPE as unknown as RecordDefinition,
  },
  brands: { module: "catalog", record: BRAND as unknown as RecordDefinition },
  "fault-codes": {
    module: "catalog",
    record: FAULT_CODE as unknown as RecordDefinition,
  },
});

type ScreenProps = ComponentProps<typeof RecordScreen>;

/** What a service record screen takes. */
type ServiceRecordScreenProps = {
  /** A code of `SERVICE_RECORD_SCREENS`. */
  readonly screen: string;
  readonly invoke: Invoke;
  readonly term?: ScreenProps["term"];
  readonly can?: ScreenProps["can"];
  readonly files?: ScreenProps["files"];
  readonly subscribe?: ScreenProps["subscribe"];
  readonly onOpenChild?: ScreenProps["onOpenChild"];
  readonly onCreateChild?: ScreenProps["onCreateChild"];
};

/**
 * A record's whole screen (app-kit's `RecordScreen`: list, search, filters, form, bin) over the
 * engine's channels: the pickers of its `ref` fields list the record they name, their names are
 * read by id, and its child records (an account's locations and persons) are its tabs.
 */
const ServiceRecordScreen = ({
  screen,
  invoke,
  ...props
}: ServiceRecordScreenProps): ReactElement => {
  const { record } = SERVICE_RECORD_SCREENS[screen] as {
    record: RecordDefinition;
  };
  const value = useMemo(() => {
    const clientOf = (definition: RecordDefinition) =>
      createRecordClient(invoke, definition);
    const children = Object.fromEntries(
      (record.children ?? []).map(({ record: id }) => {
        const definition = serviceRecord(id) as RecordDefinition;
        return [id, { definition, client: clientOf(definition) }];
      })
    );
    return {
      client: clientOf(record),
      childRecords: children,
      ...createRefLookups(invoke),
    };
  }, [invoke, record]);
  return (
    <RecordScreen
      definition={record}
      client={value.client}
      childRecords={value.childRecords}
      options={value.options}
      refLabels={value.refLabels}
      testId={`service-${screen}`}
      {...props}
    />
  );
};

export type { ServiceRecordScreenProps };
export { SERVICE_RECORD_SCREENS, ServiceRecordScreen };
