import { Field, SegmentedControl, Select } from "@handijitcom/ui";
import type { ComponentProps, ReactElement } from "react";

type SelectProps = ComponentProps<typeof Select<string>>;

/**
 * A choice with its label written above it, like every other field of a form (`Field`): ui's
 * `Select` names itself for a screen reader only.
 */
const FieldSelect = (props: SelectProps): ReactElement => (
  <Field label={props.label}>
    {(field) => <Select {...props} id={field.id} />}
  </Field>
);

/** A segmented choice of a form (a payment method, a mode) with its label written above it. */
const FieldSegmented = <T extends string>(
  props: ComponentProps<typeof SegmentedControl<T>>
): ReactElement => (
  <Field label={props.label}>
    {(field) => <SegmentedControl<T> {...props} id={field.id} />}
  </Field>
);

export { FieldSegmented, FieldSelect };
