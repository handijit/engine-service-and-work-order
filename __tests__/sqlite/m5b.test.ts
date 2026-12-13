import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, describe, expect, it } from "vitest";

import { refusalOf, rowOf, save, SLOW, valueOf } from "../support/world";

let world: TestWorld;
afterEach(() => world.close());

type Suggestion = Record<string, unknown> & { name: string };

describe("the form template's fields through the engine (section 6.1 `form-templates`)", () => {
  it(
    "writes a draft's fields, publishes them and refuses a template that is not there",
    () => {
      world = createTestWorld();
      // A new template with its fields (the record alone cannot make one: it has none yet).
      const template = valueOf<{ id: string; version: number }>(
        world.call("forms.template.fields.save", {
          code: "ARAC-KABUL",
          name: "Araç kabul formu",
          kind: "intake",
          fields: [{ code: "fuel", label: "Yakıt seviyesi", kind: "text" }],
        })
      );
      const { version } = valueOf<{ id: string; version: number }>(
        world.call("forms.template.fields.save", {
          id: template.id,
          version: template.version,
          fields: [
            {
              code: "fuel",
              label: "Yakıt seviyesi",
              kind: "choice",
              options: [
                { code: "empty", label: "Boş" },
                { code: "full", label: "Dolu" },
              ],
            },
            {
              code: "spare_tyre",
              label: "Yedek lastik yerinde",
              kind: "yes_no",
              normal: true,
            },
          ],
        })
      );
      expect(version).toBe(template.version + 1);
      expect(
        valueOf(
          world.call("forms.template.publish", { id: template.id, version })
        )
      ).toBe(1);
      expect(
        rowOf(world.call("forms.template:get", template.id))
      ).toMatchObject({ code: "ARAC-KABUL", kind: "intake", revision_no: 1 });
      expect(
        refusalOf(
          world.call("forms.template.fields.save", {
            id: "00000000-0000-7000-8000-000000000000",
            version: 1,
            fields: [],
          })
        )
      ).toMatchObject({ code: "NOT_FOUND", reason: "templateNotFound" });
      // The version read is the lock: an old one is refused, nothing is written.
      expect(
        refusalOf(
          world.call("forms.template.fields.save", {
            id: template.id,
            version: template.version,
            fields: [{ code: "x", label: "X", kind: "text" }],
          })
        ).code
      ).toBe("VERSION_CONFLICT");
    },
    SLOW
  );
});

describe("the plan's suggestion on an object (section 8 `planDefaults`, K7)", () => {
  it(
    'suggests the sector\'s presets the object lacks, marked "öneri"',
    () => {
      world = createTestWorld({
        sector: {
          settings: {
            "asset.planDefaults": [
              {
                name: "Periyodik bakım",
                interval_unit: "month",
                interval_every: 12,
                meter_every: 10_000,
                reminder_days: 15,
                label: "öneri",
              },
              { name: "Lastik kontrolü" },
            ],
          },
        },
      });
      const owner = save(world, "party.account", {
        name: "Ahmet Demir",
        kind: "individual",
      });
      const car = save(world, "vehicle.profile", {
        plate: "34 abc 123",
        owner: owner.id,
      });
      const suggest = () =>
        valueOf<Suggestion[]>(
          world.call("asset.plan.suggest", { object: car.object })
        );
      expect(suggest()).toEqual([
        {
          name: "Periyodik bakım",
          interval_unit: "month",
          interval_every: 12,
          meter_every: 10_000,
          reminder_days: 15,
          label: "öneri",
        },
        {
          name: "Lastik kontrolü",
          interval_unit: null,
          interval_every: null,
          meter_every: null,
          reminder_days: 15,
          label: "öneri",
        },
      ]);
      const [first] = suggest();
      const plan = Object.fromEntries(
        Object.entries(first as Suggestion).filter(([key]) => key !== "label")
      );
      save(world, "asset.plan", { object: car.object, ...plan });
      expect(suggest().map((row) => row.name)).toEqual(["Lastik kontrolü"]);
      expect(
        refusalOf(
          world.call("asset.plan.suggest", {
            object: "00000000-0000-7000-8000-000000000000",
          })
        )
      ).toMatchObject({ code: "NOT_FOUND", reason: "objectNotFound" });
      // A setting that is not a list suggests nothing.
      valueOf(
        world.call("core.settings.save", {
          key: "asset.planDefaults",
          value: { name: "Bozuk" },
        })
      );
      expect(suggest()).toEqual([]);
    },
    SLOW
  );

  it(
    "suggests nothing in the engine as it is",
    () => {
      world = createTestWorld();
      const owner = save(world, "party.account", {
        name: "Ayşe Yılmaz",
        kind: "individual",
      });
      const car = save(world, "vehicle.profile", {
        plate: "06 ab 421",
        owner: owner.id,
      });
      expect(
        valueOf(world.call("asset.plan.suggest", { object: car.object }))
      ).toEqual([]);
    },
    SLOW
  );
});
