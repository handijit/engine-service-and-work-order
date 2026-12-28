import { WholeNumberInput, WriteFormDialog } from "@handijitcom/app-kit/react";
import { objectIdentity } from "@handijitcom/engine-service-and-work-order";
import {
  Combobox,
  Field,
  FormGrid,
  FormGridItem,
  Input,
  Select,
  Textarea,
  toast,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useEffect, useState } from "react";

import { fieldError, sayError, useLoad, useService, wallText } from "../kit";
import type { Page } from "../kit";
import { useSearch } from "../use-search";

/** Whose an appointment is: a vehicle or device on record, a customer on record, or typed words. */
type Whose =
  | {
      readonly kind: "object";
      readonly id: string;
      readonly account: string | null;
      readonly label: string;
    }
  | { readonly kind: "customer"; readonly id: string; readonly label: string }
  | { readonly kind: "typed"; readonly label: string };

/** An appointment as the dialog starts with it. */
type AppointmentStart = {
  /** The one put right; a new one without it. */
  readonly id?: string;
  readonly version?: number;
  readonly startsAt?: string;
  readonly minutes?: number;
  readonly resource?: string | null;
  readonly whose?: Whose | null;
  readonly title?: string;
  readonly note?: string;
};

type ObjectRow = {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly owner: string;
  readonly ownerId: string | null;
};
type CustomerRow = {
  readonly id: string;
  readonly name: string;
  readonly phone: string | null;
};

/** Who is free and when (`planning.suggestResource`). */
type Free = {
  readonly technicians: readonly {
    readonly resource: { readonly id: string; readonly name: string };
    readonly freeAt: string;
  }[];
  readonly startsAt: string;
};

/** "Later": nobody is chosen yet. */
const NOBODY = "";
const TYPED = "typed";
const PLATE = /^\d{2}\s*\p{L}{1,3}\s*\d{2,5}$/u;

const valueOf = (whose: Whose): string =>
  whose.kind === "typed" ? TYPED : `${whose.kind}:${whose.id}`;

/** The vehicles and customers on record that fit the words typed, and the words themselves. */
const useWhose = () => {
  const { call } = useService();
  const { isLoading, run } =
    useSearch<readonly [Page<ObjectRow>, Page<CustomerRow>]>();
  const [found, setFound] = useState<readonly Whose[]>([]);
  const [details, setDetails] = useState<Readonly<Record<string, string>>>({});
  const search = (text: string): void => {
    const typed = text.trim();
    const asked = typed === "" ? {} : { search: typed };
    run(
      Promise.all([
        call<Page<ObjectRow>>("workorder.view.objects", {
          ...asked,
          limit: 20,
        }),
        call<Page<CustomerRow>>("party.account:list", { ...asked, limit: 20 }),
      ]),
      (answer) => {
        const [objects, customers] = answer ?? [{ rows: [] }, { rows: [] }];
        const rows: Whose[] = [
          ...objects.rows.map((row) => ({
            kind: "object" as const,
            id: row.id,
            account: row.ownerId,
            label: [row.code, row.name].filter(Boolean).join(" · "),
          })),
          ...customers.rows.map((row) => ({
            kind: "customer" as const,
            id: row.id,
            label: row.name,
          })),
          ...(typed === "" ? [] : [{ kind: "typed" as const, label: typed }]),
        ];
        setFound(rows);
        setDetails(
          Object.fromEntries([
            ...objects.rows.map((row) => [`object:${row.id}`, row.owner]),
            ...customers.rows.map((row) => [
              `customer:${row.id}`,
              row.phone ?? "",
            ]),
          ])
        );
      }
    );
  };
  useEffect(() => {
    search("");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the first list once
  }, []);
  return { found, details, search, isLoading };
};

/**
 * Yeni randevu / Randevuyu düzelt: one box for the plate or the customer (one not on record is
 * typed, with a phone), today and the first free hour already in, who does it chosen or left for
 * later.
 */
