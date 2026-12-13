import { formatQuantity, parseQuantity } from "@handijitcom/app-kit";
import { FORM_KIND_OPTIONS } from "@handijitcom/engine-service-and-work-order";
import {
  Alert,
  Button,
  Checkbox,
  Input,
  SectionHeader,
  Select,
  Textarea,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";

import type { ServiceBridge } from "./bridge";
import { operationInvoke } from "./bridge";

/** domain-dynamic-form's field kinds, in the words the editor shows. */
const FIELD_KIND_OPTIONS = [
  { value: "yes_no", label: "Evet / hayır" },
  { value: "choice", label: "Seçim" },
  { value: "number", label: "Sayı" },
  { value: "measurement", label: "Ölçüm" },
  { value: "scale", label: "Ölçek" },
  { value: "text", label: "Metin" },
  { value: "photo", label: "Fotoğraf" },
  { value: "signature", label: "İmza" },
];

/** A yes or no question's normal answer (none: no answer needs attention). */
const NORMAL_OPTIONS = [
  { value: "none", label: "Yok" },
  { value: "yes", label: "Evet" },
  { value: "no", label: "Hayır" },
];

/** How a kind's own setting is written: a text, a whole number, a measure, a flag, a list. */
type ParamType = "text" | "integer" | "qty" | "flag" | "options" | "normal";
type Param = { readonly key: string; readonly label: string; type: ParamType };

/** Each kind's own settings the editor changes; the others it keeps as they were. */
const PARAMS: Readonly<Record<string, readonly Param[]>> = {
  yes_no: [{ key: "normal", label: "Normal yanıt", type: "normal" }],
  choice: [
    { key: "options", label: "Seçenekler", type: "options" },
    { key: "multiple", label: "Birden çok seçilebilir", type: "flag" },
  ],
  number: [
    { key: "unit", label: "Birim", type: "text" },
    { key: "decimals", label: "Ondalık hane", type: "integer" },
  ],
  measurement: [
    { key: "unit", label: "Birim", type: "text" },
    { key: "decimals", label: "Ondalık hane", type: "integer" },
    { key: "lower", label: "Alt normal sınır", type: "qty" },
    { key: "upper", label: "Üst normal sınır", type: "qty" },
  ],
  scale: [
    { key: "min", label: "En küçük", type: "integer" },
    { key: "max", label: "En büyük", type: "integer" },
    { key: "minLabel", label: "Küçük ucun adı", type: "text" },
    { key: "maxLabel", label: "Büyük ucun adı", type: "text" },
  ],
  text: [{ key: "multiline", label: "Çok satırlı", type: "flag" }],
  photo: [{ key: "maxCount", label: "En çok fotoğraf", type: "integer" }],
  signature: [],
};

type Stored = Readonly<Record<string, unknown>>;
type ChoiceOption = { code: string; label: string; normal?: boolean };

/** A field as the editor holds it: the common parts and its kind's settings as typed. */
type FieldDraft = {
  readonly key: number;
  readonly base: Stored;
  kind: string;
  code: string;
  label: string;
  section: string;
  required: boolean;
  values: Record<string, string | boolean>;
};

/** A stored setting as the editor shows it. */
const shown = (param: Param, field: Stored): string | boolean => {
  const value = field[param.key];
  switch (param.type) {
    case "flag":
      return value === true;
    case "normal":
      return value === true ? "yes" : value === false ? "no" : "none";
    case "options":
      return ((value ?? []) as ChoiceOption[])
        .map(
          (option) =>
            `${option.code} = ${option.label}${option.normal === true ? " *" : ""}`
        )
        .join("\n");
    case "qty":
      return value === null || value === undefined
        ? ""
        : formatQuantity(value as never, field.decimals as number);
    default:
      return value === undefined ? "" : String(value);
  }
};

let nextKey = 0;

const draftOf = (field: Stored): FieldDraft => {
  const kind = String(field.kind);
  return {
    key: (nextKey += 1),
    base: field,
    kind,
    code: String(field.code),
    label: String(field.label),
    section: String(field.section ?? ""),
    required: field.required === true,
    values: Object.fromEntries(
      (PARAMS[kind] as readonly Param[]).map((param) => [
        param.key,
        shown(param, field),
      ])
    ),
  };
};

/** A typed setting as the field takes it; undefined keeps the default, a sentence refuses it. */
const typed = (param: Param, given: string | boolean): unknown => {
  const text = String(given).trim();
  switch (param.type) {
    case "flag":
      return given === true;
    case "normal":
      return text === "none" ? null : text === "yes";
    case "options":
      return text
        .split("\n")
        .filter((row) => row.trim() !== "")
        .map((row) => {
          const [code, ...rest] = row.split("=");
          if (rest.length === 0)
            throw new Error(
              `${param.label}: her satır “kod = Etiket” biçiminde olmalı.`
            );
          const label = rest.join("=").trim();
          const normal = label.endsWith("*");
          return {
            code: (code as string).trim(),
            label: normal ? label.slice(0, -1).trim() : label,
            normal,
          };
        });
    case "qty": {
      if (text === "") return null;
      const value = parseQuantity(text);
      if (value === null) throw new Error(`${param.label}: sayı yazın.`);
      return value;
    }
    case "integer":
      if (text === "") return undefined;
      if (!/^\d+$/.test(text))
        throw new Error(`${param.label}: tam sayı yazın.`);
      return Number(text);
    default:
      return text;
  }
};

/** A field as domain-dynamic-form takes it; a kind kept keeps what the editor does not show. */
const fieldOf = (draft: FieldDraft): Stored => {
  const params = PARAMS[draft.kind] as readonly Param[];
  return {
    ...(draft.base.kind === draft.kind ? draft.base : {}),
    kind: draft.kind,
    code: draft.code.trim(),
    label: draft.label.trim(),
    section: draft.section.trim(),
    required: draft.required,
    ...Object.fromEntries(
      params
        .map((param) => [
          param.key,
          typed(param, draft.values[param.key] as string | boolean),
        ])
        .filter(([, value]) => value !== undefined)
    ),
  };
};

/** An operation's value, or its refusal's sentence with each field's thrown. */
const answerOf = async <T,>(answer: Promise<unknown>): Promise<T> => {
  const reply = (await answer) as {
    ok: boolean;
    value?: T;
    message?: string;
    fields?: { message: string }[];
  };
  if (!reply.ok)
    throw new Error(
      [
        reply.message,
        ...(reply.fields as { message: string }[]).map((item) => item.message),
      ]
        .filter((text, index, all) => all.indexOf(text) === index)
        .join(" ")
    );
  return reply.value as T;
};

type Saved = { id: string; version: number; fields?: Stored[] };

/**
 * The form template's field editor (section 6.1 `form-templates`, "alan düzenleyici"; section 4.2
 * Form şablonu): the draft's fields in order, each with its code, label, section, whether it is
 * required and its kind's own settings (the options of a choice, the unit and normal band of a
 * measurement, a scale's ends, a signature with none), added, moved up or down and removed; saved
 * as the draft (`forms.template.fields.save`, domain-dynamic-form checks each) and published as
 * a new revision from a day (`forms.template.publish`). Without an id it makes a new template
 * with its fields (the record alone cannot: a template has at least one field).
 */
const FormFieldEditor = ({
  bridge,
  id: givenId,
  onSaved,
}: {
  readonly bridge: ServiceBridge;
  /** The template; null for a new one. */
  readonly id: string | null;
  /** After a template is made or its fields are saved (the list reads it again). */
  readonly onSaved: () => void;
}): ReactElement => {
  const invoke = useMemo(() => operationInvoke(bridge), [bridge]);
  const [id, setId] = useState(givenId);
  const [version, setVersion] = useState(0);
  const [head, setHead] = useState({ code: "", name: "", kind: "intake" });
  const [fields, setFields] = useState<FieldDraft[] | null>(
    givenId === null ? [] : null
  );
  const [isDirty, setDirty] = useState(false);
  const [effectiveFrom, setEffectiveFrom] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const read = useCallback(
    (template: string): Promise<Saved> =>
      answerOf<Saved>(invoke("forms.template.fields.get", { id: template })),
    [invoke]
  );
  /** The draft as read: its version and its fields, nothing left unsaved. */
  const apply = (saved: Saved): void => {
    setVersion(saved.version);
    setFields((saved.fields as Stored[]).map(draftOf));
    setDirty(false);
  };
  const load = async (template: string): Promise<void> =>
    apply(await read(template));
  useEffect(() => {
    if (givenId !== null)
      void read(givenId).then(apply, (cause: Error) =>
        setProblem(cause.message)
      );
  }, [givenId, read]);

  if (fields === null)
    return problem === null ? (
      <p>Alanlar okunuyor…</p>
    ) : (
      <Alert>{problem}</Alert>
    );

  const change = (index: number, patch: Partial<FieldDraft>): void => {
    setFields(
      fields.map((field, at) => (at === index ? { ...field, ...patch } : field))
    );
    setDirty(true);
  };
  const move = (index: number, by: number): void => {
    const next = [...fields];
    [next[index], next[index + by]] = [
      next[index + by] as FieldDraft,
      next[index] as FieldDraft,
    ];
    setFields(next);
    setDirty(true);
  };
  const act = async (work: () => Promise<string>): Promise<void> => {
    try {
      setNotice(await work());
      setProblem(null);
    } catch (cause) {
      setProblem((cause as Error).message);
    }
  };
  const save = (): Promise<void> =>
    act(async () => {
      const given = fields.map(fieldOf);
      const saved = await answerOf<Saved>(
        invoke(
          "forms.template.fields.save",
          id === null
            ? { ...head, fields: given }
            : { id, version, fields: given }
        )
      );
      setId(saved.id);
      await load(saved.id);
      onSaved();
      return "Alanlar kaydedildi. Yeni sürüm için yayımlayın.";
    });
  const publish = (): Promise<void> =>
    act(async () => {
      const revision = await answerOf<number>(
        invoke("forms.template.publish", {
          id,
          version,
          ...(effectiveFrom === "" ? {} : { effectiveFrom }),
        })
      );
      await load(id as string);
      return `Sürüm ${String(revision)} yayımlandı.`;
    });

  return (
    <section aria-label="Form alanları" data-testid="form-field-editor">
      <SectionHeader title="Form alanları" />
      {id === null ? (
        <div>
          <Input
            aria-label="Şablon kodu"
            value={head.code}
            onChange={(event) => setHead({ ...head, code: event.target.value })}
          />
          <Input
            aria-label="Şablon adı"
            value={head.name}
            onChange={(event) => setHead({ ...head, name: event.target.value })}
          />
          <Select
            label="Şablon türü"
            options={[...FORM_KIND_OPTIONS]}
            value={head.kind}
            onChange={(kind) => setHead({ ...head, kind })}
          />
        </div>
      ) : null}
      <ol>
        {fields.map((field, index) => {
          const name = `Alan ${String(index + 1)}`;
          return (
            <li key={field.key}>
              <fieldset aria-label={name}>
                <Input
                  aria-label={`${name} kodu`}
                  value={field.code}
                  onChange={(event) =>
                    change(index, { code: event.target.value })
                  }
                />
                <Input
                  aria-label={`${name} etiketi`}
                  value={field.label}
                  onChange={(event) =>
                    change(index, { label: event.target.value })
                  }
                />
                <Input
                  aria-label={`${name} bölümü`}
                  value={field.section}
                  onChange={(event) =>
                    change(index, { section: event.target.value })
                  }
                />
                <Select
                  label={`${name} türü`}
                  options={FIELD_KIND_OPTIONS}
                  value={field.kind}
                  onChange={(kind) =>
                    change(index, {
                      kind,
                      values: draftOf({ ...field.base, kind }).values,
                    })
                  }
                />
                <Checkbox
                  label="Zorunlu"
                  aria-label={`${name} zorunlu`}
                  checked={field.required}
                  onChange={(event) =>
                    change(index, { required: event.target.checked })
                  }
                />
                {(PARAMS[field.kind] as readonly Param[]).map((param) => {
                  const label = `${name} ${param.label.toLocaleLowerCase("tr")}`;
                  const value = field.values[param.key];
                  const set = (next: string | boolean): void =>
                    change(index, {
                      values: { ...field.values, [param.key]: next },
                    });
                  if (param.type === "flag")
                    return (
                      <Checkbox
                        key={param.key}
                        label={param.label}
                        aria-label={label}
                        checked={value === true}
                        onChange={(event) => set(event.target.checked)}
                      />
                    );
                  if (param.type === "normal")
                    return (
                      <Select
                        key={param.key}
                        label={label}
                        options={NORMAL_OPTIONS}
                        value={String(value)}
                        onChange={set}
                      />
                    );
                  if (param.type === "options")
                    return (
                      <Textarea
                        key={param.key}
                        aria-label={label}
                        placeholder="Her satıra bir seçenek: kod = Etiket (normal olanın sonuna *)"
                        value={String(value)}
                        onChange={(event) => set(event.target.value)}
                      />
                    );
                  return (
                    <Input
                      key={param.key}
                      aria-label={label}
                      value={String(value)}
                      onChange={(event) => set(event.target.value)}
                    />
                  );
                })}
                <Button
                  variant={UIVariant.SECONDARY}
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                >
                  {`${name} yukarı`}
                </Button>
                <Button
                  variant={UIVariant.SECONDARY}
                  disabled={index === fields.length - 1}
                  onClick={() => move(index, 1)}
                >
                  {`${name} aşağı`}
                </Button>
                <Button
                  variant={UIVariant.SECONDARY}
                  onClick={() => {
                    setFields(fields.filter((_, at) => at !== index));
                    setDirty(true);
                  }}
                >
                  {`${name} kaldır`}
                </Button>
              </fieldset>
            </li>
          );
        })}
      </ol>
      <Button
        variant={UIVariant.SECONDARY}
        onClick={() => {
          setFields([
            ...fields,
            draftOf({ kind: "yes_no", code: "", label: "", normal: null }),
          ]);
          setDirty(true);
        }}
      >
        Alan ekle
      </Button>
      <Button onClick={() => void save()}>Alanları kaydet</Button>
      {id === null ? null : (
        <>
          <Input
            aria-label="Yürürlük günü"
            type="date"
            value={effectiveFrom}
            onChange={(event) => setEffectiveFrom(event.target.value)}
          />
          <Button disabled={isDirty} onClick={() => void publish()}>
            Yeni sürüm yayımla
          </Button>
        </>
      )}
      {isDirty ? <p>Kaydedilmemiş değişiklik var.</p> : null}
      {notice === null ? null : <p role="status">{notice}</p>}
      {problem === null ? null : <Alert>{problem}</Alert>}
    </section>
  );
};

export { FormFieldEditor };
