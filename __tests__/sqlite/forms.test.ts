import { createDataContext } from "@handijitcom/data/sqlite";
import { createDynamicFormService } from "@handijitcom/domain-dynamic-form/sqlite";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  refusalOf,
  reportRows,
  rowOf,
  save,
  SLOW,
  valueOf,
  writer,
} from "../support/world";

let world: TestWorld;
beforeEach(() => {
  world = createTestWorld();
});
afterEach(() => {
  world.close();
});

type Page = { rows: Record<string, unknown>[]; total: number };

/** An intake form as a sector package installs it (section 8 `forms`). */
const installIntakeForm = (): string => {
  const db = writer(world);
  const forms = createDynamicFormService(createDataContext(db));
  const template = forms.templates.save({
    id: null,
    code: "KABUL",
    name: "Araç kabul formu",
    kind: "intake",
    targetType: "asset.object",
    targetKind: "vehicle",
    ownerKind: "bakim",
    fields: [
      {
        kind: "number",
        code: "km",
        label: "Kilometre",
        unit: "km",
        required: true,
      },
      {
        kind: "yes_no",
        code: "warning_light",
        label: "Uyarı lambası",
        normal: false,
      },
    ],
  });
  forms.templates.save({
    id: null,
    code: "GENEL",
    name: "Genel kontrol",
    kind: "checklist",
    fields: [{ kind: "yes_no", code: "ok", label: "Tamam mı?" }],
  });
  db.close();
  return template.id;
};

