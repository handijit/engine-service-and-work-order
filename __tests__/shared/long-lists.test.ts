import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

/** The lists a business fills for years. */
const GROWING = [
  "billing.debtors",
  "billing.invoice:list",
  "billing.invoice.unpaid",
  "billing.movements",
  "catalog.product:list",
  "party.account:list",
  "parts.purchase-order:list",
  "planning.appointment:list",
  "recall.recall:list",
  "request.queue",
  "safekeeping.view.list",
  "sales.quote.list",
  "workorder.deferred.list",
  "workorder.external.list",
  "workorder.view.collections",
  "workorder.view.list",
  "workorder.view.objects",
  "workorder.view.stockMovements",
];

// A page that reads a fixed 300 rows of one hides the rest without a word: `useRows` reads on and
// says how many there are. A choice asked as the user types may read a few (at most 50), a
// record's own rows the most there are (1,000).
it("reads the lists that grow through useRows, never a fixed part of one", () => {
  const folder = join(import.meta.dirname, "../../lib/react/pages");
  const cut = readdirSync(folder).flatMap((file) =>
    [
      ...readFileSync(join(folder, file), "utf8").matchAll(
        /"([\w.:-]+)",\s*\{(?:(?!\bcall\b)[^;])*?\blimit: (\d+)/gu
      ),
    ]
      .filter(
        ([, channel, limit]) =>
          GROWING.includes(channel ?? "") &&
          Number(limit) > 50 &&
          Number(limit) < 1000
      )
      .map(([, channel, limit]) => `${file}: ${channel ?? ""} ${limit ?? ""}`)
  );
  expect(cut).toEqual([]);
});
