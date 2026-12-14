import { Field, Input, SectionHeader, Select, Textarea } from "@handijitcom/ui";
import type { ReactElement } from "react";

/** A field of a form's revision as `forms.template.match` gives it (domain-dynamic-form's). */
type FormField = {
  readonly code: string;
  readonly label: string;
  readonly section: string;
  readonly help: string;
  readonly required: boolean;
  readonly kind: string;
  /** Its one normal answer, which the data process records when it is not answered. */
  readonly normalAnswer?: unknown;
  readonly options?: readonly { code: string; label: string }[];
  readonly multiple?: boolean;
  readonly unit?: string;
  readonly decimals?: number;
  readonly min?: number;
  readonly max?: number;
  readonly multiline?: boolean;
};

/** A form to fill: its template and the fields of its revision in force. */
type MatchedForm = {
  readonly template: string;
  readonly name: string;
  readonly fields: readonly FormField[];
};

/** The answers typed so far, by field code, as domain-dynamic-form keeps them. */
type Answers = Readonly<Record<string, unknown>>;

/** A number kept at 1/10 000 (domain-dynamic-form's `Qty4`) from what was typed ("12,5"). */
const qty4 = (typed: string): number | null => {
  const text = typed.trim().replace(/\./g, "").replace(",", ".");
  if (text === "" || Number.isNaN(Number(text))) return null;
  return Math.round(Number(text) * 10_000);
};

/** A kept `Qty4` as it is typed again ("12,5"). */
const typedOf = (value: unknown): string =>
  typeof value === "number" ? String(value / 10_000).replace(".", ",") : "";

const YES_NO = [
  { value: "yes", label: "Evet" },
  { value: "no", label: "Hayır" },
];

/**
 * One field's control under its visible label (ui `Field`, audit E09): a yes or no and a choice
 * as a select, a number, a measurement and a scale as a number box, a text as a box or an area.
 * Photos and signatures are the wizard's own steps, so they are not drawn here.
 */
const AnswerField = ({
  field,
  value,
  onChange,
}: {
  readonly field: FormField;
  readonly value: unknown;
  readonly onChange: (value: unknown) => void;
}): ReactElement | null => {
  const label = field.unit ? `${field.label} (${field.unit})` : field.label;
  const hint = field.help === "" ? undefined : field.help;
  const shell = (control: (id: string) => ReactElement) => (
    <Field
      label={label}
      isRequired={field.required}
      requiredLabel="(zorunlu)"
      {...(hint === undefined ? {} : { hint })}
    >
      {(props) => control(props.id)}
    </Field>
  );
  switch (field.kind) {
    case "yes_no":
      return shell((id) => (
        <Select
          id={id}
          label={field.label}
          placeholder="Seçin"
          options={YES_NO}
          value={value === true ? "yes" : value === false ? "no" : null}
          onChange={(chosen) => onChange(chosen === "yes")}
        />
      ));
    case "choice":
      return shell((id) => (
        <Select
          id={id}
          label={field.label}
          placeholder="Seçin"
          options={(field.options as NonNullable<FormField["options"]>).map(
            (option) => ({
              value: option.code,
              label: option.label,
            })
          )}
          value={typeof value === "string" ? value : null}
          onChange={onChange}
        />
      ));
    case "number":
    case "measurement":
    case "scale":
      return shell((id) => (
        <Input
          id={id}
          inputMode="decimal"
          value={
            field.kind === "scale"
              ? typeof value === "number"
                ? String(value)
                : ""
              : typedOf(value)
          }
          onChange={(event) =>
            onChange(
              field.kind === "scale"
                ? event.target.value === ""
                  ? null
                  : Number(event.target.value)
                : qty4(event.target.value)
            )
          }
        />
      ));
    case "text":
      return shell((id) =>
        field.multiline === true ? (
          <Textarea
            id={id}
            value={typeof value === "string" ? value : ""}
            onChange={(event) => onChange(event.target.value)}
          />
        ) : (
          <Input
            id={id}
            value={typeof value === "string" ? value : ""}
            onChange={(event) => onChange(event.target.value)}
          />
        )
      );
    default:
      return null;
  }
};

/**
 * A form's fields to fill (the intake's, audit E07): each under its visible label, grouped by
 * its section in the template's order. Only what was answered is sent; the data process fills
 * the rest with their normal answers (`forms.response.answer`), so a field not answered shows
 * that normal answer (`forms.template.match` gives it, audit N01): the screen, the record
 * and the printed receipt say the same. A field without a normal answer stays empty and prints
 * "–".
 */
const FormAnswers = ({
  form,
  answers,
  onChange,
}: {
  readonly form: MatchedForm;
  readonly answers: Answers;
  readonly onChange: (answers: Answers) => void;
}): ReactElement => {
  const sections = [...new Set(form.fields.map((field) => field.section))];
  const answer = (field: FormField) => (value: unknown) => {
    const next: Record<string, unknown> = { ...answers };
    if (value === null || value === "") delete next[field.code];
    else next[field.code] = value;
    onChange(next);
  };
  return (
    <div className="hd-service-form" data-testid="form-answers">
      {sections.map((section) => (
        <div key={section} className="hd-service-form">
          {section === "" ? null : (
            <SectionHeader title={section} size="sm" as="h3" />
          )}
          <div className="hd-service-fields">
            {form.fields
              .filter((field) => field.section === section)
              .map((field) => (
                <AnswerField
                  key={field.code}
                  field={field}
                  value={answers[field.code] ?? field.normalAnswer}
                  onChange={answer(field)}
                />
              ))}
          </div>
        </div>
      ))}
    </div>
  );
};

export type { Answers, MatchedForm };
export { FormAnswers };
