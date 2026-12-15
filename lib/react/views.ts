import { workOrderStatus } from "@handijitcom/engine-service-and-work-order";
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

/** The work orders' tabs and the states each holds. */
const WORK_ORDER_TABS: readonly {
  readonly id: string;
  readonly label: string;
  readonly states?: readonly string[];
  /** The work orders with a part that has arrived for them. */
  readonly partsArrived?: true;
}[] = [
  { id: "open", label: "İçeride", states: OPEN_STATES },
  { id: "approval", label: "Onay bekleyen", states: ["awaiting_approval"] },
  { id: "parts", label: "Parça bekleyen", states: ["awaiting_parts"] },
  { id: "arrived", label: "Parçası gelen", partsArrived: true },
  { id: "ready", label: "Hazır", states: ["completed"] },
  { id: "deferred", label: "Ertelenen" },
  { id: "all", label: "Tümü" },
];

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

/** One line of a work order's facts beside its references (the customer is a link, R5). */
const workOrderMeta = (row: WorkOrderRow): string =>
  [row.phone === "" ? "" : formatPhone(row.phone), formatMoney(row.total)]
    .filter((part) => part !== "")
    .join(" · ");

export type { ObjectRow, WorkOrderRow };
export {
  countOf,
  listWorkOrders,
  objectText,
  OPEN_STATES,
  WORK_ORDER_TABS,
  workOrderMeta,
  workOrderStatus,
};
