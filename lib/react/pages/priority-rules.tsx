import { TableCard, WriteFormDialog } from "@handijitcom/app-kit/react";
import {
  Checkbox,
  DataTable,
  Field,
  FormGrid,
  FormGridItem,
  Input,
  ReadOnlyValue,
  Select,
  toast,
} from "@handijitcom/ui";
import { checkCell, numberCell, textCell } from "@handijitcom/ui/table-cells";
import type { ReactElement } from "react";
import { useState } from "react";

import { saveCell, sayError, useLoad, useService } from "../kit";
import { PanelAdd } from "../panels";

/** A rule as `request.rule.list` answers it. */
type Rule = {
  readonly id: string;
  readonly version: number;
  readonly field: string;
  readonly value: string;
  readonly condition: string;
  readonly points: number;
  readonly description: string;
  readonly active: boolean;
};

type Question = {
  readonly field: string;
  readonly label: string;
  readonly answers: readonly {
    readonly value: string;
    readonly label: string;
  }[];
};

type Rules = {
  readonly rows: readonly Rule[];
  readonly questions: readonly Question[];
  readonly thresholds: {
    readonly urgent: number;
    readonly high: number;
    readonly normal: number;
  };
  readonly waiting: {
    readonly pointsPerHour: number;
    readonly maxPoints: number;
  };
};

/**
 * Çağrılar › Kurallar (the request module, kombi servis ux section 1.4): the points each
 * answer of the call form gives, each rule on or off, a new one for a question's answer; how the
 * points make a call's grade is said above the table.
 */
const PriorityRulesSection = (): ReactElement => {
  const { call } = useService();
  const [round, setRound] = useState(0);
  const [dialog, setDialog] = useState<{ rule?: Rule } | null>(null);
  const load = useLoad(() => call<Rules>("request.rule.list", {}), [round]);
  const rules = load.data;
  const save = (row: Rule, fields: Partial<Rule>): Promise<string | null> =>
    saveCell(async () => {
      const { id, version, field, value, points, description, active } = row;
      await call("request.rule.save", {
        ...{ id, version, field, value, points, description, active },
        ...fields,
      });
      load.reload();
    });
  return (
    <>
      <PanelAdd label="Yeni kural" onAdd={() => setDialog({})} />
      <TableCard
        {...(rules === null
          ? {}
          : {
              footer: `Çağrının puanı kurallardan ve bekleyişten (saatte ${String(rules.waiting.pointsPerHour)}, en çok ${String(rules.waiting.maxPoints)} puan) gelir: ${String(rules.thresholds.urgent)} ve üstü Acil, ${String(rules.thresholds.high)}–${String(rules.thresholds.urgent - 1)} Yüksek, ${String(rules.thresholds.normal)}–${String(rules.thresholds.high - 1)} Normal, altı Düşük.`,
            })}
      >
        <DataTable<Rule>
          label="Öncelik kuralları"
          rows={[...(rules?.rows ?? [])]}
          getRowKey={(row) => row.id}
          onRowActivate={(row) => setDialog({ rule: row })}
          emptyMessage="Henüz kural yok."
          columns={[
            {
              key: "condition",
              label: "Koşul",
              isAlwaysVisible: true,
              render: (row) => row.condition,
            },
            {
              key: "description",
              isWrapped: true,
              className: "hd-service-words",
              label: "Açıklama",
              render: (row) => row.description,
              edit: textCell({
                value: (row) => row.description,
                onSave: (row, description) => save(row, { description }),
              }),
            },
            {
              key: "points",
              label: "Puan",
              isNumeric: true,
              render: (row) => String(row.points),
              edit: numberCell({
                min: -100,
                max: 100,
                value: (row) => row.points,
                onSave: (row, points) =>
                  points === null ? "Puanı yazın." : save(row, { points }),
              }),
            },
            {
              key: "active",
              label: "Açık",
              render: (row) => (row.active ? "Evet" : "Hayır"),
              edit: checkCell({
                value: (row) => row.active,
                onSave: (row, active) => save(row, { active }),
              }),
            },
          ]}
        />
      </TableCard>
      {dialog === null || rules === null ? null : (
        <RuleDialog
          questions={rules.questions}
          {...(dialog.rule === undefined ? {} : { rule: dialog.rule })}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            setRound((value) => value + 1);
          }}
        />
      )}
    </>
  );
};

