import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { expect, it } from "vitest";

import { EARLIER_NOW, withEarlier } from "../support/earlier";
import { SLOW, valueOf } from "../support/world";

/**
 * A quote let off 10 % on its whole, the invoice made from it and an invoice with a discount of its
 * own, as domain-commercial-document 2.31.1 wrote and printed them: from 2.32 on a discount carried
 * over from a quote stands under the lines, but not on what was issued before.
 */
type Written = {
  readonly rows: Readonly<
    Record<string, readonly Readonly<Record<string, string | number>>[]>
  >;
  readonly papers: readonly {
    readonly output: string;
    readonly record: string;
    readonly text: string;
  }[];
};

const { rows, papers } = JSON.parse(
  readFileSync(
    join(import.meta.dirname, "..", "fixtures", "earlier-discounts.json"),
    "utf8"
  )
) as Written;

it(
  "prints what was issued with a discount on its whole as it was printed before",
  () => {
    withEarlier("16.0.4", (file) => {
      const db = new DatabaseSync(file);
      for (const [table, written] of Object.entries(rows))
        for (const row of written) {
          const columns = Object.keys(row);
          db.prepare(
            `INSERT INTO ${table} (${columns.join(", ")})
             VALUES (${columns.map(() => "?").join(", ")})`
          ).run(...Object.values(row));
        }
      db.close();
      const world = createTestWorld({ now: () => EARLIER_NOW, file });
      try {
        const now = papers.map(({ output, record }) => ({
          output,
          record,
          text: valueOf<{ html: string }>(
            world.call("outputs.render", { output, record, layout: "A4" })
          )
            .html.replace(/<style[\s\S]*?<\/style>/g, "")
            .replace(/<[^>]+>/g, " ")
            .replace(/\s+/g, " ")
            .trim(),
        }));
        expect(now).toEqual(papers);
      } finally {
        world.close();
      }
    });
  },
  SLOW
);
