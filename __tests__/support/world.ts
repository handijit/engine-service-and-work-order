import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { initialValues } from "@handijitcom/report";
import type {
  FilterValues,
  ReportDefinition,
  ReportPage,
} from "@handijitcom/report";
import { expect } from "vitest";

/** SQLite worlds are slow on CI: every test of one gets this much. */
const SLOW = 60_000;

type Row = Record<string, unknown> & { id: string; version: number };

/** A record answer's row; a refusal fails the test with its message. */
const rowOf = (answer: unknown): Row => {
  const { ok, row, message } = answer as {
    ok: boolean;
    row: Row;
    message?: string;
  };
  expect(ok, message).toBe(true);
  return row;
};

/** A hand-written operation's value; a refusal fails the test. */
const valueOf = <T = unknown>(answer: unknown): T => {
  const { ok, value, message, code, details, fields } = answer as {
    ok: boolean;
    value: T;
    message?: string;
    code?: string;
    details?: unknown;
    fields?: unknown;
  };
  expect(
    ok,
    ok ? undefined : JSON.stringify({ message, code, details, fields })
  ).toBe(true);
  return value;
};

/** A refusal's code and reason. */
const refusalOf = (
  answer: unknown
): { code: string; reason: unknown; fields: string[] } => {
  const { ok, code, details, fields } = answer as {
    ok: boolean;
    code: string;
    details: { reason?: unknown };
    fields: { field: string }[];
  };
  expect(ok).toBe(false);
  return {
    code,
    reason: details.reason,
    fields: fields.map((issue) => issue.field),
  };
};

/** A question the write asks before it goes on: the word that says yes, and its text. */
const questionOf = (answer: unknown): { accept: unknown; message: string } => {
  const { ok, message, details } = answer as {
    ok: boolean;
    message: string;
    details: { accept?: unknown };
  };
  expect(ok).toBe(false);
  return { accept: details.accept, message };
};

/** Saves a record and answers its row. */
const save = (world: TestWorld, channel: string, input: object): Row =>
  rowOf(world.call(`${channel}:save`, input));

/** A job's one labour amount (`Price4`), its staff member and what was done. */
const setLabour = (
  world: TestWorld,
  workOrder: string,
  change: {
    name?: string;
    unitPrice?: number;
    employee?: string | null;
    workDone?: string;
  }
): string =>
  valueOf<{ labour: string }>(
    world.call("workorder.labour.save", { workOrder, ...change })
  ).labour;

type Delivered = {
  status: string;
  kept: string[];
  receipt: string | null;
  invoices: string[];
  warnings: string[];
  prints: { output: string; record: string }[];
};

/** `workorder.deliver`'s input; `vatIncluded` is written on the job before it. */
type Delivery = {
  readonly vatIncluded?: boolean;
  readonly [field: string]: unknown;
};

/** Teslim et on a job as it stands: nothing paid and no invoice unless said. */
const deliver = (
  world: TestWorld,
  workOrder: string,
  { vatIncluded, ...input }: Delivery = {}
): Delivered => {
  // The job's own choice, at the top of its screen.
  if (vatIncluded !== undefined)
    valueOf(world.call("workorder.change", { workOrder, vatIncluded }));
  const { version } = valueOf<{ version: number }>(
    world.call("workorder.delivery", { workOrder })
  );
  return valueOf<Delivered>(
    world.call("workorder.deliver", { workOrder, version, ...input })
  );
};

/** A writable connection to the world's file, for a test that sets up what no operation makes. */
const writer = (world: TestWorld): DatabaseSync =>
  new DatabaseSync(join(world.directory, "data", "service.db"));

/**
 * A report's first page (`dashboard.report.page`) by its section 6.5 code (`R04`): the filters
 * it opens with, a period left open (a required one from 2000 to 2100's first days), and these.
 */
const reportPage = (
  world: TestWorld,
  code: string,
  filters: FilterValues = {}
): ReportPage => {
  const id = `service.${code.toLowerCase()}`;
  const opened = valueOf<{ definition: ReportDefinition; today: string }>(
    world.call("dashboard.report.get", { id })
  );
  const required =
    opened.definition.filters?.find((each) => each.key === "period")
      ?.required === true;
  return valueOf<ReportPage>(
    world.call("dashboard.report.page", {
      id,
      request: {
        filters: {
          ...initialValues(opened.definition, opened.today),
          period: required
            ? { from: `${opened.today.slice(0, 4)}-01-01`, to: opened.today }
            : null,
          ...filters,
        },
        limit: 2000,
      },
    })
  );
};

/** A report page's rows' values. */
const reportRows = (
  world: TestWorld,
  code: string,
  filters?: FilterValues
): Record<string, unknown>[] =>
  reportPage(world, code, filters).rows.map((row) => row.values);

export {
  questionOf,
  deliver,
  refusalOf,
  reportPage,
  reportRows,
  rowOf,
  save,
  setLabour,
  SLOW,
  valueOf,
  writer,
};
export type { Row };
