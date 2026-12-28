import { instantToZonedTime } from "@handijitcom/date";

import type { ServiceWorld } from "./world";

/** Which of a record's slips: its paper ("release"), and the giving it belongs to (a delivery). */
type SlipOf = { readonly kind: string; readonly given: string };

/** A slip that was given: its name and the day it was printed. */
type Slip = { readonly slip: string; readonly issuedOn: string };

type KeptSlip = Slip & { readonly data: unknown };

type Slips = {
  /** The record's slips of a kind as they were given, the last first. */
  readonly given: (
    output: string,
    record: string,
    kind: string
  ) => readonly KeptSlip[];
  /**
   * The slip a printout is of (`params.slip`): the one named, a new one (`"new"`), else the last
   * given for the same giving, else the first.
   */
  readonly nameOf: (
    output: string,
    record: string,
    of: SlipOf,
    asked: unknown
  ) => string;
};

/**
 * What a slip says of the paper, its choices, the money and the day, and the complaint's category an
 * earlier version printed: never a correction of the job.
 */
const PASSING = new Set([
  "company",
  "document",
  "documentChoices",
  "account",
  "issuedOn",
  "complaintCategory",
]);

const isFields = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether what was printed reads otherwise now; what the paper gained since does not count. */
const differs = (printed: unknown, now: unknown): boolean => {
  if (Array.isArray(printed))
    return (
      !Array.isArray(now) ||
      printed.length !== now.length ||
      printed.some((each, index) => differs(each, now[index]))
    );
  if (isFields(printed))
    return (
      !isFields(now) ||
      Object.entries(printed).some(([key, value]) => differs(value, now[key]))
    );
  return printed !== (now ?? null);
};

/** Whether the job was changed since its slip was given. */
const isCorrected = (
  printed: unknown,
  now: Readonly<Record<string, unknown>>
): boolean =>
  differs(
    Object.fromEntries(
      Object.entries(printed as Record<string, unknown>).filter(
        ([key]) => !PASSING.has(key)
      )
    ),
    now
  );

/**
 * The slips given of a job (the intake, the delivery and the custody slips): each is kept as it was
 * printed (doc-template's kept printouts), under its kind, its giving and its number. A corrected
 * job gives a new one beside it; the old one is printed again as it was.
 */
const createSlips = (world: ServiceWorld): Slips => {
  const given: Slips["given"] = (output, record, kind) =>
    (
      world.engine.context.db
        .prepare(
          `SELECT document, data, created_at FROM doctemplate_print
            WHERE deleted_at IS NULL AND output = ? AND record_id = ?
              AND substr(document, 1, ?) = ? ORDER BY created_at DESC, id DESC`
        )
        .all(output, record, kind.length + 1, `${kind}|`) as {
        document: string;
        data: string;
        created_at: string;
      }[]
    ).map(({ document, data, created_at }) => ({
      slip: document,
      issuedOn: instantToZonedTime(Date.parse(created_at), {
        timeZone: world.timeZone,
      }).date,
      data: JSON.parse(data) as unknown,
    }));
  return {
    given,
    nameOf: (output, record, { kind, given: giving }, asked) => {
      const base = `${kind}|${giving}|`;
      const slips = given(output, record, kind);
      const named = slips.find((each) => each.slip === asked);
      if (named !== undefined) return named.slip;
      const same = slips.filter((each) => each.slip.startsWith(base));
      return same.length > 0 && asked !== "new"
        ? (same[0] as KeptSlip).slip
        : `${base}${String(same.length + 1)}`;
    },
  };
};

export type { Slip, SlipOf, Slips };
export { createSlips, isCorrected };
