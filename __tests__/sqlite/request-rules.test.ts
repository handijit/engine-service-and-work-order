import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, describe, expect, it } from "vitest";

import { refusalOf, valueOf } from "../support/world";

type Rule = {
  id: string;
  version: number;
  field: string;
  value: string;
  condition: string;
  points: number;
  description: string;
  active: boolean;
};
type Rules = {
  rows: Rule[];
  questions: {
    field: string;
    label: string;
    answers: { value: string; label: string }[];
  }[];
  thresholds: { urgent: number; high: number; normal: number };
  waiting: { pointsPerHour: number; maxPoints: number };
};

let world: TestWorld;
afterEach(() => {
  world.close();
});

/** A kombi servis's triage: a heating question and the gas smell flag, with their rules. */
const KOMBI = {
  settings: {
    "request.triage": [
      {
        key: "isinma",
        label: "Isınma",
        kind: "choice",
        options: [
          { value: "yok", label: "Hiç ısıtmıyor" },
          { value: "az", label: "Az ısıtıyor" },
        ],
      },
      { key: "gaz_kokusu", label: "Gaz kokusu", kind: "flag" },
      { key: "ozel", label: "Bilinmeyen soru", kind: "choice" },
    ],
    "request.priorityRules": [
      {
        field: "triage.isinma",
        value: "yok",
        points: 40,
        description: "Isınma yok",
      },
      {
        field: "triage.gaz_kokusu",
        value: "true",
        points: 100,
        description: "Gaz kokusu",
      },
      {
        field: "triage.gaz_kokusu",
        value: "false",
        points: 0,
        description: "Gaz kokusu yok",
      },
      {
        field: "channel",
        value: "phone",
        points: 5,
        description: "Telefonla gelen",
      },
      {
        field: "triage.isinma",
        value: "bilinmiyor",
        points: 1,
        description: "Bilinmeyen cevap",
      },
    ],
  },
};

const rules = (): Rules => valueOf<Rules>(world.call("request.rule.list", {}));
const ruleOf = (description: string): Rule =>
  rules().rows.find((rule) => rule.description === description) as Rule;

// Ayarlar › Öncelik kuralları (kombi servis ux section 1.4).
describe("Öncelik kuralları", () => {
  it("lists the rules in the call form's words, with the grades and the waiting", () => {
    world = createTestWorld({
      now: () => Date.parse("2026-12-18T09:00:00.000Z"),
      sector: KOMBI as never,
    });
    const listed = rules();
    expect(
      Object.fromEntries(
        listed.rows.map((rule) => [rule.description, rule.condition])
      )
    ).toEqual({
      "Isınma yok": "Isınma: Hiç ısıtmıyor",
      "Gaz kokusu": "Gaz kokusu: Evet",
      "Gaz kokusu yok": "Gaz kokusu: Hayır",
      "Telefonla gelen": "channel: phone",
      "Bilinmeyen cevap": "Isınma: bilinmiyor",
    });
    expect(listed.questions).toEqual([
      {
        field: "triage.isinma",
        label: "Isınma",
        answers: [
          { value: "yok", label: "Hiç ısıtmıyor" },
          { value: "az", label: "Az ısıtıyor" },
        ],
      },
      {
        field: "triage.gaz_kokusu",
        label: "Gaz kokusu",
        answers: [{ value: "true", label: "Evet" }],
      },
      { field: "triage.ozel", label: "Bilinmeyen soru", answers: [] },
    ]);
    expect(listed.thresholds).toEqual({ urgent: 80, high: 50, normal: 20 });
    expect(listed.waiting).toEqual({ pointsPerHour: 1, maxPoints: 48 });
  });

  it("changes a rule's points, turns one off, adds one, and scores the open calls again", () => {
    world = createTestWorld({
      now: () => Date.parse("2026-12-18T09:00:00.000Z"),
      sector: KOMBI as never,
    });
    const { id } = valueOf<{ id: string }>(
      world.call("request.create", {
        name: "Ayşe Yılmaz",
        description: "Kombi az ısıtıyor",
        triage: { isinma: "az", gaz_kokusu: false },
      })
    );
    const grade = (): string =>
      valueOf<{ grade: string; score: number }>(
        world.call("request.get", { id })
      ).grade;
    expect(grade()).toBe("low");
    // A new rule for "Az ısıtıyor": the waiting call is high at once.
    valueOf(
      world.call("request.rule.save", {
        field: "triage.isinma",
        value: "az",
        points: 60,
        description: "Az ısıtıyor",
        active: true,
      })
    );
    expect(ruleOf("Az ısıtıyor").condition).toBe("Isınma: Az ısıtıyor");
    expect(grade()).toBe("high");
    // Its points raised: urgent; turned off: low again.
    const rule = ruleOf("Az ısıtıyor");
    valueOf(
      world.call("request.rule.save", {
        id: rule.id,
        version: rule.version,
        field: rule.field,
        value: rule.value,
        points: 85,
        description: rule.description,
        active: true,
      })
    );
    expect(grade()).toBe("urgent");
    const raised = ruleOf("Az ısıtıyor");
    valueOf(
      world.call("request.rule.save", {
        id: raised.id,
        version: raised.version,
        field: raised.field,
        value: raised.value,
        points: 85,
        description: raised.description,
        active: false,
      })
    );
    expect(ruleOf("Az ısıtıyor")).toMatchObject({ points: 85, active: false });
    expect(grade()).toBe("low");
    // A rule needs its description.
    expect(
      refusalOf(
        world.call("request.rule.save", {
          field: "triage.isinma",
          value: "yok",
          points: 10,
          description: " ",
          active: true,
        })
      )
    ).toMatchObject({ code: "INVALID" });
  });
});
