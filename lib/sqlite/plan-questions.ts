import { serviceError } from "@handijitcom/engine-service-and-work-order";

import type { ServiceWorld } from "./world";

/** The words that answer what planning asks. */
const PAST_DAY = "past_day";
const BUSY = "busy";

/** Asks once before a day already gone is planned: "Yazdığınız gün geçti (01.01.2020). Doğru mu?". */
const askPastDay = (
  world: ServiceWorld,
  day: string,
  accept: readonly string[]
): void => {
  if (day >= world.today() || accept.includes(PAST_DAY)) return;
  throw serviceError(
    "INVALID",
    world.texts.pastDayAsked.replace(
      "{day}",
      day.split("-").reverse().join(".")
    ),
    { details: { reason: "pastDay", accept: PAST_DAY } }
  );
};

/**
 * Plans a person's hours: another work at that hour is a question, not a wall ("Rıza bu saatte
 * dolu … Yine de yazılsın mı?"). `save` takes the override once it was answered yes.
 */
const askBusy = <T>(
  world: ServiceWorld,
  accept: readonly string[],
  save: (override: string | undefined) => T
): T => {
  const isAnswered = accept.includes(BUSY);
  try {
    return save(isAnswered ? world.texts.busyAccepted : undefined);
  } catch (error) {
    // Only a busy hour names its conflicts, straight from the plan or through a record's channel.
    const { message, details } = error as {
      readonly message: string;
      readonly details?: { readonly conflicts?: unknown };
    };
    if (details?.conflicts === undefined || isAnswered) throw error;
    throw serviceError("CONFLICT", `${message} ${world.texts.busyAsked}`, {
      details: { ...details, reason: "busy", accept: BUSY } as never,
    });
  }
};

export { askBusy, askPastDay };
