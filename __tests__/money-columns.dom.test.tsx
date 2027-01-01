import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { useMoneyColumns } from "../lib/react/pages/money-columns";
import type { Money } from "../lib/react/pages/money-columns";

vi.mock("../lib/react/kit", async (original) => ({
  ...(await original<object>()),
  useOpen: () => () => () => undefined,
}));

const movement = (over: Partial<Money>): Money => ({
  id: "m",
  date: "2027-01-01",
  account: "Kasa",
  kind: "expense",
  amount: -30_000,
  method: "cash",
  party: "Ali",
  customerId: null,
  balance: 4_024_000,
  description: "Avans",
  isReversal: false,
  isPaymentCancel: false,
  removed: 0,
  isTillEntry: false,
  isReversed: false,
  ...over,
});

/** What the list holds: how wide its words are, a day's data decides; the amounts stand all the same. */
const LISTS: readonly (readonly [string, readonly Money[]])[] = [
  ["an empty month", []],
  ["one short row", [movement({})]],
  [
    "long words",
    [
      movement({
        isTillEntry: true,
        party:
          "Küçükosmanoğulları Yedek Parça Sanayi ve Ticaret Limited Şirketi",
        description:
          "Dükkânın ocak ayı kirası ile geçen yıldan kalan elektrik borcu",
      }),
    ],
  ],
];

describe("the columns of Kasa ve banka", () => {
  it.each(LISTS)(
    "gives way in its free words before the amounts: %s",
    (_, rows) => {
      const { result } = renderHook(() =>
        useMoneyColumns(rows, () => undefined)
      );
      const keys = result.current.map(({ key }) => key);
      const beforeBalance = result.current.slice(0, keys.indexOf("balance"));
      const words = beforeBalance.filter(
        ({ key }) => key === "party" || key === "description"
      );
      expect(words.map(({ key }) => key)).toEqual(["party", "description"]);
      for (const { isWrapped } of words) expect(isWrapped).toBe(true);
      expect(
        result.current.filter(({ isMoney }) => isMoney).map(({ key }) => key)
      ).toEqual(["in", "out", "balance"]);
    }
  );
});
