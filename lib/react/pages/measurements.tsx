import { ContentCard, WriteFormDialog } from "@handijitcom/app-kit/react";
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
import type { ReactElement } from "react";
import { useState } from "react";

import { sayError, useLoad, useService } from "../kit";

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
  readonly filledAt: string;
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
  return field.unit === undefined || field.unit === ""
    ? text
    : `${text} ${field.unit}`;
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
 * A field's normal in words: a measurement's band ("8,5 – 10,5 %", "≤ 100 ppm"), a check's normal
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
  return `${numberText({ ...field, unit: "" }, lower)} – ${numberText(field, upper)}`;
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
                },
                {
                  key: "previous",
                  label:
                    form.previous === null
                      ? "Önceki"
                      : `Önceki (${formatDate(form.previous.filledAt.slice(0, 10))})`,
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
      {filling === null ? null : (
        <MeasurementDialog
          workOrder={workOrder}
          form={filling}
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

/**
 * Ölçüm gir (FormDialog by the form's field count): each field by its kind, a measurement with
 * its unit and its normal band under it, the object's previous value as its hint.
 */
const MeasurementDialog = ({
  workOrder,
  form,
  onClose,
  onSaved,
}: {
  readonly workOrder: string;
  readonly form: OrderForms["forms"][number];
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call } = useService();
  const initial = form.filled?.answers ?? {};
  const [texts, setTexts] = useState<Record<string, string>>(() =>
    Object.fromEntries(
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
    )
  );
  const [checks, setChecks] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(
      form.fields
        .filter((field) => field.kind === "yes_no")
        .map((field) => [
          field.code,
          typeof initial[field.code] === "boolean"
            ? (initial[field.code] as boolean)
            : field.normal === true,
        ])
    )
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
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
    setErrors(found);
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
      onSaved();
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  const previous = form.previous;
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={form.name}
      submitLabel="Ölçümü kaydet"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      testId="measurement-dialog"
    >
      <FormGrid>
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
                    label: formatDate(filled.filledAt.slice(0, 10)),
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

/** A band's two ends as typed: "8,5" and "10,5"; empty for an open end. */
type Band = { readonly lower: string; readonly upper: string };

const bandOf = (field: FormField): Band => ({
  lower:
    field.lower === null || field.lower === undefined
      ? ""
      : (field.lower / SCALE).toLocaleString("tr-TR", { useGrouping: false }),
  upper:
    field.upper === null || field.upper === undefined
      ? ""
      : (field.upper / SCALE).toLocaleString("tr-TR", { useGrouping: false }),
});

/**
 * İş emirleri › Ölçüm formları (the `measurements` module): each form's measurements with
 * their normal band, typed in place; Kaydet publishes a new revision of each form changed, the
 * forms already filled keep the band they were filled with.
 */
const useMeasurementLimits = (): {
  readonly content: ReactElement;
  readonly isDirty: boolean;
  readonly isSaving: boolean;
  readonly onSave: () => Promise<void>;
} => {
  const { call } = useService();
  const [round, setRound] = useState(0);
  const [edits, setEdits] = useState<Record<string, Record<string, Band>>>({});
  const [isSaving, setSaving] = useState(false);
  const load = useLoad(
    () => call<readonly LimitsForm[]>("forms.measurement.templates", {}),
    [round]
  );
  // A form of texts and checks alone has no limit to set.
  const forms = (load.data ?? []).filter((form) =>
    form.fields.some((field) => field.kind === "measurement")
  );
  const valueOf = (form: LimitsForm, field: FormField): Band =>
    edits[form.id]?.[field.code] ?? bandOf(field);
  const changed = forms.filter((form) =>
    form.fields.some((field) => {
      const edit = edits[form.id]?.[field.code];
      if (edit === undefined) return false;
      const stored = bandOf(field);
      return edit.lower !== stored.lower || edit.upper !== stored.upper;
    })
  );
  const set = (form: LimitsForm, field: FormField, band: Band): void =>
    setEdits({
      ...edits,
      [form.id]: { ...(edits[form.id] ?? {}), [field.code]: band },
    });
  const onSave = async (): Promise<void> => {
    const limitsOf = (form: LimitsForm) => {
      const limits: Record<
        string,
        { lower: number | null; upper: number | null }
      > = {};
      for (const field of form.fields.filter(
        (each) => each.kind === "measurement"
      )) {
        const band = valueOf(form, field);
        const lower = qtyOf(band.lower);
        const upper = qtyOf(band.upper);
        if (Number.isNaN(lower) || Number.isNaN(upper))
          throw new Error(
            `${form.name}: ${field.label} sınırını sayı olarak yazın.`
          );
        if (lower === null && upper === null)
          throw new Error(
            `${form.name}: ${field.label} için en az bir sınır yazın.`
          );
        if (lower !== null && upper !== null && lower > upper)
          throw new Error(
            `${form.name}: ${field.label} alt sınırı üst sınırdan büyük olamaz.`
          );
        limits[field.code] = { lower, upper };
      }
      return limits;
    };
    let limits: { form: LimitsForm; limits: ReturnType<typeof limitsOf> }[];
    try {
      limits = changed.map((form) => ({ form, limits: limitsOf(form) }));
    } catch (cause) {
      toast.error((cause as Error).message);
      return;
    }
    setSaving(true);
    try {
      for (const each of limits)
        await call("forms.limits.save", {
          template: each.form.id,
          version: each.form.version,
          limits: each.limits,
        });
      toast.success("Sınırlar kaydedildi.");
      setEdits({});
      setRound((value) => value + 1);
    } catch (cause) {
      toast.error(sayError(cause));
    }
    setSaving(false);
  };
  const content = (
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
                {
                  key: "unit",
                  label: "Birim",
                  render: (row) => row.unit || "–",
                },
                {
                  key: "lower",
                  label: "Alt sınır",
                  render: (row) => (
                    <Input
                      aria-label={`${row.label} alt sınır`}
                      inputMode="decimal"
                      value={valueOf(form, row).lower}
                      onChange={(event) =>
                        set(form, row, {
                          ...valueOf(form, row),
                          lower: event.target.value,
                        })
                      }
                    />
                  ),
                },
                {
                  key: "upper",
                  label: "Üst sınır",
                  render: (row) => (
                    <Input
                      aria-label={`${row.label} üst sınır`}
                      inputMode="decimal"
                      value={valueOf(form, row).upper}
                      onChange={(event) =>
                        set(form, row, {
                          ...valueOf(form, row),
                          upper: event.target.value,
                        })
                      }
                    />
                  ),
                },
              ]}
            />
          </ContentCard>
        ))
      )}
    </div>
  );
  return { content, isDirty: changed.length > 0, isSaving, onSave };
};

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
  MeasurementsTab,
  ObjectMeasurementsTab,
  useMeasurementFormCount,
  useMeasurementLimits,
};
export type { FormField, OrderForms };
