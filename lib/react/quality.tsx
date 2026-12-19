import { qualityClassesOf } from "@handijitcom/engine-service-and-work-order";
import type { QualityClass } from "@handijitcom/engine-service-and-work-order";

import { readSetting, useLoad, useService } from "./kit";

/**
 * The parts' quality classes with their support days (`catalog.qualityClasses`), for the screens
 * of a program that has them (`profile.qualityClasses`); none for the others.
 */
const useQualityClasses = (round = 0): readonly QualityClass[] => {
  const { call, profile } = useService();
  const load = useLoad(
    async () =>
      profile.qualityClasses === true
        ? qualityClassesOf(await readSetting(call, "catalog.qualityClasses"))
        : [],
    [round]
  );
  return load.data ?? [];
};

/** A class's name ("Orijinal"); "–" for none, the code itself for a class no longer listed. */
const classLabel = (
  classes: readonly QualityClass[],
  code: string | null | undefined
): string =>
  code === null || code === undefined || code === ""
    ? "–"
    : (classes.find((each) => each.code === code)?.label ?? code);

/** A support period as people say it: "180 gün", "–" for none. */
const supportDaysText = (days: number | null | undefined): string =>
  days === null || days === undefined ? "–" : `${String(days)} gün`;

/**
 * The days a part or a repair is supported: its own, else its class's; null for none.
 */
const supportDaysOf = (
  classes: readonly QualityClass[],
  code: string | null | undefined,
  own: number | null | undefined
): number | null =>
  own ?? classes.find((each) => each.code === code)?.supportDays ?? null;

export { classLabel, supportDaysOf, supportDaysText, useQualityClasses };
