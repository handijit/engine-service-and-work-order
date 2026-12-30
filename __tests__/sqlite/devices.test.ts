import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { deliver, refusalOf, save, SLOW, valueOf } from "../support/world";
import { SERVICE_MODULE_CODES } from "@handijitcom/engine-service-and-work-order";

type DeviceType = {
  id: string;
  code: string;
  name: string;
  identityLabel: string;
  fields: {
    key: string;
    label: string;
    type: string;
    unit: string;
    decimals: number;
    choices: { value: string; label: string }[];
  }[];
};
type Device = {
  id: string;
  version: number;
  type: DeviceType;
  code: string;
  name: string;
  owner: string | null;
  ownerName: string;
  inServiceOn: string | null;
  note: string;
  custom: Record<string, unknown>;
};

/** A kombi and a klima ünitesi, as a kombi servis installs them (section 8 `assetTypes`). */
const OBJECT_TYPES = [
  {
    code: "kombi",
    schema: {
      name: "Kombi",
      identity: { code: { label: "Seri no" } },
      fields: [
        {
          key: "kapasite",
          label: "Kapasite",
          type: "number" as const,
          config: { unit: "kW" },
        },
      ],
    },
  },
  {
    code: "klima",
    schema: {
      name: "Klima ünitesi",
      identity: { code: { label: "Seri no" } },
      fields: [
        {
          key: "unite",
          label: "Ünite",
          type: "select" as const,
          required: true,
          config: {
            choices: [
              { value: "ic", label: "İç ünite", archived: false },
              { value: "dis", label: "Dış ünite", archived: false },
              { value: "eski", label: "Eski", archived: true },
            ],
          },
        },
      ],
    },
  },
];

let world: TestWorld;
beforeEach(() => {
  world = createTestWorld({
    sector: { objectTypes: OBJECT_TYPES },
    now: () => Date.parse("2026-12-14T09:00:00.000Z"),
  });
});
afterEach(() => {
  world.close();
});

