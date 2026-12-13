import { searchText } from "@handijitcom/data";
import type { SqlConnection, SqlValue } from "@handijitcom/data/sqlite";

/** A piece of a WHERE clause and its parameters. */
type Clause = { readonly sql: string; readonly params: readonly SqlValue[] };

/**
 * The search of a list (data contract section 8.1): each folded word of the text must start a
 * word of the row's `search` column.
 */
const searchClause = (column: string, search: string): Clause => {
  const words = searchText(search)
    .split(" ")
    .filter((word) => word !== "");
  return {
    sql: words.map(() => `(' ' || ${column}) LIKE ?`).join(" AND "),
    params: words.map((word) => `% ${word}%`),
  };
};

/** Clauses joined with AND, an empty one left out. */
const allOf = (clauses: readonly Clause[]): Clause => {
  const used = clauses.filter((clause) => clause.sql !== "");
  return {
    // Every list passes its live-rows clause first, so one is always used.
    sql: used.map((clause) => `(${clause.sql})`).join(" AND "),
    params: used.flatMap((clause) => clause.params),
  };
};

/** `column IN (…)` for a filter's values; empty when the filter is not set. */
const inClause = (column: string, values: unknown): Clause => {
  const list = Array.isArray(values)
    ? values.filter((value): value is string => typeof value === "string")
    : [];
  return list.length === 0
    ? { sql: "", params: [] }
    : { sql: `${column} IN (${list.map(() => "?").join(", ")})`, params: list };
};

/** A page of rows and the count over every page, read with one WHERE clause. */
const readPage = <R>(
  db: SqlConnection,
  {
    select,
    selectParams = [],
    from,
    where,
    orderBy,
    offset,
    limit,
  }: {
    readonly select: string;
    /** The parameters of `select` itself, before the WHERE clause's. */
    readonly selectParams?: readonly SqlValue[];
    readonly from: string;
    readonly where: Clause;
    readonly orderBy: string;
    readonly offset: number;
    readonly limit: number;
  }
): { rows: R[]; total: number } => {
  const total = (
    db
      .prepare(`SELECT COUNT(*) AS count FROM ${from} WHERE ${where.sql}`)
      .get(...where.params) as { count: number }
  ).count;
  const rows = db
    .prepare(
      `SELECT ${select} FROM ${from} WHERE ${where.sql} ORDER BY ${orderBy} LIMIT ? OFFSET ?`
    )
    .all(...selectParams, ...where.params, limit, offset) as R[];
  return { rows, total };
};

export type { Clause };
export { allOf, inClause, readPage, searchClause };
