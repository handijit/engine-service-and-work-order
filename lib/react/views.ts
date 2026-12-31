import type { Discount } from "@handijitcom/app-kit";
import {
  DEFAULT_PARTS_TABS,
  workOrderStatus,
  NO_OBJECT_CODE,
} from "@handijitcom/engine-service-and-work-order";
import type { ServiceProgramProfile } from "@handijitcom/engine-service-and-work-order";
import { formatMoney, formatPhone } from "@handijitcom/ui";

import type { Service } from "./kit";

/** A work order as `workorder.view.list` answers it. */
type WorkOrderRow = {
  readonly id: string;
  readonly version: number;
  readonly code: string;
  readonly status: string;
  /** Where the job is done: in the workshop, or at the customer's. */
  readonly flow: "workshop" | "field";
  readonly openedOn: string;
  readonly plannedStart: string | null;
  /** Who does it. */
  readonly staff: string;
  /** Null for a cancelled one: nobody owes it. */
  readonly total: number | null;
  /** What was done, in one line ("Yağ değişimi +2") and whole; null while nothing is written. */
  readonly work: string | null;
  readonly workAll: string | null;
  readonly meter: number | null;
  readonly paid: number;
  readonly remaining: number;
  readonly discount: Discount | null;
  readonly customerId: string | null;
  readonly customer: string;
  readonly phone: string;
  readonly objectId: string | null;
  readonly objectCode: string;
  readonly objectName: string;
  readonly typeName: string;
  readonly complaint: string;
};

/** A record's last job: its day, what was done and what it came to. */
type LastJob = {
  readonly id: string;
  readonly day: string;
  readonly work: string | null;
  readonly workAll: string | null;
  readonly total: number | null;
};

/** An object as `workorder.view.objects` answers it. */
type ObjectRow = {
  readonly id: string;
  readonly version: number;
  readonly code: string;
  readonly name: string;
  /** The object type's name (Kombi, Klima ünitesi). */
  readonly type: string;
  readonly ownerId: string | null;
  /** The customer record's version, for its phone typed in the list; 0 without a customer. */
  readonly ownerVersion: number;
  readonly owner: string;
  readonly phone: string;
  readonly lastVisit: string | null;
  readonly warrantyEndsOn: string | null;
  readonly year: number | null;
  readonly meter: number | null;
  readonly lastJob: LastJob | null;
  /** What its jobs came to in all, and what is still owed of them. */
  readonly spent: number;
  readonly remaining: number;
  readonly inspectionOn: string | null;
  readonly insuranceOn: string | null;
};

/** The states of a job that is not over. */
const OPEN_STATES = [
  "open",
  "in_progress",
  "awaiting_parts",
  "at_external_service",
  // An earlier version's job, its work ended and not handed over yet.
  "completed",
] as const;

/** The jobs waiting for a part, among the open ones: what Bugün counts and its list then shows. */
const WAITING_STATES = ["awaiting_parts"] as const;

/** A work order tab: its name and the states it holds (none: every job). */
type WorkOrderTab = {
  readonly id: "open" | "over" | "all";
  readonly label: string;
  readonly states?: readonly string[];
};

/** Whether the program's jobs are done at the customers' (it takes nothing in). */
const isFieldProgram = (
  profile: Pick<ServiceProgramProfile, "intake">
): boolean => profile.intake === undefined;

/**
 * Parça ve stok's tabs: after a program's orders, whom it buys from and what it owes them.
 */
const partsTabsOf = ({
  partsTabs = DEFAULT_PARTS_TABS,
}: Pick<ServiceProgramProfile, "partsTabs">): readonly string[] =>
  partsTabs.flatMap((tab) => (tab === "orders" ? [tab, "suppliers"] : [tab]));

/**
 * The list's tabs: a workshop's jobs are under way ("Onarımda", in the sector's word) or handed
 * over, a field program's open or done.
 */
const workOrderTabsOf = (
  profile: Pick<ServiceProgramProfile, "intake">,
  term: (key: string) => string
): readonly WorkOrderTab[] => {
  const isField = isFieldProgram(profile);
  return [
    {
      id: "open",
      label: isField ? "Açık" : term("workOrder.inProgress"),
      states: OPEN_STATES,
    },
    {
      id: "over",
      label: isField ? "Biten" : "Teslim edilen",
      states: ["delivered", "closed"],
    },
    { id: "all", label: "Tümü" },
  ];
};

/** Whether a job's discount may still change: not once it is handed over or given up. */
const isDiscountOpen = (row: Pick<WorkOrderRow, "status">): boolean =>
  !["completed", "delivered", "closed", "cancelled"].includes(row.status);

const countOf = (
  counts: Readonly<Record<string, number>>,
  states: readonly string[]
): number => states.reduce((sum, state) => sum + (counts[state] ?? 0), 0);

const listWorkOrders = (
  call: Service["call"],
  query: {
    readonly statuses?: readonly string[];
    readonly search?: string;
    readonly account?: string;
    readonly object?: string;
    /** By the day they are gone to. */
    readonly byDay?: boolean;
    readonly limit?: number;
  }
): Promise<{
  readonly rows: readonly WorkOrderRow[];
  readonly total: number;
}> =>
  call("workorder.view.list", {
    ...(query.statuses === undefined ? {} : { statuses: query.statuses }),
    ...(query.search === undefined || query.search === ""
      ? {}
      : { search: query.search }),
    ...(query.account === undefined ? {} : { account: query.account }),
    ...(query.object === undefined ? {} : { object: query.object }),
    ...(query.byDay === true ? { byDay: true } : {}),
    limit: query.limit ?? 200,
  });

/** Whether a job is still to be done or handed over. */
const isOpenJob = (status: string): boolean =>
  (OPEN_STATES as readonly string[]).includes(status);

/** A device named in place of the number it does not have. */
const isNamed = (code: string, name: string): boolean =>
  name !== "" && (code === "" || code === NO_OBJECT_CODE);

/** What an object is known by: its plate or number, else its name. */
const objectLead = (code: string, name: string): string =>
  isNamed(code, name) ? name : code;

/** "34 ABC 123 · Renault Clio": the object as people say it; a device without a number by its name. */
const objectText = (row: {
  readonly objectCode: string;
  readonly objectName: string;
}): string =>
  isNamed(row.objectCode, row.objectName)
    ? row.objectName
    : [row.objectCode, row.objectName]
        .filter((part) => part !== "")
        .join(" · ");

/** A phone as it is read; empty where there is none. */
const phoneText = (phone: string | null): string =>
  phone === null || phone === "" ? "" : formatPhone(phone);

/** Whether a field job is still to be gone to: done, waiting for its part or cancelled, it is not. */
const isToGo = ({
  workOrder,
}: {
  readonly workOrder: { readonly status: string };
}): boolean => ["open", "in_progress"].includes(workOrder.status);

/** One line of a work order's facts beside its references (the customer is a link). */
const workOrderMeta = (row: WorkOrderRow): string =>
  [
    row.phone === "" ? "" : formatPhone(row.phone),
    row.total === null ? "" : formatMoney(row.total),
  ]
    .filter((part) => part !== "")
    .join(" · ");

export type { LastJob, ObjectRow, WorkOrderRow };
export {
  countOf,
  isDiscountOpen,
  isFieldProgram,
  isOpenJob,
  isToGo,
  listWorkOrders,
  objectLead,
  objectText,
  phoneText,
  OPEN_STATES,
  partsTabsOf,
  WAITING_STATES,
  workOrderMeta,
  workOrderTabsOf,
  workOrderStatus,
};
