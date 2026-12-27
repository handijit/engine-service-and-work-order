import { DEFAULT_PARTY_TYPE } from "@handijitcom/domain-asset";
import { plateKey } from "@handijitcom/domain-vehicle";
import type {
  PlateKind,
  Vehicle,
  VehicleListRow,
} from "@handijitcom/domain-vehicle";
import { VEHICLE } from "@handijitcom/engine-service-and-work-order";
import { isLicensePlate } from "@handijitcom/tr";
import { z } from "zod";

import type { RecordServiceRow } from "@handijitcom/engine-kit";
import { refuseInUse } from "../in-use";
import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import { ownerSetter } from "../ownership";
import type { ServiceWorld } from "../world";

const text = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;
const nullable = <T>(value: unknown): T | null => (value ?? null) as T | null;

/** A plate's kind by how it is written: a foreign plate is taken as it is, never refused. */
const plateKindOf = (plate: string): PlateKind =>
  isLicensePlate(plateKey(plate)) ? "tr" : "other";

/**
 * The vehicle module (`vehicle`): domain-vehicle's card on its asset object, the vehicle type
 * installed at every start (idempotent), and `vehicle.validate`.
 */
const vehicleOperations = (world: ServiceWorld): ModuleOps => {
  const { vehicles, asset } = world.services;
  // The vehicle type is installed at every start while the module is on (idempotent).
  const typeId = world.isModuleOn("vehicle") ? vehicles.defineType().id : "";
  const setOwner = ownerSetter(world);

  const ownerOf = (objectId: string): string | null => {
    const owner = asset.ownership.current(objectId).owner;
    return owner !== null && owner.party.type === DEFAULT_PARTY_TYPE
      ? owner.party.id
      : null;
  };
  const row = (vehicle: VehicleListRow | Vehicle): RecordServiceRow => ({
    id: vehicle.id,
    version: vehicle.version,
    created_at: vehicle.createdAt,
    updated_at: vehicle.updatedAt,
    deleted_at: null,
    plate: vehicle.plate,
    vin: vehicle.vin,
    make: vehicle.make === "" ? null : vehicle.make,
    model: vehicle.model === "" ? null : vehicle.model,
    model_year: vehicle.modelYear,
    color: vehicle.color === "" ? null : vehicle.color,
    owner: ownerOf(vehicle.objectId),
    inspection_due_on: vehicle.inspectionDueOn,
    traffic_insurance_ends_on: vehicle.trafficInsuranceEndsOn,
    casco_ends_on: vehicle.cascoEndsOn,
    object: vehicle.objectId,
  });

  const records = world.bridge(VEHICLE, {
    list: ({ search, offset, limit }) => {
      const page = vehicles.list({
        ...(search === "" ? {} : { query: search }),
        offset,
        limit,
      });
      return { rows: page.rows.map(row), total: page.total };
    },
    get: (id) => {
      // The vehicle's page knows its asset object: its id opens the card too.
      const vehicle = vehicles.get(id) ?? vehicles.byObject(id);
      return vehicle === null ? null : row(vehicle);
    },
    save: ({ values, version }, previous) => {
      const has = (field: string): boolean => Object.hasOwn(values, field);
      const id = vehicles.save({
        id: previous === null ? null : previous.id,
        ...(previous === null ? { typeId } : { version: version as number }),
        ...(has("plate")
          ? {
              plate: text(values.plate) as string,
              plateKind: plateKindOf(text(values.plate) as string),
            }
          : {}),
        ...(has("vin") ? { vin: nullable<string>(values.vin) } : {}),
        ...(has("make") ? { make: text(values.make) ?? "" } : {}),
        ...(has("model") ? { model: text(values.model) ?? "" } : {}),
        ...(has("model_year")
          ? { modelYear: nullable<number>(values.model_year) }
          : {}),
        ...(has("color") ? { color: text(values.color) ?? "" } : {}),
        ...(has("inspection_due_on")
          ? { inspectionDueOn: nullable<string>(values.inspection_due_on) }
          : {}),
        ...(has("traffic_insurance_ends_on")
          ? {
              trafficInsuranceEndsOn: nullable<string>(
                values.traffic_insurance_ends_on
              ),
            }
          : {}),
        ...(has("casco_ends_on")
          ? { cascoEndsOn: nullable<string>(values.casco_ends_on) }
          : {}),
      });
      if (has("owner"))
        setOwner(
          (vehicles.get(id) as Vehicle).objectId,
          nullable<string>(values.owner)
        );
      return id;
    },
    remove: ({ id, version }) => {
      // The engine has found the row by now.
      refuseInUse(world, "object", [(vehicles.get(id) as Vehicle).objectId]);
      vehicles.remove(id, version);
    },
  });

  const handwritten = operationTable(world, "vehicle", {
    "vehicle.validate": operation({
      input: z.object({
        plate: z.string().nullable().optional(),
        vin: z.string().nullable().optional(),
      }),
      run: ({ plate, vin }) =>
        vehicles.validate({
          ...(plate === undefined
            ? {}
            : { plate, plateKind: plateKindOf(plate ?? "") }),
          ...(vin === undefined ? {} : { vin }),
        }),
    }),
  });

  return { ...records, ...handwritten };
};

export { vehicleOperations };
