import { SuggestField } from "@handijitcom/app-kit/react";
import type { SuggestOption } from "@handijitcom/app-kit/react";
import { Field, formatPhone } from "@handijitcom/ui";
import type { ChangeEvent, ReactElement, Ref } from "react";
import { useMemo } from "react";

import { useService } from "../kit";
import type { Page } from "../kit";

/** A customer on record as a name or a phone field offers one. */
type KnownCustomer = SuggestOption & {
  readonly name: string;
  readonly phone: string;
};

/** What a form's typed fields offer of the records: the latest while nothing is typed. */
type Known = {
  readonly customers: (text: string) => Promise<readonly KnownCustomer[]>;
  /** The vehicles, the devices; one customer's alone when `owner` is given. */
  readonly objects: (
    text: string,
    owner?: string
  ) => Promise<readonly SuggestOption[]>;
  /** The makes, the models of a make, the names of a device type written before. */
  readonly words: (
    field: "make" | "model" | "name",
    of?: { readonly make?: string; readonly type?: string }
  ) => (text: string) => Promise<readonly SuggestOption[]>;
};

/** Most a list offers: more is found by typing on. */
const MOST = 8;

const joined = (parts: readonly string[]): string =>
  parts.filter((part) => part !== "").join(" · ");

const useKnown = (): Known => {
  const { call } = useService();
  return useMemo(
    () => ({
      customers: async (text) =>
        (
          await call<
            readonly {
              id: string;
              name: string;
              phone: string;
              codes: readonly string[];
            }[]
          >("workorder.view.customers", { search: text, limit: MOST })
        ).map(({ id, name, phone, codes }) => {
          const written = phone === "" ? "" : formatPhone(phone);
          return {
            value: id,
            label: name,
            description: joined([
              written,
              codes.length > 3
                ? `${codes.slice(0, 3).join(", ")}…`
                : codes.join(", "),
            ]),
            name,
            phone: written,
          };
        }),
      objects: async (text, owner) =>
        (
          await call<
            Page<{ id: string; code: string; name: string; owner: string }>
          >("workorder.view.objects", {
            ...(text.trim() === "" ? {} : { search: text }),
            ...(owner === undefined ? {} : { owner }),
            limit: MOST,
          })
        ).rows.map((row) => ({
          value: row.id,
          // A device whose number is gone is named by what it is.
          label: row.code === "" ? row.name : row.code,
          description: joined([row.code === "" ? "" : row.name, row.owner]),
        })),
      words:
        (field, of = {}) =>
        async (text) =>
          (
            await call<readonly string[]>("workorder.view.known", {
              field,
              search: text,
              ...of,
            })
          ).map((value) => ({ value, label: value })),
    }),
    [call]
  );
};

/** A field of the form both typed in and picked from the records. */
const KnownField = <Option extends SuggestOption>({
  label,
  value,
  search,
  onChange,
  onPick,
  newLabel,
  onClear,
  onLeave,
  isRequired = false,
  isReadOnly = false,
  type,
  placeholder,
  hint,
  error,
  autoFocus,
  ref,
  testId,
}: {
  readonly label: string;
  readonly value: string;
  readonly search: (text: string) => Promise<readonly Option[]>;
  readonly onChange: (
    text: string,
    event: ChangeEvent<HTMLInputElement>
  ) => void;
  readonly onPick: (option: Option) => void;
  /** The row under no match: "Yeni müşteri: Ali Can". */
  readonly newLabel?: (text: string) => string;
  /** Takes the chosen record off; given only while there is one. */
  readonly onClear?: (() => void) | undefined;
  readonly onLeave?: () => void;
  readonly isRequired?: boolean;
  readonly isReadOnly?: boolean;
  readonly type?: "text" | "tel";
  readonly placeholder?: string | undefined;
  readonly hint?: string | undefined;
  readonly error?: string | undefined;
  readonly autoFocus?: boolean;
  readonly ref?: Ref<HTMLInputElement>;
  readonly testId?: string;
}): ReactElement => (
  <Field
    label={label}
    isRequired={isRequired}
    error={error}
    {...(hint === undefined ? {} : { hint })}
  >
    {(props) => (
      <div onBlur={onLeave}>
        <SuggestField<Option>
          {...props}
          label={label}
          value={value}
          search={search}
          onChange={onChange}
          onPick={onPick}
          isReadOnly={isReadOnly}
          {...(newLabel === undefined ? {} : { newLabel })}
          {...(onClear === undefined ? {} : { onClear })}
          {...(type === undefined ? {} : { type })}
          {...(placeholder === undefined ? {} : { placeholder })}
          {...(autoFocus === undefined ? {} : { autoFocus })}
          {...(ref === undefined ? {} : { ref })}
          {...(testId === undefined ? {} : { testId })}
        />
      </div>
    )}
  </Field>
);

export type { Known, KnownCustomer };
export { KnownField, useKnown };
