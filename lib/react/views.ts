import {
  DEFAULT_WORK_ORDER_TABS,
  workOrderStatus,
  workOrderTabId,
} from "@handijitcom/engine-service-and-work-order";
import type {
  ServiceProgramProfile,
  WorkOrderTabId,
} from "@handijitcom/engine-service-and-work-order";
import { formatMoney, formatPhone } from "@handijitcom/ui";

import type { Service } from "./kit";

/** A work order as `workorder.view.list` answers it. */
type WorkOrderRow = {
  readonly id: string;
  readonly version: number;
  readonly code: string;
  readonly status: string;
  readonly stage: string | null;
  readonly openedOn: string;
  readonly plannedStart: string | null;
  readonly total: number;
  readonly customerId: string | null;
  readonly customer: string;
  readonly phone: string;
  readonly objectId: string | null;
  readonly objectCode: string;
  readonly objectName: string;
  readonly typeName: string;
  readonly complaint: string;
};

/** An object as `workorder.view.objects` answers it. */
type ObjectRow = {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  /** The object type's name (Kombi, Klima ünitesi). */
  readonly type: string;
  readonly ownerId: string | null;
  readonly owner: string;
  readonly phone: string;
  readonly lastVisit: string | null;
};

/** The states of a work order that is still in the shop. */
const OPEN_STATES = [
  "open",
  "planned",
  "en_route",
  "in_progress",
  "awaiting_approval",
  "awaiting_parts",
  "at_external_service",
] as const;

/** A work order tab: its name and the states it holds. */
type WorkOrderTabSpec = {
  readonly id: WorkOrderTabId;
  readonly label: string;
  readonly states?: readonly string[];
  /** The work orders with a part that has arrived for them. */
  readonly partsArrived?: true;
};

/** Every work order tab the engine draws, by id; a profile picks and orders them. */
const WORK_ORDER_TAB_SPECS: Readonly<
  Record<WorkOrderTabId, Omit<WorkOrderTabSpec, "id">>
> = {
  open: { label: "İçeride", states: OPEN_STATES },
  approval: { label: "Onay bekleyen", states: ["awaiting_approval"] },
  parts: { label: "Parça bekleyen", states: ["awaiting_parts"] },
  arrived: { label: "Parçası gelen", partsArrived: true },
  external: { label: "Dış serviste", states: ["at_external_service"] },
  ready: { label: "Hazır", states: ["completed"] },
  deferred: { label: "Ertelenen" },
  all: { label: "Tümü" },
};

/** The program's work order tabs (`profile.workOrderTabs`, the oto servis tabs by default). */
const workOrderTabsOf = (
  profile: Pick<ServiceProgramProfile, "workOrderTabs">
): readonly WorkOrderTabSpec[] =>
  (profile.workOrderTabs ?? DEFAULT_WORK_ORDER_TABS).map((tab) => {
    const id = workOrderTabId(tab);
    return {
      id,
      ...WORK_ORDER_TAB_SPECS[id],
      ...(typeof tab === "string" ? {} : { label: tab.label }),
    };
  });

const countOf = (
  counts: Readonly<Record<string, number>>,
  states: readonly string[]
): number => states.reduce((sum, state) => sum + (counts[state] ?? 0), 0);

const listWorkOrders = (
  call: Service["call"],
  query: {
    readonly statuses?: readonly string[];
    readonly partsArrived?: boolean;
    readonly search?: string;
    readonly account?: string;
    readonly object?: string;
    readonly limit?: number;
  }
): Promise<{
  readonly rows: readonly WorkOrderRow[];
  readonly total: number;
}> =>
  call("workorder.view.list", {
    ...(query.statuses === undefined ? {} : { statuses: query.statuses }),
    ...(query.partsArrived === true ? { partsArrived: true } : {}),
    ...(query.search === undefined || query.search === ""
      ? {}
      : { search: query.search }),
    ...(query.account === undefined ? {} : { account: query.account }),
    ...(query.object === undefined ? {} : { object: query.object }),
    limit: query.limit ?? 200,
  });

/** "34 ABC 123 · Renault Clio": the object as people say it. */
const objectText = (row: {
  readonly objectCode: string;
  readonly objectName: string;
}): string =>
  [row.objectCode, row.objectName].filter((part) => part !== "").join(" · ");

/** One line of a work order's facts beside its references (the customer is a link). */
const workOrderMeta = (row: WorkOrderRow): string =>
  [row.phone === "" ? "" : formatPhone(row.phone), formatMoney(row.total)]
    .filter((part) => part !== "")
    .join(" · ");

export type { ObjectRow, WorkOrderRow, WorkOrderTabSpec };
export {
  countOf,
  listWorkOrders,
  objectText,
  OPEN_STATES,
  workOrderMeta,
  workOrderTabsOf,
  workOrderStatus,
};
