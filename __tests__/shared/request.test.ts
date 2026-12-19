import {
  DEFAULT_PRIORITY_RULES,
  DEFAULT_TRIAGE,
  OPEN_REQUEST_STATUSES,
  REQUEST_GRADE_ORDER,
  REQUEST_GRADES,
  REQUEST_STATUSES,
  SERVICE_SETTINGS,
  triageFact,
  triageFacts,
  triageWarnings,
} from "@handijitcom/engine-service-and-work-order";
import type { TriageField } from "@handijitcom/engine-service-and-work-order";
import { describe, expect, it } from "vitest";

// Section 5.2 request, section 8 `priorityRules`: the call's statuses, grades and triage.
describe("the request module's pure part", () => {
  it("names the statuses and grades in the screens' tones, urgent the only red", () => {
    expect(REQUEST_STATUSES.converted.tone).toBe("success");
    expect(OPEN_REQUEST_STATUSES).toEqual([
      "new",
      "awaiting_appointment",
      "callback",
    ]);
    expect(
      REQUEST_GRADE_ORDER.filter(
        (grade) => REQUEST_GRADES[grade].tone === "danger"
      )
    ).toEqual(["urgent"]);
  });

  it("makes facts of a triage and says the warnings its answers raise", () => {
    expect(triageFact("urgency")).toBe("triage.urgency");
    expect(triageFacts({ urgency: "urgent", gas_smell: true })).toEqual({
      "triage.urgency": "urgent",
      "triage.gas_smell": true,
    });
    const fields: TriageField[] = [
      ...DEFAULT_TRIAGE,
      {
        key: "gas_smell",
        label: "Gaz kokusu var",
        kind: "flag",
        warning: { when: "true", text: "Acil hattı arayın." },
      },
    ];
    expect(triageWarnings(fields, { urgency: "urgent" })).toEqual([]);
    expect(triageWarnings(fields, { gas_smell: true })).toEqual([
      "Acil hattı arayın.",
    ]);
    expect(triageWarnings(fields, { gas_smell: false })).toEqual([]);
    // The engine's defaults: its triage and rules are the settings' own.
    expect(SERVICE_SETTINGS["request.triage"]).toEqual(DEFAULT_TRIAGE);
    expect(SERVICE_SETTINGS["request.priorityRules"]).toEqual(
      DEFAULT_PRIORITY_RULES
    );
  });
});
