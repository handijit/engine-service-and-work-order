import { ContentCard, WriteFormDialog } from "@handijitcom/app-kit/react";
import { withUnit } from "@handijitcom/domain-dynamic-form";
import {
  Alert,
  Button,
  Checkbox,
  DataTable,
  EmptyState,
  Field,
  FormGrid,
  FormGridItem,
  formatDate,
  Input,
  Select,
  StatusBadge,
  Textarea,
  toast,
  UIVariant,
} from "@handijitcom/ui";
import type { DataTableColumn } from "@handijitcom/ui";
import { numberCell } from "@handijitcom/ui/table-cells";
import type { ReactElement } from "react";
import { useState } from "react";

import { saveCell, sayError, useLoad, useService } from "../kit";

/** A form's field as domain-dynamic-form keeps it (the kinds a measurement form uses). */
type FormField = {
  readonly code: string;
  readonly label: string;
  readonly kind: string;
  readonly required: boolean;
  readonly help: string;
  readonly unit?: string;
  readonly decimals?: number;
  readonly lower?: number | null;
  readonly upper?: number | null;
  readonly normal?: boolean | null;
  readonly multiline?: boolean;
  readonly options?: readonly {
    readonly code: string;
    readonly label: string;
  }[];
};

/** A filled form: its answers by field code and the codes out of normal. */
type Filled = {
  readonly id: string;
  readonly version: number;
  readonly filledOn: string;
  readonly workOrder: { readonly id: string; readonly code: string } | null;
  readonly answers: Readonly<Record<string, unknown>>;
  readonly outOfNormal: readonly string[];
};

type Warning = { readonly label: string; readonly text: string };

/** A work order's measurement forms (`forms.measurement.ofWorkOrder`). */
type OrderForms = {
  readonly object: string | null;
  readonly forms: readonly {
    readonly template: string;
    readonly code: string;
    readonly name: string;
    readonly fields: readonly FormField[];
    readonly filled: Filled | null;
    readonly previous: Filled | null;
  }[];
  readonly warnings: readonly Warning[];
};

/** An object's measurement forms with every time each was filled (`forms.measurement.ofObject`). */
type ObjectForms = {
  readonly forms: readonly {
    readonly template: string;
    readonly code: string;
    readonly name: string;
    readonly fields: readonly FormField[];
    readonly filled: readonly Filled[];
  }[];
  readonly warnings: readonly Warning[];
};

const SCALE = 10_000;

/** A number field's value (`Qty4`) as a person reads it: its decimals and its unit. */
const numberText = (field: FormField, value: unknown): string => {
  if (typeof value !== "number") return "–";
  const text = (value / SCALE).toLocaleString("tr-TR", {
    minimumFractionDigits: field.decimals ?? 0,
    maximumFractionDigits: field.decimals ?? 0,
  });
  return withUnit(text, field.unit);
};

/** Any answer as a person reads it. */
const answerText = (field: FormField, value: unknown): string => {
  if (value === undefined || value === null || value === "") return "–";
  if (field.kind === "number" || field.kind === "measurement")
    return numberText(field, value);
  if (field.kind === "yes_no") return value === true ? "Evet" : "Hayır";
  if (field.kind === "choice")
    return (
      field.options?.find((option) => option.code === value)?.label ??
      String(value)
    );
  return String(value);
};

/**
 * A field's normal in words: a measurement's band ("%8,5 – %10,5", "10 – 25 mbar", "≤ 100 ppm"), a check's normal
 * answer ("Evet").
 */
const bandText = (field: FormField): string => {
  if (field.kind === "yes_no" && typeof field.normal === "boolean")
    return field.normal ? "Evet" : "Hayır";
  if (field.kind !== "measurement") return "–";

  const lower = field.lower ?? null;
  const upper = field.upper ?? null;
  if (lower === null && upper === null) return "–";
  if (lower === null) return `≤ ${numberText(field, upper)}`;
  if (upper === null) return `≥ ${numberText(field, lower)}`;
  // A per cent sign belongs to each number; another unit is written once, after both.
  const from = field.unit === "%" ? field : { ...field, unit: "" };
  return `${numberText(from, lower)} – ${numberText(field, upper)}`;
};

/** A typed number ("12,5") as `Qty4`; null for an empty field, NaN for one that is not a number. */
const qtyOf = (text: string): number | null => {
  const cleaned = text.trim().replace(/\s/gu, "").replace(",", ".");
  if (cleaned === "") return null;
  return /^-?\d+(\.\d+)?$/u.test(cleaned)
    ? Math.round(Number(cleaned) * SCALE)
    : Number.NaN;
};

