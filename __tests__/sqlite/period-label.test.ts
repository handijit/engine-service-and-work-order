import { describe, expect, it } from "vitest";

import { periodLabel } from "../../lib/sqlite/modules/commission";

describe("a commission period's default name", () => {
  it("is the month for a whole month and the days otherwise", () => {
    expect(periodLabel("2026-02-01", "2026-02-28")).toBe("Şubat 2026");
    expect(periodLabel("2028-02-01", "2028-02-29")).toBe("Şubat 2028");
    expect(periodLabel("2026-12-01", "2026-12-15")).toBe(
      "01.12.2026 – 15.12.2026"
    );
    expect(periodLabel("2026-12-02", "2026-12-31")).toBe(
      "02.12.2026 – 31.12.2026"
    );
  });
});
