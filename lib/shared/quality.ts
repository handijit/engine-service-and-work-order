import { foldTurkish } from "@handijitcom/tr";

/**
 * A part's quality class (engine document section 1.1, the telefon tamiri row: Orijinal, Servis
 * paketi, Muadil) with its support period: the days a part of the class, or a repair done with
 * it, is supported after it is handed over; null for no support period. The setting
 * `catalog.qualityClasses` keeps the list; a sector gives its own classes in its default and the
 * user sets each class's days in Parça ve stok › Kurallar.
 */
type QualityClass = {
  /** The stored code: domain-product's (`original`, `equivalent`) or a sector's (`service_pack`). */
  readonly code: string;
  /** The class as people say it ("Orijinal"). */
  readonly label: string;
  readonly supportDays: number | null;
};

/** domain-product's own classes: every file knows them; a sector's others are added to it. */
const PRODUCT_QUALITY_CLASSES: readonly string[] = Object.freeze([
  "original",
  "equivalent",
]);

/** The engine's default list: domain-product's two classes, with no support period. */
const DEFAULT_QUALITY_CLASSES: readonly QualityClass[] = Object.freeze([
  { code: "original", label: "Orijinal", supportDays: null },
  { code: "equivalent", label: "Muadil", supportDays: null },
]);

const isClass = (value: unknown): value is QualityClass => {
  if (typeof value !== "object" || value === null) return false;
  const { code, label, supportDays } = value as Record<string, unknown>;
  return (
    typeof code === "string" &&
    code !== "" &&
    typeof label === "string" &&
    (supportDays === null ||
      (typeof supportDays === "number" &&
        Number.isInteger(supportDays) &&
        supportDays >= 0))
  );
};

/** The classes a setting's value holds (`catalog.qualityClasses`): the well-formed ones, in order. */
const qualityClassesOf = (value: unknown): readonly QualityClass[] =>
  Array.isArray(value) ? value.filter(isClass) : [];

/** The class codes a list adds to domain-product's (its `createProductService` `qualityClasses`). */
const addedQualityClasses = (value: unknown): readonly string[] =>
  qualityClassesOf(value)
    .map((each) => each.code)
    .filter((code) => !PRODUCT_QUALITY_CLASSES.includes(code));

/**
 * The product code kind of a card's device model (domain-product's `codeKinds`): a repair priced
 * for one model ("iPhone 13", Model fiyatları) is a service card with the model as such a code.
 */
const MODEL_CODE_KIND = "model";

/**
 * A device's or a price's model folded for matching (`@handijitcom/tr`'s search folding, so
 * "IPHONE 13" and "iPhone 13" are one model), its spaces collapsed.
 */
const modelKey = (text: string): string =>
  foldTurkish(text).trim().replace(/\s+/g, " ");

/**
 * Whether a model price fits a device: the device's name is the model, or ends with it after a
 * space (a device "Apple iPhone 13" takes "iPhone 13"'s prices, not "iPhone 13 Pro"'s).
 */
const modelFits = (deviceName: string, model: string): boolean => {
  const device = modelKey(deviceName);
  const own = modelKey(model);
  return own !== "" && (device === own || device.endsWith(` ${own}`));
};

export type { QualityClass };
export {
  addedQualityClasses,
  MODEL_CODE_KIND,
  modelFits,
  modelKey,
  DEFAULT_QUALITY_CLASSES,
  PRODUCT_QUALITY_CLASSES,
  qualityClassesOf,
};
