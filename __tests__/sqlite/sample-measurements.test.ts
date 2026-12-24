import {
  SERVICE_SAMPLE_DATA,
  workshopSampleScript,
} from "@handijitcom/engine-service-and-work-order/sqlite";
import {
  createTestWorld,
  HOST_MODULES,
} from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { SLOW, valueOf } from "../support/world";

type Filled = {
  filledAt: string;
  workOrder: { id: string; code: string } | null;
  answers: Record<string, unknown>;
  outOfNormal: string[];
};
type ObjectForms = {
  forms: { name: string; filled: Filled[] }[];
  warnings: { label: string; text: string }[];
};

/**
 * A kombi and a klima in turn, each with its own job: the kombi's maintenance fills the yanma
 * ölçümü (every other turn left out), the klima's job a gas refill, and a form the file does not
 * have is passed over.
 */
const SAMPLE = workshopSampleScript({
  ...SERVICE_SAMPLE_DATA,
  jobs: [
    {
      type: "ORN-BAKIM",
      name: "Kombi bakımı",
      complaint: "Yıllık bakım",
      objectType: "kombi",
    },
    {
      type: "ORN-KLIMA",
      name: "Klima arızası",
      complaint: "Soğutmuyor",
      objectType: "klima",
    },
  ],
  vehicles: undefined,
  platePrefix: undefined,
  devices: [
    { type: "kombi", brand: "Vaillant", model: "ecoTEC Pro 24" },
    { type: "klima", brand: "Mitsubishi Electric", model: "MSZ-HR35" },
  ],
  serialPrefix: "ORN",
  measurements: [
    {
      form: "YANMA",
      workTypes: ["ORN-BAKIM"],
      values: [
        { co: 40, co2: 9.2, not: "Bakımda ölçüldü (örnek)" },
        null,
        { co: 140, co2: 10.9, not: null },
      ],
    },
    {
      form: "GAZ",
      workTypes: ["ORN-KLIMA"],
      values: [{ akiskan: "r32", miktar: 450, kacak: false }],
    },
    { form: "YOK", workTypes: ["ORN-BAKIM"], values: [{ a: 1 }] },
  ],
} as never);

/** A template of an object type with its fields, published (the sector's install). */
const template = (
  world: TestWorld,
  code: string,
  kind: string,
  objectType: string,
  fields: unknown[]
): void => {
  const made = valueOf<{ id: string; version: number }>(
    world.call("forms.template.fields.save", {
      code,
      name: code,
      kind,
      objectType,
      fields,
    })
  );
  valueOf(
    world.call("forms.template.publish", {
      id: made.id,
      version: made.version,
    })
  );
};

// Section 10, kombi servis: the sample's measurements on its past jobs.
describe("sample: measurements", () => {
  it(
    "fills the done jobs' forms in turn, on their days, kept as Qty4; a second refill warns",
    () => {
      const world = createTestWorld({
        modules: HOST_MODULES,
        sector: {
          sample: SAMPLE,
          settings: {
            "forms.repeatWarnings": [
              {
                template: "GAZ",
                withinDays: 365,
                label: "Kaçak şüphesi",
                text: "İkinci dolum",
              },
            ],
          },
        },
        now: () => Date.parse("2026-12-14T09:00:00.000Z"),
      });
      try {
        template(world, "YANMA", "measurement", "kombi", [
          {
            kind: "measurement",
            code: "co",
            label: "CO",
            unit: "ppm",
            decimals: 0,
            lower: null,
            upper: 1_000_000,
          },
          {
            kind: "measurement",
            code: "co2",
            label: "CO₂",
            unit: "%",
            decimals: 1,
            lower: 85_000,
            upper: 105_000,
          },
          { kind: "text", code: "not", label: "Not", multiline: true },
        ]);
        template(world, "GAZ", "gas_refill", "klima", [
          {
            kind: "choice",
            code: "akiskan",
            label: "Akışkan",
            options: [
              { code: "r32", label: "R32" },
              { code: "r410a", label: "R410A" },
            ],
          },
          { kind: "number", code: "miktar", label: "Miktar", unit: "g" },
          { kind: "yes_no", code: "kacak", label: "Kaçak", normal: false },
        ]);
        valueOf(world.call("sample.load"));
        const objects = world.read<{ id: string; type: string }>(
          `SELECT o.id AS id, t.code AS type FROM asset_object o
             JOIN asset_type t ON t.id = o.type_id ORDER BY o.code`
        );
        const formsOf = (object: string): ObjectForms =>
          valueOf<ObjectForms>(
            world.call("forms.measurement.ofObject", { object })
          );
        const filledOf = (object: string, form: string): Filled[] =>
          formsOf(object).forms.find((each) => each.name === form)?.filled ??
          [];
        const count = (code: string): number =>
          world.read<{ n: number }>(
            `SELECT COUNT(*) AS n FROM dynamicform_response r
               JOIN dynamicform_template t ON t.id = r.template_id WHERE t.code = ?`,
            code
          )[0]?.n as number;
        // The 18 done kombi jobs fill it in turn, every third turn left out; the 16 done klima
        // jobs each a refill; a form the file lacks fills nothing.
        expect([count("YANMA"), count("GAZ"), count("YOK")]).toEqual([
          12, 16, 0,
        ]);
        const boilers = objects.filter((object) => object.type === "kombi");
        // Each on its job's day, not the load's: a device's two jobs 75 days apart.
        const twice = boilers
          .map((boiler) => filledOf(boiler.id, "YANMA"))
          .find((filled) => filled.length === 2) as Filled[];
        const [later, earlier] = twice.map((filled) =>
          Date.parse(filled.filledAt.slice(0, 10))
        ) as [number, number];
        expect((later - earlier) / 86_400_000).toBe(75);
        expect(later).toBeLessThan(Date.parse("2026-12-14"));
        // The latest first, kept as Qty4; the one out of its bands marked, the note as written.
        expect(twice.map((filled) => filled.answers.co)).toEqual([
          400_000, 1_400_000,
        ]);
        expect(twice[1]?.outOfNormal).toEqual(["co", "co2"]);
        expect(twice[0]?.answers.not).toBe("Bakımda ölçüldü (örnek)");
        // A kombi has no repeat rule: no warning.
        expect(formsOf(boilers[0]?.id as string).warnings).toEqual([]);
        // A klima refilled twice within the year: the leak suspicion; once: nothing.
        const units = objects
          .filter((object) => object.type === "klima")
          .map((unit) => formsOf(unit.id));
        expect(
          units
            .filter((unit) => unit.warnings.length > 0)
            .map((unit) => unit.warnings)
        ).toEqual(
          Array.from({ length: 4 }, () => [
            { label: "Kaçak şüphesi", text: "İkinci dolum" },
          ])
        );
        expect(
          filledOf(
            objects.find((object) => object.type === "klima")?.id as string,
            "GAZ"
          )[0]?.answers
        ).toEqual({ akiskan: "r32", miktar: 4_500_000, kacak: false });
        // The sample's rows go with it.
        valueOf(world.call("sample.clear"));
        expect(
          world.read<{ n: number }>(
            "SELECT COUNT(*) AS n FROM dynamicform_response"
          )[0]?.n
        ).toBe(0);
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
