import type { ObjectId } from "@handijitcom/domain-asset";
import { formatPlate } from "@handijitcom/domain-vehicle";

import type { ServiceWorld } from "./world";

/**
 * A meter reading as a document prints it: its value, its unit's word ("km", "saat") and the
 * meter's name ("Kilometre").
 */
type CardReading = {
  readonly value: number;
  readonly unit: string;
  readonly label: string;
  readonly day: string;
};

/** Each meter unit's word and the meter's name (domain-asset's `METER_UNITS`). */
const UNIT_WORDS: Readonly<Record<string, { unit: string; label: string }>> = {
  km: { unit: "km", label: "Kilometre" },
  hour: { unit: "saat", label: "Çalışma saati" },
  reading: { unit: "", label: "Sayaç" },
};

/**
 * A service object as people read it (section 6.4): its identity as shown (a vehicle's
 * plate spaced, "34 ORN 100", where the stored code is the key "34ORN100"), the name of that
 * identity (its type's: "Plaka", "Seri no"), its name, a vehicle's make, model and year, and the
 * meter reading that belongs to the document: a work order's own, none when it was not read on that
 * job; the last that counts where no job is asked of.
 */
type ObjectCard = {
  readonly id: string;
  readonly code: string;
  readonly codeLabel: string;
  readonly name: string;
  /** Its kind in the program's words ("Kombi"); null for a vehicle, whose card keeps none. */
  readonly kind: string | null;
  readonly make: string | null;
  readonly model: string | null;
  readonly year: number | null;
  /** The meter's name of its type ("Kilometre"); null for a type without a meter (a phone). */
  readonly meterLabel: string | null;
  /** Its unit's word ("km"). */
  readonly meterUnit: string | null;
  readonly meter: CardReading | null;
};

/** The vehicle card of an object, null for one that has none (any object without `vehicle`). */
const vehicleOf = (world: ServiceWorld, objectId: string) =>
  world.services.vehicles.byObject(objectId as ObjectId);

type Database = ServiceWorld["engine"]["context"]["db"];
const plates = new WeakMap<Database, ReturnType<Database["prepare"]>>();

/** The stored plate of an object's vehicle card, by index: a list asks it for each of its rows. */
const plateOf = (world: ServiceWorld, objectId: string): string | undefined => {
  const { db } = world.engine.context;
  const read =
    plates.get(db) ??
    db.prepare(
      `SELECT o.code AS code FROM vehicle_profile p JOIN asset_object o ON o.id = p.object_id
        WHERE p.object_id = ? AND p.deleted_at IS NULL AND o.deleted_at IS NULL`
    );
  plates.set(db, read);
  return (read.get(objectId) as { code: string } | undefined)?.code;
};

/** A device taken in without its number (domain-asset reads the words back as none). */
const NO_CODE = "Seri no yok";

/**
 * An object's identity as it is shown: a vehicle's plate as its card shows it, any other code as
 * kept, and that there is none of a device without one. Every screen and document that names an object takes it from here.
 */
const shownCode = (
  world: ServiceWorld,
  objectId: string,
  code: string
): string => {
  const plate = plateOf(world, objectId);
  return plate === undefined ? code || NO_CODE : formatPlate(plate);
};

/** The object's card (see `ObjectCard`); null for an object that is not there. */
const objectCard = (
  world: ServiceWorld,
  objectId: string,
  source?: string
): ObjectCard | null => {
  const { asset } = world.services;
  const object = asset.objects.get(objectId as ObjectId);
  if (object === null) return null;
  const vehicle = vehicleOf(world, objectId);
  const own =
    source === undefined
      ? undefined
      : asset.meters
          .history(object.id)
          .find((reading) => reading.source?.id === source && !reading.voided);
  // A job's paper says what was read on that job, never another visit's kilometres.
  const reading =
    source === undefined ? asset.meters.last(object.id) : (own ?? null);
  return {
    id: object.id,
    code: vehicle?.plate ?? object.code,
    codeLabel: object.type.identity.code.label,
    name:
      vehicle === null
        ? object.name
        : [vehicle.make, vehicle.model]
            .filter((part) => part !== "")
            .join(" ") || object.name,
    kind: vehicle === null ? object.type.name : null,
    make: vehicle === null || vehicle.make === "" ? null : vehicle.make,
    model: vehicle === null || vehicle.model === "" ? null : vehicle.model,
    year: vehicle?.modelYear ?? null,
    meterLabel:
      object.type.meterUnit === null
        ? null
        : (UNIT_WORDS[object.type.meterUnit] as { label: string }).label,
    meterUnit:
      object.type.meterUnit === null
        ? null
        : (UNIT_WORDS[object.type.meterUnit] as { unit: string }).unit,
    meter:
      reading === null
        ? null
        : {
            value: reading.value,
            ...(UNIT_WORDS[reading.unit] as { unit: string; label: string }),
            day: reading.day,
          },
  };
};

export type { ObjectCard };
/**
 * `service_object_code(object_id, code)` in the file's SQL: an object's code as `shownCode`
 * shows it (a vehicle's plate spaced), for the reports, the dashboard's tiles and the lists that
 * read objects in SQL. Null stays null (a work order without an object).
 */
const registerObjectCode = (world: ServiceWorld): void => {
  (
    world.engine.db.raw as unknown as {
      function: (
        name: string,
        options: { deterministic: boolean },
        fn: (objectId: string | null, code: string | null) => string | null
      ) => void;
    }
  ).function(
    "service_object_code",
    { deterministic: false },
    (objectId, code) =>
      objectId === null || code === null
        ? code
        : shownCode(world, objectId, code)
  );
};

/**
 * What the program calls its objects' identity: one label for all their types ("Plaka"), else the
 * general "Kimlik no".
 */
const objectCodeLabel = (world: ServiceWorld): string => {
  const [label, ...others] = new Set(
    world.services.asset.objectTypes
      .list()
      .map((type) => type.identity.code.label)
  );
  return label === undefined || others.length > 0 ? "Kimlik no" : label;
};

export { objectCard, objectCodeLabel, registerObjectCode, shownCode };
