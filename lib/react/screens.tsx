import { createRecordClient, RecordScreen } from "@handijitcom/app-kit/records";
import type { RecordInvoke } from "@handijitcom/app-kit/records";
import type { RecordDefinition } from "@handijitcom/engine-kit";
import {
  ACCOUNT,
  APPOINTMENT,
  COMMISSION_RULE,
  COMPLAINT,
  MESSAGE_TRIGGER,
  RECALL,
  EMPLOYEE,
  RESOURCE,
  SAFEKEEPING_ITEM,
  SKILL,
  DOCUMENT_SERIES,
  PART_WAIT,
  PURCHASE_ORDER,
  TILL,
  ASSET_OBJECT,
  ASSET_TYPE,
  BRAND,
  FAULT_CODE,
  FORM_TEMPLATE,
  INVOICE,
  MESSAGE_TEMPLATE,
  PRODUCT,
  serviceRecord,
  TAG,
  VEHICLE,
  WORK_ORDER,
  WORK_ORDER_TYPE_RECORD,
} from "@handijitcom/engine-service-and-work-order";
import type { ComponentProps, ReactElement } from "react";
import { useMemo } from "react";

import { createRefLookups } from "./record-client";
import { useTermLookup } from "./terms";

/**
 * The record screens of the modules built so far (engine document section 6.1, "tanım"): each
 * screen code, its module and its record. The settings lists (`object-types`, `brands`,
 * `fault-codes`, `work-order-types`, `message-templates`) are shown under Settings by the shell
 * (M1b-2), with the invoice series and the tills (M2), the skills (M3) and the message
 * triggers (M4). The cash close, the intake, the approvals, the day plan, the workshop board,
 * the re-planning, the safekeeping grid, the uncollected list, the dashboard and M4's follow-up
 * screens are hand-made; the safekeeping, recall, feedback and commission screens hold their
 * records' screens.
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
  tags: { module: "party", record: TAG as unknown as RecordDefinition },
  "fault-codes": {
    module: "catalog",
    record: FAULT_CODE as unknown as RecordDefinition,
  },
  "work-orders": {
    module: "workorder",
    record: WORK_ORDER as unknown as RecordDefinition,
  },
  "work-order-types": {
    module: "workorder",
    record: WORK_ORDER_TYPE_RECORD as unknown as RecordDefinition,
  },
  invoices: {
    module: "billing",
    record: INVOICE as unknown as RecordDefinition,
  },
  "message-templates": {
    module: "messaging",
    record: MESSAGE_TEMPLATE as unknown as RecordDefinition,
  },
  "parts-waiting": {
    module: "parts",
    record: PART_WAIT as unknown as RecordDefinition,
  },
  "purchase-orders": {
    module: "parts",
    record: PURCHASE_ORDER as unknown as RecordDefinition,
  },
  "document-series": {
    module: "billing",
    record: DOCUMENT_SERIES as unknown as RecordDefinition,
  },
  tills: { module: "billing", record: TILL as unknown as RecordDefinition },
  employees: {
    module: "staff",
    record: EMPLOYEE as unknown as RecordDefinition,
  },
  skills: { module: "staff", record: SKILL as unknown as RecordDefinition },
  resources: {
    module: "planning",
    record: RESOURCE as unknown as RecordDefinition,
  },
  appointments: {
    module: "planning",
    record: APPOINTMENT as unknown as RecordDefinition,
  },
  safekeeping: {
    module: "safekeeping",
    record: SAFEKEEPING_ITEM as unknown as RecordDefinition,
  },
  "message-triggers": {
    module: "messaging",
    record: MESSAGE_TRIGGER as unknown as RecordDefinition,
  },
  recalls: { module: "recall", record: RECALL as unknown as RecordDefinition },
  feedback: {
    module: "feedback",
    record: COMPLAINT as unknown as RecordDefinition,
  },
  "commission-rules": {
    module: "commission",
    record: COMMISSION_RULE as unknown as RecordDefinition,
  },
});

type ScreenProps = ComponentProps<typeof RecordScreen>;

/** What a service record screen takes. */
type ServiceRecordScreenProps = {
  /** A code of `SERVICE_RECORD_SCREENS`. */
  readonly screen: string;
  readonly invoke: RecordInvoke;
  readonly term?: ScreenProps["term"];
  readonly can?: ScreenProps["can"];
  readonly files?: ScreenProps["files"];
  readonly subscribe?: ScreenProps["subscribe"];
  readonly onOpenChild?: ScreenProps["onOpenChild"];
  readonly onCreateChild?: ScreenProps["onCreateChild"];
  /** Tabs of the detail after the record's fields (a work order's editor, a plan). */
  readonly detailTabs?: ScreenProps["detailTabs"];
  /** The screen's own buttons in its header, before the record's (a recall's scan). */
  readonly actions?: ScreenProps["actions"];
  /** False for records the program opens itself (a part's wait): no "Yeni". */
  readonly canCreate?: ScreenProps["canCreate"];
  /**
   * A new value reads the list and the open record again, keeping the selection and the tab
   * (the screen's own action changed rows); never remount the screen with a `key` for that.
   */
  readonly revision?: ScreenProps["revision"];
};

/**
 * A record's whole screen (app-kit's `RecordScreen`: list, search, filters, form, bin) over the
 * engine's channels: the pickers of its `ref` fields list the record they name, their names are
 * read by id, and its child records (an account's locations and persons) are its tabs. Its
 * words are the sector's (`TermsProvider`) unless a `term` is given.
 */
const ServiceRecordScreen = ({
  screen,
  invoke,
  ...props
}: ServiceRecordScreenProps): ReactElement => {
  const { record } = SERVICE_RECORD_SCREENS[screen] as {
    record: RecordDefinition;
  };
  const term = useTermLookup();
  const value = useMemo(() => {
    const children = Object.fromEntries(
      (record.children ?? []).map(({ record: id }) => {
        const definition = serviceRecord(id) as RecordDefinition;
        return [
          id,
          { definition, client: createRecordClient(definition, invoke) },
        ];
      })
    );
    return {
      childRecords: children,
      ...createRefLookups(invoke),
    };
  }, [invoke, record]);
  return (
    <RecordScreen
      definition={record}
      invoke={invoke}
      childRecords={value.childRecords}
      options={value.options}
      refLabels={value.refLabels}
      testId={`service-${screen}`}
      term={term}
      {...props}
    />
  );
};

export type { ServiceRecordScreenProps };
export { SERVICE_RECORD_SCREENS, ServiceRecordScreen };
