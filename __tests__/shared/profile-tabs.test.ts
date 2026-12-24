import {
  DEFAULT_PARTS_TABS,
  defineServiceProgram,
  inSentence,
  searchHintOf,
} from "@handijitcom/engine-service-and-work-order";
import { describe, expect, it } from "vitest";

const PROFILE = {
  sector: "test",
  terms: {},
  menu: ["today", "work-orders", "staff", "reports"] as const,
  intake: {
    title: "Cihaz kabul",
    codeLabel: "IMEI ya da seri no",
    codePlaceholder: "35 209900 176148 1",
    isVehicle: false,
    finishLabel: "Onarımı aç",
  },
  customerTabs: ["customers"] as const,
  modules: [] as const,
};

describe("a program's own tabs, intake fields and quality classes", () => {
  it("keeps the oto servis parts tabs as every program's default", () => {
    expect(DEFAULT_PARTS_TABS).toEqual([
      "products",
      "movements",
      "to-order",
      "orders",
      "receive",
    ]);
  });

  it("takes the program's parts tabs, each once", () => {
    expect(
      defineServiceProgram({
        ...PROFILE,
        partsTabs: ["products", "model-prices", "to-order", "orders"],
        qualityClasses: true,
      }).partsTabs
    ).toEqual(["products", "model-prices", "to-order", "orders"]);
    expect(() =>
      defineServiceProgram({
        ...PROFILE,
        partsTabs: ["products", "products"],
      })
    ).toThrow(/a parts tab twice/);
    expect(() =>
      defineServiceProgram({ ...PROFILE, partsTabs: ["prices" as never] })
    ).toThrow(/no parts tab "prices"/);
  });

  it("takes the program's intake fields by a plain key, each once", () => {
    const fields = [
      { key: "screen_lock", label: "Ekran kilidi", placeholder: "Şifre" },
    ];
    expect(
      defineServiceProgram({
        ...PROFILE,
        intake: { ...PROFILE.intake, fields },
      }).intake?.fields
    ).toEqual(fields);
    expect(() =>
      defineServiceProgram({
        ...PROFILE,
        intake: {
          ...PROFILE.intake,
          fields: [{ key: "Ekran kilidi", label: "Ekran kilidi" }],
        },
      })
    ).toThrow(/no intake field key "Ekran kilidi"/);
    expect(() =>
      defineServiceProgram({
        ...PROFILE,
        intake: { ...PROFILE.intake, fields: [...fields, ...fields] },
      })
    ).toThrow(/an intake field twice/);
  });

  it("names the identity inside a sentence and in a search hint", () => {
    expect(inSentence("Plaka")).toBe("plaka");
    expect(inSentence("İş emri")).toBe("iş emri");
    expect(inSentence("IMEI ya da seri no")).toBe("IMEI ya da seri no");
    expect(searchHintOf({ codeLabel: "Plaka" })).toBe("plaka");
    expect(
      searchHintOf({ codeLabel: "IMEI ya da seri no", searchHint: "IMEI" })
    ).toBe("IMEI");
  });
});
