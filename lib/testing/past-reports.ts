import type {
  FilterValues,
  ReportFilter,
  ReportPage,
} from "@handijitcom/report";

import type { TestWorld } from "./world";

/**
 * The reports that tell how things stand today, whatever period they are filtered by (their period
 * only picks the records): never compared with what they said before.
 */
const STATE_REPORTS: Readonly<Record<string, string>> = Object.freeze({
  R02: "the jobs open now",
  R10: "what is coming, by the plans as they are now",
  R12: "the contracts' ends, with the days left from today",
  R22: "what is on the shelves now",
  R25: "what is still owed of the contracts' fees",
  R26: "what is still owed of the jobs with a deposit or an invoice",
});

/**
 * The reports that follow their records to the end (a part ordered and then come, a visit planned
 * and then made): a record of the period never leaves it and none joins it, but its state goes on.
 */
const FOLLOWED_REPORTS: Readonly<Record<string, string>> = Object.freeze({
  R04: "each part waited for, until it comes",
  R11: "each reminder, until it is a job",
  R13: "each visit of the plan, until it is made",
});

/** The part of a report that is of its period alone: the rest of R37 is what is below zero now. */
const PART: Readonly<Record<string, FilterValues>> = Object.freeze({
  R37: { kind: "correction" },
});

type PastReports = Readonly<Record<string, readonly unknown[]>>;

const ask = <T>(world: TestWorld, channel: string, input?: unknown): T => {
  const answer = world.call<{ ok: boolean; value?: T; message?: string }>(
    channel,
    input
  );
  if (!answer.ok) throw new Error(`${channel}: ${String(answer.message)}`);
  return answer.value as T;
};

/**
 * What every registered report with a period says of `period`, the engine's and the sector's, by its
 * code: the guard of the rule "a day already told never changes". Read before and after later work,
 * the two are equal. A report is held to it unless it is named above, so a new one is from its first
 * day on.
 */
const readPastReports = (
  world: TestWorld,
  period: { readonly from: string; readonly to: string }
): PastReports => {
  const groups = ask<{ reports: { id: string; code: string }[] }[]>(
    world,
    "dashboard.report.list"
  );
  return Object.fromEntries(
    groups
      .flatMap((group) => group.reports)
      .filter(({ code }) => !Object.hasOwn(STATE_REPORTS, code))
      .flatMap(({ id, code }) => {
        const { definition } = ask<{
          definition: { filters?: readonly ReportFilter[] };
        }>(world, "dashboard.report.get", { id });
        if (definition.filters?.some(({ key }) => key === "period") !== true)
          return [];
        const { rows, total } = ask<ReportPage>(
          world,
          "dashboard.report.page",
          {
            id,
            request: {
              filters: { period, ...PART[code] },
              grouping: null,
              limit: 2000,
            },
          }
        );
        if (rows.length !== total)
          throw new Error(`${code}: more rows than one page holds`);
        const isFollowed = Object.hasOwn(FOLLOWED_REPORTS, code);
        const said = rows
          .map(({ key, values }) => JSON.stringify(isFollowed ? key : values))
          .sort()
          .map((row) => JSON.parse(row) as unknown);
        return [[code, said] as const];
      })
  );
};

export type { PastReports };
export { FOLLOWED_REPORTS, readPastReports, STATE_REPORTS };
