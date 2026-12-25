import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { refusalOf, save, SLOW, valueOf } from "../support/world";
import type { Row } from "../support/world";

type Filled = {
  id: string;
  filledAt: string;
  filledOn: string;
  workOrder: { id: string; code: string } | null;
  answers: Record<string, unknown>;
  outOfNormal: string[];
};
type OrderForms = {
  object: string | null;
  forms: {
    template: string;
    name: string;
    fields: { code: string; lower?: number | null; upper?: number | null }[];
    filled: Filled | null;
    previous: Filled | null;
  }[];
  warnings: { label: string; text: string }[];
};
type ObjectForms = {
  forms: { template: string; name: string; filled: Filled[] }[];
  warnings: { label: string; text: string }[];
};

const qty = (value: number): number => Math.round(value * 10_000);

const OBJECT_TYPES = [
  { code: "kombi", schema: { name: "Kombi" } },
  { code: "klima", schema: { name: "Klima ünitesi" } },
];

let now = Date.parse("2026-03-14T09:00:00.000Z");
let world: TestWorld;
let type: Row;
let customer: Row;

/** A template of an object type with its fields, published (a sector's install). */
const template = (
  code: string,
  name: string,
  kind: string,
  objectType: string,
  fields: unknown[]
): string => {
  const made = valueOf<{ id: string; version: number }>(
    world.call("forms.template.fields.save", {
      code,
      name,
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
  return made.id;
};

const device = (typeCode: string, code: string): string => {
  const types = valueOf<{ id: string; code: string }[]>(
    world.call("asset.device.types")
  );
  return valueOf<{ id: string }>(
    world.call("asset.device.save", {
      type: types.find((each) => each.code === typeCode)?.id,
      owner: customer.id,
      code,
    })
  ).id;
};

const order = (object?: string): string =>
  save(world, "workorder.work-order", {
    type: type.id,
    account: customer.id,
    ...(object === undefined ? {} : { object }),
  }).id;

beforeEach(() => {
  now = Date.parse("2026-03-14T09:00:00.000Z");
  world = createTestWorld({
    sector: { objectTypes: OBJECT_TYPES },
    now: () => now,
  });
  type = save(world, "workorder.type", {
    code: "BAKIM",
    name: "Bakım",
    flow: "field",
  });
  customer = save(world, "party.account", {
    name: "Ayşe Yılmaz",
    kind: "individual",
  });
});
afterEach(() => {
  world.close();
});

// Section 4.2 Form şablonu, 5.2 forms: a measurement form of an object type on a work order.
describe("measurements", () => {
  it(
    "fills a kombi's combustion form on its job, marks what is out of its band and compares",
    () => {
      const combustion = template(
        "YANMA",
        "Yanma ölçüm formu",
        "measurement",
        "kombi",
        [
          {
            kind: "measurement",
            code: "co",
            label: "CO",
            unit: "ppm",
            upper: qty(100),
            required: true,
          },
          {
            kind: "measurement",
            code: "co2",
            label: "CO₂",
            unit: "%",
            decimals: 1,
            lower: qty(8.5),
            upper: qty(10.5),
          },
          {
            kind: "yes_no",
            code: "filtre",
            label: "Filtre temiz",
            normal: true,
          },
        ]
      );
      // A klima's form is another type's: not on a kombi.
      template("KLIMA-BAKIM", "Klima bakımı", "measurement", "klima", [
        { kind: "number", code: "akim", label: "Akım", unit: "A" },
      ]);
      const kombi = device("kombi", "K-1");
      const first = order(kombi);
      const empty = valueOf<OrderForms>(
        world.call("forms.measurement.ofWorkOrder", { workOrder: first })
      );
      expect(empty.object).toBe(kombi);
      expect(empty.forms.map((form) => form.name)).toEqual([
        "Yanma ölçüm formu",
      ]);
      expect(empty.forms[0]).toMatchObject({ filled: null, previous: null });

      // CO above its band; the check left as it is takes its normal answer.
      const saved = valueOf<{ outOfNormal: string[] }>(
        world.call("forms.measurement.save", {
          workOrder: first,
          template: combustion,
          values: { co: qty(140), co2: qty(9.2) },
        })
      );
      expect(saved.outOfNormal).toEqual(["CO"]);
      // Saved again on the same job: the same form, changed.
      valueOf(
        world.call("forms.measurement.save", {
          workOrder: first,
          template: combustion,
          values: { co: qty(60), co2: qty(9.2) },
        })
      );
      const filled = valueOf<OrderForms>(
        world.call("forms.measurement.ofWorkOrder", { workOrder: first })
      ).forms[0];
      expect(filled?.filled?.answers).toMatchObject({
        co: qty(60),
        co2: qty(9.2),
        filtre: true,
      });
      expect(filled?.filled?.outOfNormal).toEqual([]);

      // A year on, the next job's form beside the last one.
      now = Date.parse("2027-03-20T09:00:00.000Z");
      const second = order(kombi);
      valueOf(
        world.call("forms.measurement.save", {
          workOrder: second,
          template: combustion,
          values: { co: qty(80), co2: qty(11.4) },
        })
      );
      const next = valueOf<OrderForms>(
        world.call("forms.measurement.ofWorkOrder", { workOrder: second })
      ).forms[0];
      expect(next?.previous?.answers).toMatchObject({ co: qty(60) });
      expect(next?.filled?.outOfNormal).toEqual(["co2"]);
      // The first job's own form has no earlier one.
      expect(
        valueOf<OrderForms>(
          world.call("forms.measurement.ofWorkOrder", { workOrder: first })
        ).forms[0]?.previous
      ).toBeNull();
      // The kombi's measurements, the latest first, each its job.
      const history = valueOf<ObjectForms>(
        world.call("forms.measurement.ofObject", { object: kombi })
      );
      expect(history.forms[0]?.filled.map((each) => each.answers.co)).toEqual([
        qty(80),
        qty(60),
      ]);
      expect(history.forms[0]?.filled[0]?.workOrder?.id).toBe(second);
      expect(history.warnings).toEqual([]);
      // A form filled about the kombi by another record (no work order) is listed without one;
      // a form never published is not offered.
      valueOf(
        world.call("forms.response.start", {
          template: combustion,
          owner: { type: "service.request", id: kombi },
          target: { type: "asset.object", id: kombi },
        })
      );
      valueOf(
        world.call("forms.template.fields.save", {
          code: "TASLAK",
          name: "Taslak form",
          kind: "measurement",
          objectType: "kombi",
          fields: [{ kind: "number", code: "x", label: "X" }],
        })
      );
      // A measurement form is one dialog's: an eighth field is refused, a draft's too.
      const eight = Array.from({ length: 8 }, (_, index) => ({
        kind: "number",
        code: `x${String(index)}`,
        label: `X${String(index)}`,
      }));
      expect(
        refusalOf(
          world.call("forms.template.fields.save", {
            code: "UZUN",
            name: "Uzun form",
            kind: "gas_refill",
            objectType: "kombi",
            fields: eight,
          })
        )
      ).toEqual({
        code: "INVALID",
        reason: "tooManyFields",
        fields: ["fields"],
      });
      const [draft] = world.read<{ id: string; version: number }>(
        "SELECT id, version FROM dynamicform_template WHERE code = 'TASLAK'"
      ) as [{ id: string; version: number }];
      expect(
        refusalOf(
          world.call("forms.template.fields.save", {
            id: draft.id,
            version: draft.version,
            fields: eight,
          })
        )
      ).toMatchObject({ code: "INVALID", reason: "tooManyFields" });
      // Any other form takes what it needs.
      valueOf(
        world.call("forms.template.fields.save", {
          code: "KABUL",
          name: "Kabul formu",
          kind: "intake",
          fields: eight,
        })
      );
      const others = valueOf<ObjectForms>(
        world.call("forms.measurement.ofObject", { object: kombi })
      );
      expect(others.forms.map((form) => form.name)).toEqual([
        "Yanma ölçüm formu",
      ]);
      expect(
        others.forms[0]?.filled.some((each) => each.workOrder === null)
      ).toBe(true);

      // The limits moved: a new revision with the new band.
      const templates = valueOf<
        { id: string; version: number; code: string; objectType: string }[]
      >(world.call("forms.measurement.templates"));
      // By name, as Ayarlar lists them.
      expect(templates.map((each) => [each.code, each.objectType])).toEqual([
        ["KLIMA-BAKIM", "klima"],
        ["TASLAK", "kombi"],
        ["YANMA", "kombi"],
      ]);
      const yanma = templates[2] as { id: string; version: number };
      expect(
        valueOf<{ revision: number }>(
          world.call("forms.limits.save", {
            template: yanma.id,
            version: yanma.version,
            limits: {
              co2: { lower: qty(8), upper: qty(12) },
              filtre: { lower: 1, upper: 2 },
            },
          })
        )
      ).toEqual({ revision: 2 });
      const band = valueOf<OrderForms>(
        world.call("forms.measurement.ofWorkOrder", { workOrder: second })
      ).forms[0]?.fields.find((field) => field.code === "co2");
      expect(band).toMatchObject({ lower: qty(8), upper: qty(12) });
    },
    SLOW
  );

  it(
    "marks a klima refilled twice within the sector's days, and refuses a job with no object",
    () => {
      const refill = template(
        "GAZ",
        "Gaz dolumu formu",
        "gas_refill",
        "klima",
        [
          {
            kind: "number",
            code: "miktar",
            label: "Miktar",
            unit: "g",
            required: true,
          },
        ]
      );
      valueOf(
        world.call("core.settings.save", {
          key: "forms.repeatWarnings",
          value: [
            {
              template: "GAZ",
              withinDays: 365,
              label: "Kaçak şüphesi",
              text: "12 ay içinde ikinci gaz dolumu.",
            },
            // A rule of a form the file does not have warns of nothing.
            { template: "YOK", withinDays: 30, label: "Yok", text: "Yok" },
          ],
        })
      );
      const klima = device("klima", "MSZ-1");
      const fill = (grams: number, object = klima): void => {
        valueOf(
          world.call("forms.measurement.save", {
            workOrder: order(object),
            template: refill,
            values: { miktar: qty(grams) },
          })
        );
      };
      fill(600);
      expect(
        valueOf<ObjectForms>(
          world.call("forms.measurement.ofObject", { object: klima })
        ).warnings
      ).toEqual([]);
      now = Date.parse("2027-01-10T09:00:00.000Z");
      fill(450);
      const warned = valueOf<OrderForms>(
        world.call("forms.measurement.ofWorkOrder", { workOrder: order(klima) })
      );
      expect(warned.warnings).toEqual([
        { label: "Kaçak şüphesi", text: "12 ay içinde ikinci gaz dolumu." },
      ]);

      // Refilled 366 days on at 00:30, still the 365th day in UTC: its own day, no warning.
      const other = device("klima", "MSZ-2");
      fill(500, other);
      now = Date.parse("2028-01-10T21:30:00.000Z");
      fill(500, other);
      const night = valueOf<ObjectForms>(
        world.call("forms.measurement.ofObject", { object: other })
      );
      expect(night.warnings).toEqual([]);
      expect(
        night.forms[0]?.filled.map(({ filledOn }) => filledOn).sort()
      ).toEqual(["2027-01-10", "2028-01-11"]);

      // A job of no object has no form, and takes none.
      const bare = order();
      expect(
        valueOf<OrderForms>(
          world.call("forms.measurement.ofWorkOrder", { workOrder: bare })
        )
      ).toEqual({ object: null, forms: [], warnings: [] });
      expect(
        refusalOf(
          world.call("forms.measurement.save", {
            workOrder: bare,
            template: refill,
            values: {},
          })
        )
      ).toMatchObject({ code: "WRONG_STATUS", reason: "measurementObject" });
      expect(
        refusalOf(
          world.call("forms.measurement.ofWorkOrder", {
            workOrder: "0193a3c4-7e21-7a3b-9c4d-00000000a001",
          })
        )
      ).toMatchObject({ code: "NOT_FOUND" });
      expect(
        refusalOf(
          world.call("forms.measurement.ofObject", {
            object: "0193a3c4-7e21-7a3b-9c4d-00000000a001",
          })
        )
      ).toMatchObject({ code: "NOT_FOUND" });
      expect(
        refusalOf(
          world.call("forms.limits.save", {
            template: "0193a3c4-7e21-7a3b-9c4d-00000000a001",
            version: 1,
            limits: {},
          })
        )
      ).toMatchObject({ code: "NOT_FOUND" });
    },
    SLOW
  );
});
