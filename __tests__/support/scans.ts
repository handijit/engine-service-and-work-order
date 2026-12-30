import type { TestWorldOptions } from "@handijitcom/engine-service-and-work-order/testing";

/** The tables a workshop adds a row to with every job. */
const GROWING = [
  "asset_meter_reading",
  "commercialdocument_document",
  "commercialdocument_line",
  "party_movement",
  "stock_movement",
  "treasury_movement",
  "workorder_line",
  "workorder_work_order",
];

type Step = { id: number; parent: number; detail: string };

type Scan = {
  readonly table: string;
  readonly sql: string;
  /** Read whole again for every row of what is around it: a second a row in an old workshop's file. */
  readonly isPerRow: boolean;
};

const scansOf = (sql: string, steps: readonly Step[]): Scan[] =>
  steps.flatMap(({ detail, parent }) => {
    const name = /^SCAN (\w+)/u.exec(detail)?.[1];
    if (name === undefined) return [];
    let isPerRow = false;
    for (
      let above = steps.find(({ id }) => id === parent);
      above !== undefined;
      above = steps.find(({ id }) => id === above?.parent)
    )
      isPerRow ||= above.detail.startsWith("CORRELATED");
    return GROWING.filter(
      (table) =>
        table === name ||
        new RegExp(String.raw`\b${table}(?: AS)? ${name}\b`, "u").test(sql)
    ).map((table) => ({
      table,
      sql: sql.replaceAll(/\s+/gu, " ").trim(),
      isPerRow,
    }));
  });

/**
 * Watches a test world's queries for growing tables read from end to end, by an index or not:
 * `sector` goes into the world, `take` answers what was found since it was last asked.
 */
const scanWatch = (): {
  readonly sector: NonNullable<TestWorldOptions["sector"]>;
  readonly take: () => Scan[];
} => {
  let found: Scan[] = [];
  return {
    sector: {
      operations: ({ db: { raw } }) => {
        const prepare = raw.prepare.bind(raw);
        const asked = new Set<string>();
        raw.prepare = (sql: string) => {
          const statement = prepare(sql);
          if (!asked.has(sql) && /^\s*(?:SELECT|WITH)\b/iu.test(sql)) {
            asked.add(sql);
            found.push(
              ...scansOf(
                sql,
                prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as Step[]
              )
            );
          }
          return statement;
        };
        return {};
      },
    },
    take: () => {
      const taken = found;
      found = [];
      return taken;
    },
  };
};

export { scanWatch };
