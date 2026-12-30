import {
  Checkbox,
  Field,
  FormGridItem,
  Input,
  ScaledInput,
  Select,
} from "@handijitcom/ui";
import type { ReactElement } from "react";

import { fieldError, WholeNumberInput } from "../kit";
import type { IntakeCell } from "./intake-cells";
import { SEASONS, splitMarking } from "./storage-kit";
import type { StoredItem } from "./storage-kit";

/** A tyre set's columns as typed (the wizard's step and Düzenle). */
type SetFields = {
  readonly marking: string;
  readonly brand: string;
  readonly season: string;
  readonly pieces: string;
  readonly weekCode: string;
  /** Millimetres as `Qty4`, null when not measured. */
  readonly tread: number | null;
  readonly withRim: boolean;
};

/** A set's fields as the wizard and Düzenle start them. */
const fieldsOf = (item?: StoredItem): SetFields => ({
  marking:
    item === undefined
      ? ""
      : [item.size ?? "", item.loadIndex ?? ""].filter(Boolean).join(" "),
  brand: item?.brand ?? "",
  season: item?.season ?? "summer",
  pieces: String(item?.pieces ?? 4),
  weekCode: item?.weekCode ?? "",
  tread: item?.treadDepth ?? null,
  withRim: item?.withRim ?? false,
});

/** Why the typed set cannot be kept and the field that says so, or null. */
const setProblem = (
  fields: SetFields
): { readonly field: string; readonly text: string } | null => {
  const { size } = splitMarking(fields.marking);
  if (size === "")
    return {
      field: "tire.size",
      text: "Lastik ebadını yazın (ör. 205/55 R16 91V).",
    };
  const pieces = Number(fields.pieces);
  if (!Number.isInteger(pieces) || pieces < 1 || pieces > 99)
    return { field: "pieces", text: "Adedi 1 ile 99 arasında yazın." };
  if (fields.weekCode !== "" && !/^\d{4}$/.test(fields.weekCode))
    return {
      field: "tire.weekCode",
      text: "Üretim haftasını DOT'taki dört rakamla yazın (ör. 2423: 2023'ün 24. haftası).",
    };
  return null;
};

/** The set's columns as the operations take them. */
const tireOf = (
  fields: SetFields
): {
  readonly size: string;
  readonly brand: string;
  readonly season: string;
  readonly weekCode: string;
  readonly treadDepth: number | null;
  readonly withRim: boolean;
  readonly loadIndex: string;
} => {
  const { size, loadIndex } = splitMarking(fields.marking);
  return {
    size,
    brand: fields.brand.trim(),
    season: fields.season,
    weekCode: fields.weekCode.trim(),
    treadDepth: fields.tread,
    withRim: fields.withRim,
    loadIndex,
  };
};

type SetFieldsProps = {
  readonly fields: SetFields;
  readonly onChange: (fields: SetFields) => void;
  readonly error: unknown;
  /** Save was pressed: what is still wrong is said on its field too. */
  readonly isAsked?: boolean;
  readonly isReadOnly?: boolean;
  /** The size is where the typing starts (a dialog of the set's own). */
  readonly isFirst?: boolean;
};

/**
 * The set's seven fields (the intake and Düzenle): the size with its load index as the sidewall
 * writes it, the brand, the season, the count, the DOT week, the tread, the rims.
 */
const setCells = ({
  fields,
  onChange,
  error,
  isAsked = false,
  isReadOnly = false,
  isFirst = false,
}: SetFieldsProps): readonly IntakeCell[] => {
  const problem = isAsked ? setProblem(fields) : null;
  const errorOf = (field: string): string | undefined =>
    problem?.field === field ? problem.text : fieldError(error, field);
  return [
    {
      key: "marking",
      node: (
        <Field
          label="Ebat ve yük endeksi"
          isRequired
          error={errorOf("tire.size")}
        >
          {(props) => (
            <Input
              {...props}
              autoFocus={isFirst}
              autoComplete="off"
              placeholder="205/55 R16 91V"
              value={fields.marking}
              readOnly={isReadOnly}
              onChange={(event) =>
                onChange({ ...fields, marking: event.target.value })
              }
            />
          )}
        </Field>
      ),
    },
    {
      key: "brand",
      node: (
        <Field label="Lastik markası" error={errorOf("tire.brand")}>
          {(props) => (
            <Input
              {...props}
              value={fields.brand}
              readOnly={isReadOnly}
              onChange={(event) =>
                onChange({ ...fields, brand: event.target.value })
              }
            />
          )}
        </Field>
      ),
    },
    {
      key: "season",
      node: (
        <Field label="Sezon">
          {(props) => (
            <Select<string>
              id={props.id}
              label="Sezon"
              options={SEASONS.map((each) => ({
                value: each.value,
                label: each.label,
              }))}
              value={fields.season}
              isDisabled={isReadOnly}
              onChange={(value) =>
                onChange({ ...fields, season: value ?? "summer" })
              }
            />
          )}
        </Field>
      ),
    },
    {
      key: "pieces",
      node: (
        <Field label="Adet" error={errorOf("pieces")}>
          {(props) => (
            <WholeNumberInput
              {...props}
              value={fields.pieces}
              readOnly={isReadOnly}
              onChange={(value) => onChange({ ...fields, pieces: value })}
            />
          )}
        </Field>
      ),
    },
    {
      key: "week",
      node: (
        <Field
          label="Üretim haftası ve yılı (DOT)"
          error={errorOf("tire.weekCode")}
        >
          {(props) => (
            <Input
              {...props}
              // A code (week and year), written as it is: never grouped.
              data-qa-code=""
              autoComplete="off"
              inputMode="numeric"
              maxLength={4}
              placeholder="2423"
              value={fields.weekCode}
              readOnly={isReadOnly}
              onChange={(event) =>
                onChange({ ...fields, weekCode: event.target.value.trim() })
              }
            />
          )}
        </Field>
      ),
    },
    {
      key: "tread",
      node: (
        <Field label="Diş derinliği (en az)" error={errorOf("tire.treadDepth")}>
          {(props) => (
            <ScaledInput
              {...props}
              scaleDigits={4}
              maxFractionDigits={1}
              min={0}
              max={300_000}
              suffix="mm"
              value={fields.tread}
              readOnly={isReadOnly}
              onChange={(value) => onChange({ ...fields, tread: value })}
            />
          )}
        </Field>
      ),
    },
    {
      key: "rim",
      node: (
        <div className="hd-service-tick">
          <Checkbox
            label="Jantlı"
            checked={fields.withRim}
            disabled={isReadOnly}
            onChange={(event) =>
              onChange({ ...fields, withRim: event.target.checked })
            }
          />
        </div>
      ),
    },
  ];
};

/** The set's fields as items of a dialog's FormGrid: two a row. */
const SetCells = (props: SetFieldsProps): ReactElement => (
  <>
    {setCells(props).map(({ key, node }) => (
      <FormGridItem key={key} span={key === "rim" ? 12 : 6}>
        {node}
      </FormGridItem>
    ))}
  </>
);

export type { SetFields };
export { fieldsOf, SetCells, setCells, setProblem, tireOf };
