import {
  accrualStatus,
  CONTRACT_STATUS_OPTIONS,
  contractStatus,
  frequencyOfRule,
  monthLabel,
  monthsOf,
  PAYMENT_TERM_OPTIONS,
  periodRule,
  VISIT_FREQUENCY_OPTIONS,
  visitStatus,
  yearlyFee,
} from "@handijitcom/engine-service-and-work-order";
import { describe, expect, it } from "vitest";

// The contract module's words and rules (section 5.2 `contract`, ux section 3).
describe("the contract's words and rules", () => {
  it("names each shown status with its tone, an unknown one as it is", () => {
    expect(contractStatus("overdue")).toEqual({
      label: "Ödemesi gecikti",
      tone: "danger",
    });
    expect(contractStatus("renewal_due").tone).toBe("warning");
    expect(contractStatus("renewed").tone).toBe("success");
    expect(contractStatus("active").tone).toBe("info");
    expect(contractStatus("odd")).toEqual({ label: "odd", tone: "neutral" });
    expect(contractStatus(null)).toEqual({ label: "–", tone: "neutral" });
    expect(CONTRACT_STATUS_OPTIONS.map((option) => option.label)).toEqual([
      "Taslak",
      "Yürürlükte",
      "Yenileme yaklaşıyor",
      "Yenilendi",
      "Ödemesi gecikti",
      "Bitti",
      "Feshedildi",
      "Yenilenmedi",
    ]);
  });

  it("names a visit's status and an accrual line's state", () => {
    expect(visitStatus("done")).toEqual({ label: "Yapıldı", tone: "success" });
    expect(visitStatus("missed").tone).toBe("danger");
    expect(visitStatus(undefined)).toEqual({ label: "–", tone: "neutral" });
    expect(visitStatus("odd").label).toBe("odd");
    const today = "2026-11-12";
    expect(accrualStatus({ open: 0, dueOn: "2026-11-01", today })).toEqual({
      label: "Ödendi",
      tone: "success",
    });
    expect(accrualStatus({ open: 100, dueOn: "2026-11-01", today })).toEqual({
      label: "Gecikti",
      tone: "danger",
    });
    expect(accrualStatus({ open: 100, dueOn: "2026-11-30", today })).toEqual({
      label: "Ödenmedi",
      tone: "warning",
    });
  });

  it("makes a period's rule and reads a rule back as a frequency", () => {
    expect(periodRule(12, "2026-12-01", true)).toEqual({
      schema: 1,
      frequency: "yearly",
      start: "2026-12-01",
      nonBusinessDay: { action: "forward" },
    });
    expect(periodRule(3, "2026-12-01", false)).toEqual({
      schema: 1,
      frequency: "monthly",
      interval: 3,
      start: "2026-12-01",
    });
    expect(frequencyOfRule(periodRule(12, "2026-12-01", true))).toBe("yearly");
    expect(frequencyOfRule(periodRule(6, "2026-12-01", true))).toBe(
      "semiannual"
    );
    expect(frequencyOfRule({ frequency: "monthly" })).toBe("monthly");
    expect(frequencyOfRule({ frequency: "yearly", interval: 2 })).toBeNull();
    expect(frequencyOfRule({ frequency: "weekly" })).toBeNull();
    expect(frequencyOfRule({ frequency: "monthly", interval: 5 })).toBeNull();
    expect(frequencyOfRule(null)).toBeNull();
    expect(frequencyOfRule("yearly")).toBeNull();
    expect(monthsOf(PAYMENT_TERM_OPTIONS, "quarterly")).toBe(3);
    expect(monthsOf(VISIT_FREQUENCY_OPTIONS, "weekly")).toBeNull();
  });

  it("writes a month in words", () => {
    expect(monthLabel("2026-12")).toBe("Aralık 2026");
    expect(monthLabel("2027-01")).toBe("Ocak 2027");
    expect(monthLabel("2027-13")).toBe("2027-13");
  });
});

describe("a period's fee in a year", () => {
  it("is taken as many times as the period comes, once for an unknown one", () => {
    expect(
      ["monthly", "quarterly", "yearly", "yok"].map((terms) =>
        yearlyFee(100, terms)
      )
    ).toEqual([1200, 400, 100, 100]);
  });
});