const AppointmentDialog = ({
  start = {},
  title,
  submitLabel = "Randevu ver",
  onClose,
  onSaved,
}: {
  readonly start?: AppointmentStart;
  readonly title: string;
  readonly submitLabel?: string;
  readonly onClose: () => void;
  readonly onSaved: (id: string) => void;
}): ReactElement => {
  const { ask, call, term, lower, profile } = useService();
  const identity = objectIdentity(profile);
  const isNew = start.id === undefined;
  const { found, details, search, isLoading } = useWhose();
  const [whose, setWhose] = useState<Whose | null>(start.whose ?? null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [typedStart, setTypedStart] = useState<string | null>(
    start.startsAt?.slice(0, 16) ?? null
  );
  const [minutes, setMinutes] = useState(String(start.minutes ?? 60));
  const [picked, setPicked] = useState<string | null>(
    start.resource === undefined
      ? isNew
        ? null
        : NOBODY
      : (start.resource ?? NOBODY)
  );
  const [subject, setSubject] = useState(start.title ?? "");
  const [note, setNote] = useState(start.note ?? "");
  const [error, setError] = useState<unknown>(null);
  /** What is still to be written, said at its own field. */
  const [missing, setMissing] = useState<{
    readonly whose?: string;
    readonly start?: string;
    readonly minutes?: string;
  }>({});
  const [isSaving, setSaving] = useState(false);
  const free = useLoad(
    () => call<Free>("planning.suggestResource", { durationMin: 60 }),
    []
  );
  const technicians = free.data?.technicians ?? [];
  const resource = picked ?? technicians[0]?.resource.id ?? NOBODY;
  const startsAt =
    typedStart ??
    (
      technicians.find((row) => row.resource.id === resource)?.freeAt ??
      free.data?.startsAt ??
      ""
    ).slice(0, 16);
  const options = [
    ...(whose === null || found.some((each) => valueOf(each) === valueOf(whose))
      ? []
      : [whose]),
    ...found,
  ];
  const isPlate =
    whose?.kind === "typed" && identity.isVehicle && PLATE.test(whose.label);
  const customer = ():
    | { readonly account: string }
    | { readonly name: string; readonly phone: string }
    | null => {
    if (whose?.kind === "customer") return { account: whose.id };
    if (whose?.kind === "object" && whose.account !== null)
      return { account: whose.account };
    if (whose?.kind === "typed" && (name.trim() !== "" || phone.trim() !== ""))
      return { name: name.trim(), phone: phone.trim() };
    return null;
  };
  const submit = async (): Promise<void> => {
    const length = Number(minutes);
    const problems = {
      ...(whose === null && subject.trim() === ""
        ? { whose: "Kimin geleceğini yazın." }
        : {}),
      ...(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(startsAt)
        ? {}
        : { start: "Günü ve saati yazın." }),
      ...(Number.isInteger(length) && length >= 5 && length <= 1440
        ? {}
        : { minutes: "En az 5, en çok 1.440 dakika yazın." }),
    };
    setMissing(problems);
    if (Object.keys(problems).length > 0) return;
    setSaving(true);
    setError(null);
    try {
      const saved = await ask<{ id: string }>("planning.appointment.write", {
        ...(start.id === undefined
          ? {}
          : { id: start.id, version: start.version }),
        startsAt,
        durationMin: length,
        resource: resource === NOBODY ? null : resource,
        customer: customer(),
        object: whose?.kind === "object" ? whose.id : null,
        // A plate not on record yet is kept in the appointment's own words.
        title: [isPlate ? whose.label.toLocaleUpperCase("tr-TR") : "", subject]
          .map((part) => part.trim())
          .filter((part) => part !== "")
          .join(" · "),
        note,
      });
      if (saved === undefined) {
        setSaving(false);
        return;
      }
      toast.success(
        isNew ? `Randevu verildi: ${wallText(startsAt)}.` : "Kaydedildi."
      );
      onSaved(saved.id);
    } catch (cause) {
      setError(cause);
      setSaving(false);
    }
  };
  const phoneProblem = fieldError(error, "phone");
  const label = `${identity.codeLabel} ya da ${lower("account")}`;
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={title}
      submitLabel={submitLabel}
      onSubmit={submit}
      isSubmitting={isSaving}
      error={
        error === null || phoneProblem !== undefined ? null : sayError(error)
      }
      reads={[free]}
      testId="appointment-dialog"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field label={label} error={missing.whose}>
            {(props) => (
              <Combobox<string>
                {...props}
                label={label}
                options={options.map((each) => ({
                  value: valueOf(each),
                  label:
                    each.kind === "typed" ? `Yeni: ${each.label}` : each.label,
                  description: details[valueOf(each)] ?? "",
                }))}
                value={whose === null ? null : valueOf(whose)}
                onChange={(value) => {
                  const chosen =
                    options.find((each) => valueOf(each) === value) ?? null;
                  setWhose(chosen);
                  if (chosen?.kind !== "typed") return;
                  const isPhone = /^[\d\s()+]{7,}$/.test(chosen.label);
                  setPhone(isPhone ? chosen.label : "");
                  setName(
                    isPhone || (identity.isVehicle && PLATE.test(chosen.label))
                      ? ""
                      : chosen.label
                  );
                }}
                onSearch={search}
                isLoading={isLoading}
                labels={{
                  placeholder: "Yazıp seçin",
                  searchPlaceholder: `${identity.codeLabel}, ad ya da telefon`,
                  emptyMessage: "Bulunamadı.",
                  clearLabel: "Seçimi kaldır",
                }}
              />
            )}
          </Field>
        </FormGridItem>
        {whose?.kind === "typed" ? (
          <>
            <FormGridItem span={6}>
              <Field label={`${term("account")} adı`}>
                {(props) => (
                  <Input
                    {...props}
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                  />
                )}
              </Field>
            </FormGridItem>
            <FormGridItem span={6}>
              <Field label="Telefon" error={phoneProblem}>
                {(props) => (
                  <Input
                    {...props}
                    type="tel"
                    placeholder="0532 123 45 67"
                    value={phone}
                    onChange={(event) => setPhone(event.target.value)}
                  />
                )}
              </Field>
            </FormGridItem>
          </>
        ) : null}
        <FormGridItem span={12}>
          <Field label="Ne için">
            {(props) => (
              <Input
                {...props}
                value={subject}
                onChange={(event) => setSubject(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={6}>
          <Field label="Gün ve saat" isRequired error={missing.start}>
            {(props) => (
              <Input
                {...props}
                type="datetime-local"
                value={startsAt}
                onChange={(event) =>
                  setTypedStart(event.target.value.slice(0, 16))
                }
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={6}>
          <Field label="Süre" error={missing.minutes}>
            {(props) => (
              <WholeNumberInput
                {...props}
                unit="dakika"
                value={minutes}
                onChange={setMinutes}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label={term("resource")}>
            {(props) => (
              <Select<string>
                id={props.id}
                label={term("resource")}
                options={[
                  ...technicians.map((row) => ({
                    value: row.resource.id,
                    label: row.resource.name,
                  })),
                  { value: NOBODY, label: "Sonra seçilecek" },
                ]}
                value={resource}
                onChange={(value) => setPicked(value ?? NOBODY)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label="Not">
            {(props) => (
              <Textarea
                {...props}
                rows={2}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

export type { AppointmentStart };
export { AppointmentDialog };