/**
 * Yeni kural / a rule's dialog (FormDialog 480): a new rule's question and answer, the points
 * (negative lowers a call), what it is for, and whether it counts.
 */
const RuleDialog = ({
  rule,
  questions,
  onClose,
  onSaved,
}: {
  readonly rule?: Rule;
  readonly questions: readonly Question[];
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call } = useService();
  const [field, setField] = useState<string | null>(rule?.field ?? null);
  const [value, setValue] = useState<string | null>(rule?.value ?? null);
  const [points, setPoints] = useState(
    rule === undefined ? "" : String(rule.points)
  );
  const [description, setDescription] = useState(rule?.description ?? "");
  const [active, setActive] = useState(rule?.active ?? true);
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const question = questions.find((each) => each.field === field);
  const submit = async (): Promise<void> => {
    const count = Number(points.trim());
    const found = {
      ...(field === null ? { field: "Soruyu seçin." } : {}),
      ...(value === null ? { value: "Cevabı seçin." } : {}),
      ...(points.trim() !== "" &&
      Number.isInteger(count) &&
      count >= -100 &&
      count <= 100
        ? {}
        : { points: "Puanı -100 ile 100 arasında tam sayı yazın." }),
      ...(description.trim() === ""
        ? { description: "Kuralın açıklamasını yazın." }
        : {}),
    };
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setSaving(true);
    try {
      await call("request.rule.save", {
        ...(rule === undefined ? {} : { id: rule.id, version: rule.version }),
        field,
        value,
        points: count,
        description: description.trim(),
        active,
      });
      toast.success("Kural kaydedildi; açık çağrıların önceliği yenilendi.");
      onSaved();
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={rule === undefined ? "Yeni kural" : rule.condition}
      submitLabel="Kaydet"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      size="compact"
      testId="priority-rule-dialog"
    >
      <FormGrid>
        {rule === undefined ? (
          <>
            <FormGridItem span={6}>
              <Field label="Soru" error={errors.field} isRequired>
                {(props) => (
                  <Select<string>
                    {...props}
                    label="Soru"
                    placeholder="Seçin"
                    options={questions.map((each) => ({
                      value: each.field,
                      label: each.label,
                    }))}
                    value={field}
                    onChange={(chosen) => {
                      setField(chosen);
                      const answers =
                        questions.find((each) => each.field === chosen)
                          ?.answers ?? [];
                      setValue(
                        answers.length === 1
                          ? (answers[0]?.value ?? null)
                          : null
                      );
                      if (description.trim() === "" && answers.length === 1)
                        setDescription(
                          questions.find((each) => each.field === chosen)
                            ?.label ?? ""
                        );
                    }}
                  />
                )}
              </Field>
            </FormGridItem>
            <FormGridItem span={6}>
              <Field label="Cevap" error={errors.value} isRequired>
                {(props) => (
                  <Select<string>
                    {...props}
                    label="Cevap"
                    placeholder={field === null ? "Önce soruyu seçin" : "Seçin"}
                    // Its answers are the question's: none to pick before it.
                    isDisabled={field === null}
                    options={(question?.answers ?? []).map((answer) => ({
                      value: answer.value,
                      label: answer.label,
                    }))}
                    value={value}
                    onChange={setValue}
                  />
                )}
              </Field>
            </FormGridItem>
          </>
        ) : (
          <FormGridItem span={12}>
            <ReadOnlyValue label="Koşul" value={rule.condition} />
          </FormGridItem>
        )}
        <FormGridItem span={4}>
          <Field
            label="Puan"
            error={errors.points}
            hint="Eksi puan önceliği düşürür."
            isRequired
          >
            {(props) => (
              <Input
                {...props}
                inputMode="numeric"
                value={points}
                onChange={(event) => setPoints(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label="Açıklama" error={errors.description} isRequired>
            {(props) => (
              <Input
                {...props}
                value={description}
                placeholder="Gaz kokusu"
                onChange={(event) => setDescription(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Checkbox
            label="Kural açık (puanı çağrılara eklenir)"
            checked={active}
            onChange={(event) => setActive(event.target.checked)}
          />
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

export { PriorityRulesSection };