// A device program's objects (section 8 `assetTypes`): the sector's types with their fields.
describe("devices", () => {
  it(
    "defines the sector's types with their fields and keeps a device's card whole",
    () => {
      const types = valueOf<DeviceType[]>(world.call("asset.device.types"));
      expect(
        types.map((type) => [type.code, type.name, type.identityLabel])
      ).toEqual([
        ["kombi", "Kombi", "Seri no"],
        ["klima", "Klima ünitesi", "Seri no"],
      ]);
      const klima = types[1] as DeviceType;
      // An archived choice is not offered any more.
      expect(klima.fields[0]?.choices).toEqual([
        { value: "ic", label: "İç ünite" },
        { value: "dis", label: "Dış ünite" },
      ]);
      const owner = save(world, "party.account", {
        name: "Ayşe Yılmaz",
        kind: "individual",
      });
      const { id } = valueOf<{ id: string }>(
        world.call("asset.device.save", {
          type: klima.id,
          owner: owner.id,
          code: "MSZ-001",
          name: "Mitsubishi Electric MSZ-HR35",
          custom: { unite: "ic" },
        })
      );
      const device = valueOf<Device>(world.call("asset.device.get", { id }));
      expect(device).toMatchObject({
        code: "MSZ-001",
        name: "Mitsubishi Electric MSZ-HR35",
        owner: owner.id,
        ownerName: "Ayşe Yılmaz",
        inServiceOn: null,
        custom: { unite: "ic" },
      });
      expect(device.type.code).toBe("klima");
      // A change keeps what it does not name; the day in service and the note change.
      valueOf(
        world.call("asset.device.save", {
          id,
          version: device.version,
          type: klima.id,
          code: "MSZ-001",
          inServiceOn: "2024-05-02",
          warrantyEndsOn: "2027-05-02",
          note: "Salon",
        })
      );
      expect(
        valueOf<Device>(world.call("asset.device.get", { id }))
      ).toMatchObject({
        name: "Mitsubishi Electric MSZ-HR35",
        inServiceOn: "2024-05-02",
        warrantyEndsOn: "2027-05-02",
        note: "Salon",
        custom: { unite: "ic" },
      });
      // A device of no owner says so; an unknown type or device is not found.
      const kombi = types[0] as DeviceType;
      const alone = valueOf<{ id: string }>(
        world.call("asset.device.save", { type: kombi.id, code: "K-1" })
      ).id;
      expect(
        valueOf<Device>(world.call("asset.device.get", { id: alone }))
      ).toMatchObject({ owner: null, ownerName: "" });
      expect(
        refusalOf(
          world.call("asset.device.save", {
            type: "0193a3c4-7e21-7a3b-9c4d-00000000a001",
            code: "X",
          })
        )
      ).toMatchObject({ code: "NOT_FOUND", reason: "typeNotFound" });
      expect(
        refusalOf(
          world.call("asset.device.get", {
            id: "0193a3c4-7e21-7a3b-9c4d-00000000a001",
          })
        )
      ).toMatchObject({ code: "NOT_FOUND", reason: "objectNotFound" });
      // Its row in the objects' list names its type.
      expect(
        valueOf<{ rows: { code: string; type: string; name: string }[] }>(
          world.call("workorder.view.objects", { owner: owner.id })
        ).rows
      ).toEqual([
        expect.objectContaining({
          code: "MSZ-001",
          type: "Klima ünitesi",
          name: "Mitsubishi Electric MSZ-HR35",
        }),
      ]);
    },
    SLOW
  );

  it(
    "gives each device its type's maintenance: a kombi every 12 months, a klima before its season",
    () => {
      const planned = createTestWorld({
        sector: {
          objectTypes: OBJECT_TYPES,
          settings: {
            "asset.planDefaults": [
              {
                objectType: "kombi",
                name: "Yıllık kombi bakımı",
                interval_unit: "month",
                interval_every: 12,
                reminder_days: 30,
              },
              {
                objectType: "klima",
                name: "Sezon öncesi klima bakımı",
                seasonStart: "04-01",
              },
              // No interval named: every 12 months.
              { objectType: "kazan", name: "Kazan bakımı" },
            ],
          },
        },
        now: () => Date.parse("2026-12-14T09:00:00.000Z"),
      });
      try {
        const types = valueOf<DeviceType[]>(planned.call("asset.device.types"));
        const [kombi, klima] = types as [DeviceType, DeviceType];
        const owner = save(planned, "party.account", {
          name: "Ayşe Yılmaz",
          kind: "individual",
        });
        const boiler = valueOf<{ id: string }>(
          planned.call("asset.device.save", {
            type: kombi.id,
            owner: owner.id,
            code: "K-1",
            name: "Vaillant ecoTEC Pro 24",
          })
        ).id;
        const unit = valueOf<{ id: string }>(
          planned.call("asset.device.save", {
            type: klima.id,
            owner: owner.id,
            code: "A-1",
            custom: { unite: "ic" },
          })
        ).id;
        const plans = () =>
          planned.read<{ object: string; name: string; rule: string | null }>(
            `SELECT object_id AS object, name, calendar_rule AS rule FROM asset_plan_rule
              WHERE deleted_at IS NULL ORDER BY name`
          );
        expect(plans().map((plan) => [plan.object, plan.name])).toEqual([
          [unit, "Sezon öncesi klima bakımı"],
          [boiler, "Yıllık kombi bakımı"],
        ]);
        // Every device has its plan: a second run makes none.
        expect(valueOf(planned.call("asset.device.plans.ensure"))).toEqual({
          made: 0,
        });
        // Counted from a year ago less a week: due within its 30 days, on the recall list.
        valueOf(
          planned.call("asset.device.plan.start", {
            object: boiler,
            startOn: "2025-12-21",
          })
        );
        valueOf(planned.call("recall.scan"));
        expect(
          planned.read<{ object: string; reason: string }>(
            `SELECT object_id AS object, reason_code AS reason FROM service_recall
              WHERE deleted_at IS NULL`
          )
        ).toEqual([{ object: boiler, reason: "maintenance" }]);
        // A device whose type has no maintenance, or an unknown one, has no plan to start.
        const types2 = valueOf<DeviceType[]>(
          planned.call("asset.device.types")
        );
        expect(types2).toHaveLength(2);
        expect(
          refusalOf(
            planned.call("asset.device.plan.start", {
              object: "0193a3c4-7e21-7a3b-9c4d-00000000a001",
              startOn: "2025-12-21",
            })
          )
        ).toMatchObject({ code: "NOT_FOUND", reason: "objectNotFound" });
        const other = save(planned, "asset.type", {
          code: "diger",
          name: "Diğer",
        });
        const loose = valueOf<{ id: string }>(
          planned.call("asset.device.save", { type: other.id, code: "D-1" })
        ).id;
        expect(
          valueOf(
            planned.call("asset.device.plan.start", {
              object: loose,
              startOn: "2025-12-21",
            })
          )
        ).toEqual({ planned: false });
        // A klima started before its season is due that season; a type of no interval yearly.
        valueOf(
          planned.call("asset.device.plan.start", {
            object: unit,
            startOn: "2026-03-01",
          })
        );
        expect(plans().find((plan) => plan.object === unit)?.rule).toContain(
          '"start":"2026-04-01"'
        );
        const boilerType = save(planned, "asset.type", {
          code: "kazan",
          name: "Kazan",
        });
        const furnace = valueOf<{ id: string }>(
          planned.call("asset.device.save", {
            type: boilerType.id,
            code: "Z-1",
          })
        ).id;
        expect(
          planned.read<{ every: number; unit: string }>(
            `SELECT interval_every AS every, interval_unit AS unit FROM asset_plan_rule
              WHERE object_id = ?`,
            furnace
          )
        ).toEqual([{ every: 12, unit: "month" }]);
        // A plan of a device that had none is made when its start is given.
        planned.read("SELECT 1");
        const fresh = valueOf<{ id: string }>(
          planned.call("asset.device.save", { type: kombi.id, code: "K-2" })
        ).id;
        valueOf(
          planned.call("asset.device.plan.start", {
            object: fresh,
            startOn: "2026-06-01",
          })
        );
        expect(plans().filter((plan) => plan.object === fresh)).toHaveLength(1);
      } finally {
        planned.close();
      }
    },
    SLOW
  );

  it(
    "completes a device's plan when its field maintenance job is done on site, once",
    () => {
      const kept = createTestWorld({
        sector: {
          objectTypes: OBJECT_TYPES,
          settings: {
            "asset.planDefaults": [
              {
                objectType: "kombi",
                name: "Yıllık kombi bakımı",
                interval_unit: "month",
                interval_every: 12,
                reminder_days: 30,
              },
            ],
            "maintenance.workTypes": ["KOMBI-BAKIM"],
          },
        },
        now: () => Date.parse("2026-12-14T09:00:00.000Z"),
      });
      try {
        const [kombi] = valueOf<DeviceType[]>(
          kept.call("asset.device.types")
        ) as [DeviceType];
        const owner = save(kept, "party.account", {
          name: "Ayşe Yılmaz",
          kind: "individual",
        });
        const boiler = valueOf<{ id: string }>(
          kept.call("asset.device.save", {
            type: kombi.id,
            owner: owner.id,
            code: "K-1",
          })
        ).id;
        valueOf(
          kept.call("asset.device.plan.start", {
            object: boiler,
            startOn: "2025-12-21",
          })
        );
        valueOf(kept.call("recall.scan"));
        const listed = () =>
          kept.read<{ status: string }>(
            "SELECT status FROM service_recall WHERE deleted_at IS NULL"
          );
        expect(listed()).toEqual([{ status: "listed" }]);
        const done = () =>
          kept.read<{ source: string; day: string }>(
            `SELECT source_id AS source, done_on AS day FROM asset_plan_completion
              WHERE kind = 'done' AND deleted_at IS NULL`
          );
        const maintenance = save(kept, "workorder.type", {
          code: "KOMBI-BAKIM",
          name: "Kombi bakımı",
          flow: "field",
        });
        const repair = save(kept, "workorder.type", {
          code: "KOMBI-ARIZA",
          name: "Kombi arızası",
          flow: "field",
        });
        // A fault job done on the device completes no maintenance.
        const fault = save(kept, "workorder.work-order", {
          type: repair.id,
          account: owner.id,
          object: boiler,
        });
        deliver(kept, fault.id);
        expect(done()).toEqual([]);
        // The maintenance job done on site: the plan counts from today, the reminder closes.
        const job = save(kept, "workorder.work-order", {
          type: maintenance.id,
          account: owner.id,
          object: boiler,
        });
        deliver(kept, job.id);
        expect(done()).toEqual([{ source: job.id, day: "2026-12-14" }]);
        expect(listed()).toEqual([{ status: "converted" }]);
      } finally {
        kept.close();
      }
    },
    SLOW
  );
});

it("leaves a type's own word on whether its number may be missing", () => {
  const [kombi] = OBJECT_TYPES;
  const strict = createTestWorld({
    modules: SERVICE_MODULE_CODES.filter((code) => code !== "vehicle"),
    sector: {
      objectTypes: [
        {
          code: "kombi",
          schema: {
            ...kombi?.schema,
            name: "Kombi",
            identity: { code: { label: "Seri no", optional: false } },
          },
        },
      ],
    },
  });
  const type = (
    strict.call("asset.type:list", {}) as { rows: { id: string }[] }
  ).rows[0]?.id;
  expect(
    refusalOf(
      strict.call("asset.object:save", { type, code: "", name: "Bosch" })
    ).code
  ).toBe("INVALID");
  strict.close();
});
