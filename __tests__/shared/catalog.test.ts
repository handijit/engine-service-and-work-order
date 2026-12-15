import {
  ACCOUNT,
  assertModuleSet,
  isServiceRefusal,
  modulePermissions,
  moduleSetGaps,
  SERVICE_BUILT_MODULES,
  SERVICE_INTERNAL_CHANNELS,
  SERVICE_MODULE_CODES,
  SERVICE_MODULES,
  SERVICE_OPERATIONS,
  SERVICE_PERMISSION_SPECS,
  SERVICE_PERMISSIONS,
  SERVICE_RECORDS,
  SERVICE_REFUSAL_CODES,
  SERVICE_TERMS,
  SERVICE_TEXTS,
  SERVICE_TRIAL_COUNTERS,
  TASK_KIND_OPTIONS,
  serviceChannelRules,
  serviceChannels,
  serviceError,
  serviceRecord,
  serviceTexts,
  assertSectorTerms,
  TERM_FORMS,
  termGaps,
  termLookupOf,
  termOf,
} from "@handijitcom/engine-service-and-work-order";
import { assertChannelCoverage } from "@handijitcom/access";
import { describe, expect, it } from "vitest";

describe("the module catalog (engine document section 2)", () => {
  it("has the 29 modules with their waves, the edges pointing only at known modules", () => {
    expect(SERVICE_MODULE_CODES).toHaveLength(29);
    expect(
      SERVICE_MODULE_CODES.filter((code) => SERVICE_MODULES[code]?.wave === 2)
    ).toEqual(["request", "warranty", "contract", "sales", "field"]);
    for (const code of SERVICE_MODULE_CODES) {
      const spec = SERVICE_MODULES[code];
      for (const edge of [...(spec?.requires ?? []), ...(spec?.optional ?? [])])
        expect(SERVICE_MODULE_CODES).toContain(edge);
    }
    expect(SERVICE_MODULES.sample?.optional).toHaveLength(25);
    // Personel (7.0): the staff ledger pays through billing's till and bank.
    expect(SERVICE_MODULES.personnel).toMatchObject({
      requires: ["core", "staff", "billing"],
      optional: ["commission", "planning"],
      wave: 1,
    });
  });

  it("is acyclic along the required edges", () => {
    const visiting = new Set<string>();
    const done = new Set<string>();
    const visit = (code: string): void => {
      if (done.has(code)) return;
      expect(visiting.has(code)).toBe(false);
      visiting.add(code);
      for (const edge of SERVICE_MODULES[code]?.requires ?? []) visit(edge);
      visiting.delete(code);
      done.add(code);
    };
    SERVICE_MODULE_CODES.forEach(visit);
  });

  it("finds a set closed (every module on, oto servis's 24) or names each gap (S31)", () => {
    expect(moduleSetGaps(SERVICE_MODULE_CODES)).toEqual([]);
    const otoServis = SERVICE_MODULE_CODES.filter(
      (code) => SERVICE_MODULES[code]?.wave === 1
    );
    expect(otoServis).toHaveLength(24);
    expect(moduleSetGaps(otoServis)).toEqual([]);
    expect(moduleSetGaps(["core", "vehicle", "lift"])).toEqual([
      { module: "vehicle", missing: ["asset"] },
      { module: "lift", missing: ["lift"] },
    ]);
    expect(() => assertModuleSet(SERVICE_BUILT_MODULES)).not.toThrow();
    expect(() => assertModuleSet(["core", "workorder"])).toThrow(
      'the module set is not closed: workorder needs "party", "asset", "forms", "catalog", "attachments", "messaging"'
    );
  });
});

describe("no complaints (7.0.0, the owner's decision of 15 Dec 2026)", () => {
  it("has no feedback module, channel, permission, term, record or task kind", () => {
    expect(SERVICE_MODULE_CODES).not.toContain("feedback");
    expect(SERVICE_BUILT_MODULES).not.toContain("feedback");
    expect(SERVICE_MODULES.feedback).toBeUndefined();
    expect(
      Object.keys(SERVICE_OPERATIONS).filter((name) =>
        name.startsWith("feedback.")
      )
    ).toEqual([]);
    expect(
      serviceChannels().filter((name) => name.startsWith("feedback."))
    ).toEqual([]);
    expect(
      SERVICE_PERMISSION_SPECS.filter((spec) =>
        spec.key.startsWith("service.feedback.")
      )
    ).toEqual([]);
    expect(SERVICE_PERMISSIONS.has("service.feedback.read")).toBe(false);
    expect(SERVICE_RECORDS.map((record) => record.module)).not.toContain(
      "feedback"
    );
    expect(serviceRecord("complaint")).toBeUndefined();
    expect(
      Object.keys(SERVICE_TERMS).filter((key) => key.startsWith("complaint"))
    ).toEqual([]);
    expect(TASK_KIND_OPTIONS.map((kind) => kind.value)).not.toContain(
      "feedback.complaint"
    );
  });
});