const OutOfNormal = (): ReactElement => (
  <StatusBadge tone="danger">Sınır dışı</StatusBadge>
);

/** The leak suspicion and the like, above the forms. */
const Warnings = ({
  warnings,
}: {
  readonly warnings: readonly Warning[];
}): ReactElement | null =>
  warnings.length === 0 ? null : (
    <>
      {warnings.map((warning) => (
        <Alert key={warning.label} tone="danger" title={warning.label}>
          {warning.text}
        </Alert>
      ))}
    </>
  );

/**
 * A work order's Ölçümler tab (engine document section 4.2 Form şablonu): each measurement form
 * of its object's type with this job's values beside the object's previous ones and the normal
 * band, a value outside it marked; "Ölçüm gir" fills it, only what is out of normal needing a
 * value of its own (a check takes its normal answer).
 */
const MeasurementsTab = ({
  workOrder,
  isLocked,
}: {
  readonly workOrder: string;
  /** A finished or cancelled job is read only. */
  readonly isLocked: boolean;
}): ReactElement => {
  const { call, term } = useService();
  const [round, setRound] = useState(0);
  const [filling, setFilling] = useState<OrderForms["forms"][number] | null>(
    null
  );
  const load = useLoad(
    () => call<OrderForms>("forms.measurement.ofWorkOrder", { workOrder }),
    [workOrder, round]
  );
  const forms = load.data?.forms ?? [];
  return (
    <>
      <Warnings warnings={load.data?.warnings ?? []} />
      {forms.length === 0 ? (
        <ContentCard>
          <EmptyState
            title="Bu cihazın ölçüm formu yok."
            description={`Ölçüm formları cihaz türüne göre ${term("workOrder.plural")} > Ölçüm formları'ndadır.`}
          />
        </ContentCard>
      ) : (
        forms.map((form) => (
          <ContentCard
            key={form.template}
            title={form.name}
            {...(isLocked
              ? {}
              : {
                  actions: (
                    <Button
                      type="button"
                      variant={UIVariant.SECONDARY}
                      onClick={() => setFilling(form)}
                    >
                      {form.filled === null ? "Ölçüm gir" : "Ölçümü düzenle"}
                    </Button>
                  ),
                })}
          >
            <DataTable<FormField>
              label={form.name}
              rows={form.fields.filter((field) => field.kind !== "text")}
              getRowKey={(row) => row.code}
              columns={[
                {
                  key: "label",
                  label: "Ölçüm",
                  isAlwaysVisible: true,
                  render: (row) => row.label,
                },
                {
                  key: "value",
                  label: "Bu iş",
                  render: (row) =>
                    answerText(row, form.filled?.answers[row.code]),
                  // "Ölçüm gir" fills the form first; its numbers are then typed here.
                  edit: numberCell<FormField>({
                    scaleDigits: 4,
                    value: (row) =>
                      (form.filled?.answers[row.code] as number | null) ?? null,
                    canEdit: (row) =>
                      !isLocked &&
                      form.filled !== null &&
                      (row.kind === "number" || row.kind === "measurement"),
                    onSave: (row, value) =>
                      value === null && row.required
                        ? "Bu ölçümü yazın."
                        : saveCell(async () => {
                            // Over the answers as they are now: another cell of the form may
                            // have been written since the table was read.
                            const now = await call<OrderForms>(
                              "forms.measurement.ofWorkOrder",
                              { workOrder }
                            );
                            await call("forms.measurement.save", {
                              workOrder,
                              template: form.template,
                              values: {
                                ...now.forms.find(
                                  (each) => each.template === form.template
                                )?.filled?.answers,
                                [row.code]: value,
                              },
                            });
                            load.reload();
                          }),
                  }),
                },
                {
                  key: "previous",
                  label:
                    form.previous === null
                      ? "Önceki"
                      : `Önceki (${formatDate(form.previous.filledOn)})`,
                  render: (row) =>
                    answerText(row, form.previous?.answers[row.code]),
                },
                {
                  key: "band",
                  label: "Normal aralık",
                  render: (row) => bandText(row),
                },
                {
                  key: "state",
                  label: "Durum",
                  render: (row) =>
                    form.filled?.outOfNormal.includes(row.code) === true ? (
                      <OutOfNormal />
                    ) : form.filled === null ? (
                      "–"
                    ) : (
                      <StatusBadge tone="success">Uygun</StatusBadge>
                    ),
                },
              ]}
            />
          </ContentCard>
        ))
      )}
      {filling === null || load.isLoading ? null : (
        <MeasurementDialog
          workOrder={workOrder}
          forms={[filling]}
          onClose={() => setFilling(null)}
          onSaved={() => {
            setFilling(null);
            setRound((value) => value + 1);
          }}
        />
      )}
    </>
  );
};

