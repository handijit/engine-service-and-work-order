import { DEFAULT_PARTY_TYPE } from "@handijitcom/domain-asset";
import type { TypeSchema } from "@handijitcom/domain-asset";
import type { CustomFieldDefinition } from "@handijitcom/domain-custom-field";
import { z } from "zod";

import { objectWarranties } from "../object-warranty";
import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import { ownerSetter } from "../ownership";
import { notFound } from "../world";
import type { ServiceWorld } from "../world";

/**
 * An object type a sector installs (engine document section 8 `assetTypes`): its code, its name,
 * its identity's label and its own fields (`@handijitcom/domain-custom-field`), defined at every
 * start (domain-asset's `objectTypes.define`: added when missing, a field the user changed kept).
 */
type SectorObjectType = {
  readonly code: string;
  readonly schema: TypeSchema;
};

/** A type's field as the device form draws it. */
type DeviceField = {
  readonly key: string;
  readonly label: string;
  readonly type: string;
  readonly required: boolean;
  readonly hint: string;
  readonly unit: string;
  readonly decimals: number;
  readonly choices: readonly {
    readonly value: string;
    readonly label: string;
  }[];
};

const fieldOf = (field: CustomFieldDefinition): DeviceField => ({
  key: field.key,
  label: field.label,
  type: field.type,
  required: field.required,
  hint: field.hint,
  unit: field.config.unit,
  decimals: field.config.decimals,
  choices: field.config.choices
    .filter((choice) => !choice.archived)
    .map((choice) => ({ value: choice.value, label: choice.label })),
});

const id = z.string().min(1);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** The first `MM-DD` on or after a day. */
const seasonDayFrom = (day: string, season: string): string => {
  const year = Number(day.slice(0, 4));
  const same = `${String(year)}-${season}`;
  return same >= day ? same : `${String(year + 1)}-${season}`;
};

/** The kind of a maintenance plan (the recall module completes it when its job is handed over). */
const MAINTENANCE_KIND = "periyodik_bakim";

/**
 * A device type's maintenance (setting `asset.planDefaults`, an entry with `objectType`): every
 * N months from its start, or every year before a season (`seasonStart`, `MM-DD`: a klima's
 * maintenance before the cooling season); listed `reminder_days` ahead.
 */
type DevicePlanDefault = {
  readonly objectType?: string;
  readonly name: string;
  readonly interval_unit?: "month" | "day";
  readonly interval_every?: number;
  readonly seasonStart?: string;
  readonly reminder_days?: number;
};
const value = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.array(z.string()),
  z.null(),
]);

/**
 * A device program's objects (a kombi, a klima ünitesi, a washing machine): the sector's object
 * types with their own fields, and an object's card with its owner, identity, brand and model,
 * day in service and its type's fields, read and written whole (Yeni cihaz, the device's page).
 * A vehicle is the `vehicle` module's.
 */