describe("forms: templates and responses", () => {
  it(
    "lists, changes, publishes and fills a template; the previous answers stand beside",
    () => {
      // A template is kept without a field yet; only its publish asks for one.
      const empty = save(world, "forms.template", { code: "BOS", name: "Boş" });
      const { id: emptyId, version } = empty;
      expect(
        refusalOf(
          world.call("forms.template.publish", { id: emptyId, version })
        )
      ).toMatchObject({ code: "INVALID", fields: ["fields"] });
      world.call("forms.template:remove", { id: emptyId, version });
      const id = installIntakeForm();
      const template = rowOf(world.call("forms.template:get", id));
      expect(
        refusalOf(
          world.call(
            "forms.template:get",
            "01a26e49-0000-7000-8000-000000000000"
          )
        ).code
      ).toBe("NOT_FOUND");
      expect(template).toMatchObject({
        kind: "intake",
        object_type: "vehicle",
        work_order_type: "bakim",
        revision_no: null,
      });
      const renamed = save(world, "forms.template", {
        id,
        version: template.version,
        name: "Kabul formu",
      });
      expect(renamed).toMatchObject({
        name: "Kabul formu",
        object_type: "vehicle",
      });
      expect(
        world.call<Page>("forms.template:list", { search: "kabul" }).total
      ).toBe(1);
      expect(
        world.call<Page>("forms.template:list", {
          filters: { kind: ["checklist"] },
        }).rows
      ).toMatchObject([{ object_type: null, work_order_type: null }]);
      expect(
        world.call<Page>("forms.template:list", {
          filters: { kind: ["field"] },
        }).total
      ).toBe(0);
      expect(
        world.call<Page>("forms.template:list", {
          filters: { kind: ["intake"] },
        }).total
      ).toBe(1);
      expect(world.call<Page>("forms.template:list", {}).total).toBe(2);

      expect(
        valueOf<number>(
          world.call("forms.template.publish", { id, version: renamed.version })
        )
      ).toBe(1);
      const published = rowOf(world.call("forms.template:get", id));
      expect(published.revision_no).toBe(1);
      expect(
        valueOf<number>(
          world.call("forms.template.publish", {
            id,
            version: published.version,
            effectiveFrom: "2027-01-01",
          })
        )
      ).toBe(1);

      const owner = save(world, "party.account", {
        name: "Sahip",
        kind: "individual",
      });
      const car = save(world, "vehicle.profile", {
        plate: "35 KL 777",
        owner: owner.id,
      });
      const target = { type: "asset.object", id: car.object as string };
      const first = valueOf<string>(
        world.call("forms.response.start", {
          template: id,
          owner: { type: "workorder.work_order", id: car.id },
          target,
        })
      );
      const detail = world.read<{ version: number }>(
        "SELECT version FROM dynamicform_response WHERE id = ?",
        first
      )[0] as { version: number };
      const answered = valueOf<{ version: number; outOfNormal: string[] }>(
        world.call("forms.response.answer", {
          id: first,
          version: detail.version,
          values: { km: 1_250_000_000, warning_light: true },
        })
      );
      expect(answered.outOfNormal).toEqual(["warning_light"]);
      const second = valueOf<string>(
        world.call("forms.response.start", {
          workOrderType: "bakim",
          objectType: "vehicle",
          kind: "intake",
          owner: { type: "workorder.work_order", id: owner.id },
          target,
        })
      );
      expect(second).not.toBe(first);
      expect(
        valueOf<string>(
          world.call("forms.response.start", {
            workOrderType: "bakim",
            objectType: "vehicle",
            owner: { type: "workorder.work_order", id: owner.id },
          })
        )
      ).toHaveLength(36);
      expect(
        refusalOf(
          world.call("forms.response.start", {
            kind: "field",
            owner: { type: "workorder.work_order", id: owner.id },
          })
        )
      ).toMatchObject({ code: "NOT_FOUND", reason: "noTemplate" });
      expect(
        refusalOf(
          world.call("forms.response.answer", {
            id: "01a26e49-0000-7000-8000-000000000000",
            version: 1,
            values: {},
          })
        )
      ).toMatchObject({ code: "NOT_FOUND", reason: "responseNotFound" });
      const previous = valueOf<{ id: string }[]>(
        world.call("forms.response.previous", {
          object: target.id,
          template: id,
        })
      );
      expect(previous.map((row) => row.id)).toContain(first);
      expect(
        valueOf<unknown[]>(
          world.call("forms.response.previous", {
            object: target.id,
            template: id,
            limit: 1,
          })
        )
      ).toHaveLength(1);

      const current = rowOf(world.call("forms.template:get", id));
      const removed = rowOf(
        world.call("forms.template:remove", { id, version: current.version })
      );
      expect(
        rowOf(
          world.call("forms.template:restore", { id, version: removed.version })
        ).code
      ).toBe("KABUL");
    },
    SLOW
  );
  it(
    "compares a measurement by object, field and year in R39, marking those out of normal",
    () => {
      const db = writer(world);
      const template = createDynamicFormService(
        createDataContext(db)
      ).templates.save({
        id: null,
        code: "FREN",
        name: "Fren ölçümü",
        kind: "inspection",
        targetType: "asset.object",
        fields: [
          {
            kind: "measurement",
            code: "pad",
            label: "Balata kalınlığı",
            unit: "mm",
            decimals: 1,
            lower: 30_000 as never,
          },
        ],
      });
      db.close();
      const version = rowOf(
        world.call("forms.template:get", template.id)
      ).version;
      valueOf(
        world.call("forms.template.publish", { id: template.id, version })
      );
      const owner = save(world, "party.account", {
        name: "Sahip",
        kind: "individual",
      });
      const car = save(world, "vehicle.profile", {
        plate: "35 FR 101",
        owner: owner.id,
      });
      for (const value of [80_000, 25_000]) {
        const response = valueOf<string>(
          world.call("forms.response.start", {
            template: template.id,
            owner: { type: "workorder.work_order", id: car.id },
            target: { type: "asset.object", id: car.object as string },
          })
        );
        valueOf(
          world.call("forms.response.answer", {
            id: response,
            version: world.read<{ version: number }>(
              "SELECT version FROM dynamicform_response WHERE id = ?",
              response
            )[0]?.version,
            values: { pad: value },
          })
        );
      }
      // Grouped by object, field (its label and unit) and year: 2,5 to 8,0 mm, one below the
      // 3,0 mm mark.
      // The plate as its card shows it, never the stored key.
      expect(reportRows(world, "R39")).toEqual([
        expect.objectContaining({
          object: "35 FR 101",
          field: "Balata kalınlığı (mm)",
          low: 25_000,
          high: 80_000,
          outside: 1,
          count: 2,
        }),
      ]);
    },
    SLOW
  );
});
