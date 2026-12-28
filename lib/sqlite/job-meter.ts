import type { MeterReading, ObjectId } from "@handijitcom/domain-asset";
import { zonedTimeToInstant } from "@handijitcom/date";
import { WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";
import type { WorkOrder } from "@handijitcom/domain-work-order";
import { serviceError } from "@handijitcom/engine-service-and-work-order";

import { objectCard } from "./object-card";
import type { ServiceWorld } from "./world";

type JobMeter = {
  /** The kilometres (hours) written on the job itself, or null. */
  readonly of: (order: WorkOrder) => MeterReading | null;
  /**
   * Writes the job's kilometres on its object, in place of what was written on it before (null
   * takes them off); they stay on the job's own day. One that does not go with the readings around
   * it is asked of ("Önceki gelişte 70.800 km. Yazdığınız 12 km. Doğru mu?") until `isSure`. The readings after
   * it that looked wrong beside the old one count again.
   */
  readonly set: (
    order: WorkOrder,
    objectId: string,
    value: number | null,
    isSure: boolean
  ) => void;
};

/** When a job's kilometres were read when the hour is not known. */
const READ_AT = "09:00";

/** The meter reading of a job: what was read at its intake. */
const jobMeter = (world: ServiceWorld): JobMeter => {
  const { meters } = world.services.asset;
  const readings = (objectId: string): MeterReading[] =>
    meters.history(objectId as ObjectId).filter(({ voided }) => !voided);
  const ownOf = (
    objectId: string | null,
    orderId: string
  ): MeterReading | null =>
    objectId === null
      ? null
      : (readings(objectId).find(({ source }) => source?.id === orderId) ??
        null);

  const doubt = (objectId: string, reading: MeterReading): never => {
    const others = readings(objectId).filter(
      ({ id, trusted }) => trusted && id !== reading.id
    );
    // The latest first: the one before it, else the first after it.
    const before = others.find(({ at }) => at <= reading.at);
    const other = before ?? (others.at(-1) as MeterReading);
    const { meterUnit } = objectCard(world, objectId) as {
      meterUnit: string;
    };
    const number = (value: number): string => value.toLocaleString("tr-TR");
    const message = (
      before === undefined ? world.texts.meterAfter : world.texts.meterBefore
    )
      .replace("{date}", other.day.split("-").reverse().join("."))
      .replace("{last}", number(other.value))
      .replaceAll("{unit}", meterUnit)
      .replace("{value}", number(reading.value));
    throw serviceError("INVALID", message, {
      fields: [{ field: "meter", message }],
      details: { reason: "meterDoubt", accept: "meter" },
    });
  };

  return {
    of: (order) => ownOf(order.objectId, order.id),
    set: (order, objectId, value, isSure) => {
      const old = ownOf(order.objectId, order.id);
      if (old !== null) {
        if (old.objectId === objectId && old.value === value) return;
        meters.void(old.id, world.texts.meterCorrected);
      }
      if (value === null) return;
      const reading = meters.post({
        objectId: objectId as ObjectId,
        value,
        at:
          old?.at ??
          (order.openedOn === world.today()
            ? world.moment()
            : new Date(
                zonedTimeToInstant(order.openedOn, READ_AT, {
                  timeZone: world.timeZone,
                })
              ).toISOString()),
        source: { type: WORK_ORDER_TYPE, id: order.id },
      });
      if (reading.flag !== null) {
        if (!isSure) doubt(objectId, reading);
        meters.confirm(reading.id);
      }
      // From this job on, the latest last: each that goes on from the one before it.
      let last = value;
      for (const each of readings(objectId)
        .filter(({ at }) => at > reading.at)
        .reverse()) {
        if (!each.trusted && each.value >= last) meters.confirm(each.id);
        if (each.trusted || each.value >= last) last = each.value;
      }
    },
  };
};

export type { JobMeter };
export { jobMeter };