const deviceOperations = (
  world: ServiceWorld,
  types: readonly SectorObjectType[]
): ModuleOps => {
  const { asset, party } = world.services;
  for (const type of types) asset.objectTypes.define(type.code, type.schema);
  // A device whose number is gone is still taken in; a vehicle always has its plate. A type that
  // has its answer keeps it.
  if (world.isModuleOn("asset") && !world.isModuleOn("vehicle"))
    for (const { code, name, identity } of asset.objectTypes.list())
      if (identity.code.optional === undefined)
        asset.objectTypes.define(code, {
          name,
          identity: { code: { label: identity.code.label, optional: true } },
        });
  const setOwner = ownerSetter(world);
  const warranties = objectWarranties(world);
  const db = world.engine.context.db;

  /** The maintenance default of an object type, if the sector gives one. */
  const planDefaultOf = (typeCode: string): DevicePlanDefault | undefined =>
    (world.setting("asset.planDefaults") as DevicePlanDefault[]).find(
      (each) => each.objectType === typeCode
    );

  /** The device's maintenance plan as its type's default, counted from `startOn`. */
  const savePlan = (
    object: string,
    plan: DevicePlanDefault,
    startOn: string,
    current?: { id: string; version: number }
  ): void => {
    const season = plan.seasonStart;
    asset.plans.save({
      id: (current?.id ?? null) as never,
      ...(current === undefined ? {} : { version: current.version }),
      objectId: object as never,
      name: plan.name,
      kind: MAINTENANCE_KIND,
      ...(season === undefined
        ? {
            interval: {
              unit: plan.interval_unit ?? "month",
              every: plan.interval_every ?? 12,
            },
            startOn,
          }
        : {
            // The season's day on or after the start: a klima set up in December is next due
            // before the coming season, not the one gone.
            rule: {
              schema: 1,
              frequency: "yearly",
              start: seasonDayFrom(startOn, season),
            },
          }),
      reminderDays: plan.reminder_days ?? 30,
    });
  };

  /** The plan rule of the device's maintenance, if it has one. */
  const planOf = (object: string) =>
    db
      .prepare(
        `SELECT id, version FROM asset_plan_rule
          WHERE object_id = ? AND kind = ? AND deleted_at IS NULL LIMIT 1`
      )
      .get(object, MAINTENANCE_KIND) as
      { id: string; version: number } | undefined;

  /** Gives every device of a type with a maintenance default its plan; answers how many. */
  const ensurePlans = (): number => {
    let made = 0;
    for (const type of asset.objectTypes.list()) {
      const plan = planDefaultOf(type.code);
      if (plan === undefined) continue;
      const missing = db
        .prepare(
          `SELECT o.id AS id, o.in_service_on AS since FROM asset_object o
            WHERE o.type_id = ? AND o.deleted_at IS NULL AND NOT EXISTS (
              SELECT 1 FROM asset_plan_rule r WHERE r.object_id = o.id
                AND r.kind = ? AND r.deleted_at IS NULL)`
        )
        .all(type.id, MAINTENANCE_KIND) as {
        id: string;
        since: string | null;
      }[];
      for (const each of missing) {
        savePlan(each.id, plan, each.since ?? world.today());
        made += 1;
      }
    }
    return made;
  };

  const typeOf = (typeId: string) =>
    asset.objectTypes.get(typeId as never) ??
    notFound(world, "type", "typeNotFound");

  const typeView = (typeId: string) => {
    const type = typeOf(typeId);
    return {
      id: type.id,
      code: type.code,
      name: type.name,
      identityLabel: type.identity.code.label,
      fields: asset.objectTypes.fields(type.id).map(fieldOf),
    };
  };

  return operationTable(world, "asset", {
    "asset.device.types": operation({
      input: z.object({}).optional(),
      // The sector's device types in their order (a vehicle type is the vehicle module's).
      run: () =>
        types.map((type) =>
          typeView(
            (
              asset.objectTypes.getByCode(type.code) as NonNullable<
                ReturnType<typeof asset.objectTypes.getByCode>
              >
            ).id
          )
        ),
    }),
    "asset.device.get": operation({
      input: z.object({ id }),
      run: ({ id: objectId }) => {
        const object =
          asset.objects.get(objectId as never) ??
          notFound(world, "id", "objectNotFound");
        const owner = object.owner?.party.id ?? null;
        return {
          id: object.id,
          version: object.version,
          type: typeView(object.typeId),
          code: object.code,
          name: object.name,
          owner,
          // An owner is a live account (`setOwner` writes accounts only).
          ownerName:
            owner === null
              ? ""
              : (
                  party.accounts.get(owner as never) as NonNullable<
                    ReturnType<typeof party.accounts.get>
                  >
                ).name,
          inServiceOn: object.inServiceOn,
          warrantyEndsOn: warranties.endsOn(object.id),
          note: object.note,
          custom: object.custom,
        };
      },
    }),
    "asset.device.plans.ensure": operation({
      input: z.object({}).optional(),
      write: true,
      run: () => ({ made: ensurePlans() }),
    }),
    "asset.device.plan.start": operation({
      input: z.object({ object: id, startOn: day }),
      write: true,
      // A device's maintenance counted from a day (a sample's past, a device's first service).
      // A device of a type without a maintenance default keeps no plan (`planned: false`).
      run: ({ object, startOn }) => {
        const detail =
          asset.objects.get(object as never) ??
          notFound(world, "object", "objectNotFound");
        const plan = planDefaultOf(typeOf(detail.typeId).code);
        if (plan === undefined) return { planned: false };
        savePlan(object, plan, startOn, planOf(object));
        return { planned: true };
      },
    }),
    "asset.device.save": operation({
      input: z.object({
        id: id.optional(),
        version: z.number().int().min(1).optional(),
        type: id,
        owner: id.optional(),
        code: z.string().trim(),
        name: z.string().trim().max(200).optional(),
        inServiceOn: day.nullable().optional(),
        warrantyEndsOn: day.nullable().optional(),
        note: z.string().max(2000).optional(),
        custom: z.record(z.string(), value).optional(),
      }),
      undo: "Cihaz kaydedildi",
      run: (input) => {
        typeOf(input.type);
        const saved = asset.objects.save({
          id: (input.id ?? null) as never,
          ...(input.id === undefined ? {} : { version: input.version }),
          typeId: input.type as never,
          code: input.code,
          ...(input.name === undefined ? {} : { name: input.name }),
          ...(input.inServiceOn === undefined
            ? {}
            : { inServiceOn: input.inServiceOn }),
          ...(input.note === undefined ? {} : { note: input.note }),
          ...(input.custom === undefined ? {} : { custom: input.custom }),
        } as never);
        if (input.owner !== undefined) setOwner(saved, input.owner);
        if (input.warrantyEndsOn !== undefined)
          warranties.set(saved, input.warrantyEndsOn);
        // A new device of a type with a maintenance default gets its plan at once.
        if (input.id === undefined) ensurePlans();
        return { id: saved };
      },
    }),
  });
};

export type { DeviceField, SectorObjectType };
export { DEFAULT_PARTY_TYPE, deviceOperations };
