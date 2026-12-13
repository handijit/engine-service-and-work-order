import type {
  RecordServiceRow,
  RecordServiceSave,
} from "@handijitcom/engine-kit";

/**
 * A field's value after a save: the one given, else the stored one (null on a new record). The
 * owners' services write a record whole, so a change sends every field.
 */
const fieldOf =
  (values: RecordServiceSave["values"], previous: RecordServiceRow | null) =>
  (field: string): unknown =>
    Object.hasOwn(values, field) ? values[field] : (previous?.[field] ?? null);

/** Text of a field (empty for none). */
const textOf = (value: unknown): string =>
  typeof value === "string" ? value : "";

export { fieldOf, textOf };