/** What is typed in a form and not saved yet. */
type FormDraft = {
  readonly texts: Readonly<Record<string, string>>;
  readonly checks: Readonly<Record<string, boolean>>;
  readonly errors: Readonly<Record<string, string>>;
  readonly isTouched: boolean;
};

/** A form as it opens: with what it was filled with before, else empty. */
const draftOf = (form: OrderForms["forms"][number]): FormDraft => {
  const initial = form.filled?.answers ?? {};
  return {
    texts: Object.fromEntries(
      form.fields.map((field) => {
        const value = initial[field.code];
        if (
          (field.kind === "number" || field.kind === "measurement") &&
          typeof value === "number"
        )
          return [
            field.code,
            (value / SCALE).toLocaleString("tr-TR", { useGrouping: false }),
          ];
        return [field.code, typeof value === "string" ? value : ""];
      })
    ),
    checks: Object.fromEntries(
      form.fields
        .filter((field) => field.kind === "yes_no")
        .map((field) => [
          field.code,
          typeof initial[field.code] === "boolean"
            ? (initial[field.code] as boolean)
            : field.normal === true,
        ])
    ),
    errors: {},
    isTouched: false,
  };
};

/**
 * Ölçüm gir (FormDialog by the form's field count): each field by its kind, a measurement with
 * its unit and its normal band under it, the object's previous value as its hint. A device with
 * several forms has the form as its first field; what is typed in one waits while another is open,
 * and the window stays until every form written in is saved.
 */