describe("the pure surface", () => {
  it("refuses with the engine's codes", () => {
    const error = serviceError("BLOCKED", "Olmaz.", {
      details: { reason: "labelMismatch" },
    });
    expect(isServiceRefusal(error)).toBe(true);
    expect(isServiceRefusal(new Error("x"))).toBe(false);
    expect({ code: error.code, details: error.details }).toEqual({
      code: "BLOCKED",
      details: { reason: "labelMismatch" },
    });
    expect(SERVICE_REFUSAL_CODES).toContain("PERIOD_LOCKED");
  });

  it("says each word in the sector's words first", () => {
    const term = termOf({ object: "Araç" });
    expect([term("object"), term("account"), term("lift")]).toEqual([
      "Araç",
      "Müşteri",
      "lift",
    ]);
    expect(termOf()("object")).toBe(SERVICE_TERMS.object);
    // app-kit's lookup: no word is undefined, so it says "kaydı" for a missing accusative.
    expect(termLookupOf({ object: "Araç" })("object")).toBe("Araç");
    expect(termLookupOf()("appointment.acc")).toBe("randevuyu");
    expect(termLookupOf()("lift.acc")).toBeUndefined();
    expect(serviceTexts({ notFound: "Yok." }).notFound).toBe("Yok.");
    expect(serviceTexts().saved).toBe(SERVICE_TEXTS.saved);
    // E25: a sentence names the object in the sector's word.
    expect(serviceTexts().intakeDeclaration).toMatch(/^\{term:object\} /);
    expect(
      serviceTexts({}, (key) => (key === "object" ? "Araç" : key))
        .intakeDeclaration
    ).toMatch(/^Araç yukarıda yazılı durumda servise teslim edildi\./);
  });

  it("has every record's word with its plural and accusative (audit E13)", () => {
    // An empty list says "İlk iş emrini ekleyin": app-kit asks `<one>.acc` of each record.
    const missing = SERVICE_RECORDS.flatMap((record) => [
      record.terms.one,
      record.terms.many,
      ...TERM_FORMS.map((form) => `${record.terms.one}.${form}`),
    ]).filter((key) => SERVICE_TERMS[key] === undefined);
    expect(missing).toEqual([]);
    expect(SERVICE_TERMS["workOrder.acc"]).toBe("iş emrini");
  });

  it("refuses a sector's renamed word without its forms (audit E13)", () => {
    expect(termGaps()).toEqual([]);
    expect(termGaps({ object: "Araç", "object.plural": "Araçlar" })).toEqual([
      "object.acc",
    ]);
    expect(termGaps({ lift: "Lift", "object.plural": "Araçlar" })).toEqual([]);
    expect(() => assertSectorTerms({ custody: "Lastik takımı" })).toThrow(
      /custody\.plural, custody\.acc/
    );
    expect(() =>
      assertSectorTerms({
        custody: "Lastik takımı",
        "custody.plural": "Lastik oteli",
        "custody.acc": "lastik takımını",
      })
    ).not.toThrow();
  });

  it("has a rule for every page channel, each key in the registry", () => {
    const channels = serviceChannels();
    expect(channels).toContain("party.account:save");
    expect(channels).toContain("vehicle.validate");
    expect(channels).not.toContain(SERVICE_INTERNAL_CHANNELS[0]);
    expect(() =>
      assertChannelCoverage(serviceChannelRules(), channels)
    ).not.toThrow();
    for (const spec of Object.values(SERVICE_OPERATIONS))
      expect(SERVICE_PERMISSIONS.has(spec.permission)).toBe(true);
    expect(modulePermissions("party")).toEqual(ACCOUNT.permissions);
  });

  it("lists its records and the trial counters of section 10", () => {
    expect(SERVICE_RECORDS.map((record) => record.id)).toEqual([
      "account",
      "tag",
      "location",
      "contact_person",
      "product",
      "brand",
      "fault_code",
      "asset_type",
      "asset_object",
      "asset_plan",
      "vehicle",
      "form_template",
      "work_order_type",
      "work_order",
      "part_wait",
      "purchase_order",
      "invoice",
      "document_series",
      "till",
      "message_template",
      "message_trigger",
      "task",
      "skill",
      "employee",
      "resource",
      "appointment",
      "safekeeping_item",
      "recall",
      "commission_rule",
    ]);
    expect(serviceRecord("brand")?.channel).toBe("catalog.brand");
    expect(serviceRecord("nothing")).toBeUndefined();
    expect(SERVICE_TRIAL_COUNTERS.keys).toEqual([
      "is_emri",
      "servis_fisi",
      "servis_kaydi",
      "saklama_kaydi",
      "arac",
      "parca",
    ]);
  });
});