const MeasurementDialog = ({
  workOrder,
  forms,
  onClose,
  onSaved,
}: {
  readonly workOrder: string;
  readonly forms: readonly [
    OrderForms["forms"][number],
    ...OrderForms["forms"][number][],
  ];
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call } = useService();
  const [chosen, setChosen] = useState(forms[0].template);
  const form = forms.find((each) => each.template === chosen) ?? forms[0];
  const [drafts, setDrafts] = useState<Readonly<Record<string, FormDraft>>>(
    () =>
      Object.fromEntries(forms.map((each) => [each.template, draftOf(each)]))
  );
  const { texts, checks, errors } = drafts[form.template] ?? draftOf(form);
  const change = (part: Partial<FormDraft>): void =>
    setDrafts((all) => ({
      ...all,
      [form.template]: {
        ...(all[form.template] ?? draftOf(form)),
        ...part,
      },
    }));
  const setTexts = (next: FormDraft["texts"]): void =>
    change({ texts: next, isTouched: true });
  const setChecks = (next: FormDraft["checks"]): void =>
    change({ checks: next, isTouched: true });
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const [isAnySaved, setAnySaved] = useState(false);
  const submit = async (): Promise<void> => {
    const values: Record<string, unknown> = {};
    const found: Record<string, string> = {};
    for (const field of form.fields) {
      const text = texts[field.code] ?? "";
      if (field.kind === "number" || field.kind === "measurement") {
        const value = qtyOf(text);
        if (Number.isNaN(value)) found[field.code] = "Sayı olarak yazın.";
        else if (value === null && field.required)
          found[field.code] = "Bu ölçümü yazın.";
        else values[field.code] = value;
      } else if (field.kind === "yes_no")
        values[field.code] = checks[field.code] === true;
      else if (field.kind === "choice") {
        if (text === "" && field.required) found[field.code] = "Birini seçin.";
        else values[field.code] = text === "" ? null : text;
      } else values[field.code] = text.trim() === "" ? null : text.trim();
    }
    change({ errors: found });
    if (Object.keys(found).length > 0) return;
    setSaving(true);
    try {
      const done = await call<{ outOfNormal: readonly string[] }>(
        "forms.measurement.save",
        { workOrder, template: form.template, values }
      );
      toast.success(
        done.outOfNormal.length === 0
          ? "Ölçüm kaydedildi."
          : `Ölçüm kaydedildi; sınır dışı: ${done.outOfNormal.join(", ")}.`
      );
      const waiting = forms.find(
        (each) =>
          each.template !== form.template &&
          drafts[each.template]?.isTouched === true
      );
      if (waiting === undefined) {
        onSaved();
        return;
      }
      // Something is typed in another form too: it opens, to be saved as well.
      change({ isTouched: false });
      setAnySaved(true);
      setError(null);
      setSaving(false);
      setChosen(waiting.template);
      toast.info(`${waiting.name} formunda yazdıklarınız henüz kaydedilmedi.`);
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  const previous = form.previous;
  return (
    <WriteFormDialog
      isOpen
      onClose={isAnySaved ? onSaved : onClose}
      title={forms.length === 1 ? form.name : "Ölçüm"}
      submitLabel="Ölçümü kaydet"
      onSubmit={submit}
      isSubmitting={isSaving}
      isDirty={Object.values(drafts).some((draft) => draft.isTouched)}
      error={error}
      testId="measurement-dialog"
    >
      <FormGrid>
        {forms.length === 1 ? null : (
          <FormGridItem span={12}>
            <Field label="Form" isRequired>
              {(props) => (
                <Select<string>
                  id={props.id}
                  label="Form"
                  options={forms.map((each) => ({
                    value: each.template,
                    label: each.name,
                  }))}
                  value={form.template}
                  onChange={(value) => {
                    setError(null);
                    setChosen(value);
                  }}
                />
              )}
            </Field>
          </FormGridItem>
        )}
        {form.fields.map((field) => {
          const hint = [
            field.kind === "measurement" && bandText(field) !== "–"
              ? `Normal: ${bandText(field)}`
              : null,
            previous === null ||
            previous.answers[field.code] === undefined ||
            field.kind === "text"
              ? null
              : `Önceki: ${answerText(field, previous.answers[field.code])}`,
          ]
            .filter(Boolean)
            .join(" · ");
          const fieldError = errors[field.code];
          const common = {
            label:
              field.unit === undefined || field.unit === ""
                ? field.label
                : `${field.label} (${field.unit})`,
            isRequired: field.required,
            ...(hint === "" ? {} : { hint }),
            ...(fieldError === undefined ? {} : { error: fieldError }),
          };
          if (field.kind === "yes_no")
            return (
              <FormGridItem key={field.code} span={6}>
                <Checkbox
                  label={field.label}
                  checked={checks[field.code] === true}
                  onChange={(event) =>
                    setChecks({ ...checks, [field.code]: event.target.checked })
                  }
                />
              </FormGridItem>
            );
          if (field.kind === "choice")
            return (
              <FormGridItem key={field.code} span={6}>
                <Field {...common}>
                  {(props) => (
                    <Select<string>
                      id={props.id}
                      label={field.label}
                      placeholder="Seçin"
                      options={(field.options ?? []).map((option) => ({
                        value: option.code,
                        label: option.label,
                      }))}
                      value={
                        texts[field.code] === ""
                          ? null
                          : (texts[field.code] ?? null)
                      }
                      onChange={(value) =>
                        setTexts({ ...texts, [field.code]: value ?? "" })
                      }
                    />
                  )}
                </Field>
              </FormGridItem>
            );
          if (field.kind === "text")
            return (
              <FormGridItem key={field.code} span={12}>
                <Field {...common}>
                  {(props) => (
                    <Textarea
                      {...props}
                      rows={2}
                      value={texts[field.code] ?? ""}
                      onChange={(event) =>
                        setTexts({ ...texts, [field.code]: event.target.value })
                      }
                    />
                  )}
                </Field>
              </FormGridItem>
            );
          return (
            <FormGridItem key={field.code} span={6}>
              <Field {...common}>
                {(props) => (
                  <Input
                    {...props}
                    inputMode="decimal"
                    value={texts[field.code] ?? ""}
                    onChange={(event) =>
                      setTexts({ ...texts, [field.code]: event.target.value })
                    }
                  />
                )}
              </Field>
            </FormGridItem>
          );
        })}
      </FormGrid>
    </WriteFormDialog>
  );
};

/**
 * An object's Ölçümler tab: every measurement form of its type, its values over the last visits
 * side by side (the latest first), a value outside its band marked (R39 on screen).
 */
const ObjectMeasurementsTab = ({
  object,
}: {
  readonly object: string;
}): ReactElement => {
  const { call } = useService();
  const load = useLoad(
    () => call<ObjectForms>("forms.measurement.ofObject", { object }),
    [object]
  );
  const forms = (load.data?.forms ?? []).filter(
    (form) => form.filled.length > 0
  );
  return (
    <>
      <Warnings warnings={load.data?.warnings ?? []} />
      {forms.length === 0 ? (
        <ContentCard>
          <EmptyState
            title="Henüz ölçüm yok."
            description="Ölçümler iş emrinin Ölçümler sekmesinden ya da saha dönüşünden girilir."
          />
        </ContentCard>
      ) : (
        forms.map((form) => {
          const recent = form.filled.slice(0, 4);
          return (
            <ContentCard key={form.template} title={form.name}>
              <DataTable<FormField>
                label={form.name}
                rows={form.fields.filter((field) => field.kind !== "text")}
                getRowKey={(row) => row.code}
                columns={[
                  {
                    key: "label",
                    label: "Ölçüm",
                    isAlwaysVisible: true,
                    render: (row) => row.label,
                  },
                  ...recent.map((filled) => ({
                    key: filled.id,
                    label: formatDate(filled.filledOn),
                    render: (row: FormField) =>
                      filled.outOfNormal.includes(row.code) ? (
                        <StatusBadge tone="danger">
                          {answerText(row, filled.answers[row.code])}
                        </StatusBadge>
                      ) : (
                        answerText(row, filled.answers[row.code])
                      ),
                  })),
                  {
                    key: "band",
                    label: "Normal aralık",
                    render: (row) => bandText(row),
                  },
                ]}
              />
            </ContentCard>
          );
        })
      )}
    </>
  );
};

/** A measurement form as Ölçüm formları edits its limits (`forms.measurement.templates`). */
type LimitsForm = {
  readonly id: string;
  readonly version: number;
  readonly code: string;
  readonly name: string;
  readonly objectType: string;
  readonly fields: readonly FormField[];
};

/**
 * İş emirleri › Ölçüm formları (the `measurements` module): each form's measurements with
 * their normal band, each limit typed in its cell; a change publishes a new revision of its form,
 * the forms already filled keep the band they were filled with.
 */
const MeasurementLimits = (): ReactElement => {
  const { call } = useService();
  const load = useLoad(
    () => call<readonly LimitsForm[]>("forms.measurement.templates", {}),
    []
  );
  // A form of texts and checks alone has no limit to set.
  const forms = (load.data ?? []).filter((form) =>
    form.fields.some((field) => field.kind === "measurement")
  );
  const save = (
    form: LimitsForm,
    field: FormField,
    change: Partial<Band>
  ): string | Promise<string | null> => {
    const band: Band = {
      lower: field.lower ?? null,
      upper: field.upper ?? null,
      ...change,
    };
    if (band.lower === null && band.upper === null)
      return "En az bir sınır yazın.";
    if (band.lower !== null && band.upper !== null && band.lower > band.upper)
      return "Alt sınır üst sınırdan büyük olamaz.";
    return saveCell(async () => {
      await call("forms.limits.save", {
        template: form.id,
        version: form.version,
        limits: { [field.code]: band },
      });
      load.reload();
    });
  };
  const limitColumn = (
    form: LimitsForm,
    side: keyof Band,
    label: string
  ): DataTableColumn<FormField> => ({
    key: side,
    label,
    isNumeric: true,
    render: (row) =>
      typeof row[side] === "number" ? numberText(row, row[side]) : "",
    edit: numberCell<FormField>({
      scaleDigits: 4,
      placeholder: "Sınır yok",
      value: (row) => row[side] ?? null,
      onSave: (row, value) => save(form, row, { [side]: value }),
    }),
  });
  return (
    <div className="hd-service-cards">
      {forms.length === 0 ? (
        <ContentCard>
          <EmptyState title="Ölçüm formu yok." />
        </ContentCard>
      ) : (
        forms.map((form) => (
          <ContentCard key={form.id} title={form.name}>
            <DataTable<FormField>
              label={form.name}
              rows={form.fields.filter((field) => field.kind === "measurement")}
              getRowKey={(row) => row.code}
              columns={[
                {
                  key: "label",
                  label: "Ölçüm",
                  isAlwaysVisible: true,
                  render: (row) => row.label,
                },
                limitColumn(form, "lower", "Alt sınır"),
                limitColumn(form, "upper", "Üst sınır"),
              ]}
            />
          </ContentCard>
        ))
      )}
    </div>
  );
};

/** A measurement's normal band (`Qty4`); null for an open end. */
type Band = { readonly lower: number | null; readonly upper: number | null };

/** How many measurement forms a work order's object has (its Ölçümler tab shows with one). */
const useMeasurementFormCount = (workOrder: string | null): number => {
  const { call } = useService();
  const load = useLoad(
    () =>
      workOrder === null
        ? Promise.resolve(null)
        : call<OrderForms>("forms.measurement.ofWorkOrder", { workOrder }),
    [workOrder]
  );
  return load.data?.forms.length ?? 0;
};

export {
  MeasurementDialog,
  MeasurementLimits,
  MeasurementsTab,
  ObjectMeasurementsTab,
  useMeasurementFormCount,
};
export type { FormField, OrderForms };
