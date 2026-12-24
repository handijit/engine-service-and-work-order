import { WriteFormDialog } from "@handijitcom/app-kit/react";
import {
  Alert,
  Checkbox,
  DateField,
  Field,
  FormGrid,
  FormGridItem,
  formatMoney,
  Input,
  MoneyInput,
  SegmentedControl,
  Select,
  Textarea,
  toast,
  TotalsList,
} from "@handijitcom/ui";
import type { IntakeField } from "@handijitcom/engine-service-and-work-order";
import type { ReactElement } from "react";
import { useEffect, useState } from "react";

import { sayError, todayIso, useService, WholeNumberInput } from "../kit";
import { useInvoiceRecipients } from "./invoice-recipients";

/** What a job comes to in one of its two ways (`workorder.delivery`), in kuruş. */
type JobAmount = {
  readonly net: number;
  readonly vat: number;
  readonly gross: number;
  /** What the customer still owes of it. */
  readonly due: number;
};

/** What Teslim et asks and shows (`workorder.delivery`). */
type Delivery = {
  readonly version: number;
  readonly isVatIncluded: boolean;
  readonly vatIncluded: JobAmount;
  readonly vatOnTop: JobAmount;
  readonly dueOn: string | null;
  readonly isWaitingForParts: boolean;
  /** The labels of the goods kept for the job (a tyre set). */
  readonly kept: readonly string[];
};

const METHODS = [
  { value: "cash", label: "Nakit" },
  { value: "card", label: "Kart" },
  { value: "wire_transfer", label: "Havale" },
];

/**
 * Teslim et (ux/oto-servis.md 1.6), "İşi bitir" at the customer's: the one step that ends a job.
 * "KDV dahil" says whether the VAT is in the job's prices or comes on top, for what is paid and for
 * the invoice alike. What is unpaid is collected now or left on credit with its payment day; the
 * invoice is issued when asked.
 */
const DeliveryDialog = ({
  workOrder,
  delivery,
  isField,
  free,
  isInvoiced,
  onClose,
  onDelivered,
}: {
  readonly workOrder: string;
  readonly delivery: Delivery;
  /** Done at the customer's: nothing is handed over. */
  readonly isField: boolean;
  /** The coverage the customer pays nothing under ("Garantili"); null for a paid job. */
  readonly free: string | null;
  /** Its invoice is already issued (a job that was opened again). */
  readonly isInvoiced: boolean;
  readonly onClose: () => void;
  readonly onDelivered: () => void;
}): ReactElement => {
  const { call, printAll } = useService();
  const [isVatIncluded, setVatIncluded] = useState(delivery.isVatIncluded);
  const amount = isVatIncluded ? delivery.vatIncluded : delivery.vatOnTop;
  const { due } = amount;
  const [choice, setChoice] = useState<"collect" | "credit">("collect");
  // The whole of what is owed, until another amount is typed.
  const [typed, setTyped] = useState<{ readonly value: number | null } | null>(
    null
  );
  const paid = typed === null ? due : typed.value;
  const [method, setMethod] = useState("cash");
  const [dueOn, setDueOn] = useState(delivery.dueOn ?? "");
  const [isInvoice, setInvoice] = useState(false);
  const invoiced = useInvoiceRecipients(workOrder, isInvoice);
  const [handedTo, setHandedTo] = useState("");
  const [label, setLabel] = useState("");
  const [missing, setMissing] = useState<{
    readonly paid?: string;
    readonly dueOn?: string;
  }>({});
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const isCollecting = due > 0 && choice === "collect";
  const rest = isCollecting ? Math.max(0, due - (paid ?? 0)) : due;
  const isOnCredit = rest > 0 && (!isCollecting || (paid ?? 0) > 0);
  const submit = async (): Promise<void> => {
    const problems = {
      ...(isCollecting && (paid === null || paid <= 0)
        ? { paid: "Tahsil edilen tutarı yazın." }
        : isCollecting && (paid as number) > due
          ? { paid: `En çok ${formatMoney(due)} tahsil edilir.` }
          : {}),
      ...(isOnCredit && dueOn === ""
        ? { dueOn: "Veresiye bırakmak için ödeme tarihini seçin." }
        : {}),
    };
    setMissing(problems);
    if (Object.keys(problems).length > 0) return;
    setSaving(true);
    try {
      const done = await call<{
        kept: readonly string[];
        warnings: readonly string[];
        prints: { output: string; record: string }[];
      }>("workorder.deliver", {
        workOrder,
        version: delivery.version,
        vatIncluded: isVatIncluded,
        invoice: isInvoice,
        ...(isInvoice ? { recipients: invoiced.recipients } : {}),
        ...(isCollecting ? { payment: { amount: paid, method } } : {}),
        ...(isOnCredit ? { dueOn } : {}),
        ...(handedTo.trim() === "" ? {} : { handedTo: handedTo.trim() }),
        ...(label.trim() === "" ? {} : { labels: [label.trim()] }),
      });
      for (const warning of done.warnings) toast.warning(warning);
      toast.success(
        isField
          ? "İş bitirildi."
          : done.kept.length === 0
            ? "Teslim edildi."
            : `Teslim edildi; emanette kalan: ${done.kept.join(", ")}.`
      );
      onDelivered();
      await printAll(done.prints);
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  const title = isField ? "İşi bitir" : "Teslim et";
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={title}
      submitLabel={title}
      onSubmit={submit}
      isSubmitting={isSaving}
      isDirty={typed !== null || handedTo !== "" || label !== ""}
      error={error}
      size="compact"
      testId="delivery-dialog"
    >
      <FormGrid>
        {free !== null ? (
          <FormGridItem span={12}>
            <Alert tone="info">{`${free} iş: müşteriden ücret alınmaz.`}</Alert>
          </FormGridItem>
        ) : (
          <>
            {isInvoiced ? null : (
              <FormGridItem span={12}>
                <Checkbox
                  label="KDV dahil"
                  checked={isVatIncluded}
                  onChange={(event) => setVatIncluded(event.target.checked)}
                  testId="delivery-vat-included"
                />
              </FormGridItem>
            )}
            <FormGridItem span={12}>
              <TotalsList
                items={[
                  {
                    term: "KDV hariç tutar",
                    description: formatMoney(amount.net),
                  },
                  { term: "KDV", description: formatMoney(amount.vat) },
                  ...(due === amount.gross
                    ? []
                    : [
                        {
                          term: "Toplam",
                          description: formatMoney(amount.gross),
                        },
                        {
                          term: "Önceden ödenen",
                          description: formatMoney(amount.gross - due),
                        },
                      ]),
                  {
                    term: "Ödenecek",
                    description: formatMoney(due),
                    isTotal: true,
                  },
                ]}
              />
            </FormGridItem>
          </>
        )}
        {due > 0 ? (
          <FormGridItem span={12}>
            <SegmentedControl<"collect" | "credit">
              label="Ödeme"
              value={choice}
              onChange={setChoice}
              options={[
                { value: "collect", label: "Şimdi tahsil et" },
                { value: "credit", label: "Veresiye bırak" },
              ]}
            />
          </FormGridItem>
        ) : null}
        {isCollecting ? (
          <>
            <FormGridItem span={6}>
              <Field
                label="Tahsil edilen"
                isRequired
                {...(missing.paid === undefined ? {} : { error: missing.paid })}
              >
                {(props) => (
                  <MoneyInput
                    {...props}
                    minorDigits={2}
                    currency="TL"
                    value={paid}
                    onChange={(value) => setTyped({ value })}
                  />
                )}
              </Field>
            </FormGridItem>
            <FormGridItem span={6}>
              <Field label="Ödeme şekli">
                {(props) => (
                  <Select<string>
                    id={props.id}
                    label="Ödeme şekli"
                    options={METHODS}
                    value={method}
                    onChange={(value) => setMethod(value ?? "cash")}
                  />
                )}
              </Field>
            </FormGridItem>
          </>
        ) : null}
        {isOnCredit ? (
          <FormGridItem span={12}>
            <Field
              label={
                isCollecting
                  ? `Kalan ${formatMoney(rest)} için ödeme tarihi`
                  : "Ödeme tarihi"
              }
              isRequired
              {...(missing.dueOn === undefined ? {} : { error: missing.dueOn })}
            >
              {(props) => (
                <DateField
                  {...props}
                  min={todayIso()}
                  value={dueOn}
                  onChange={(event) => setDueOn(event.target.value)}
                />
              )}
            </Field>
          </FormGridItem>
        ) : null}
        {delivery.kept.length === 0 ? null : (
          <FormGridItem span={12}>
            <Field
              label="Geri verilen takımın etiketi"
              hint={`Emanette: ${delivery.kept.join(", ")}. Serviste kalıyorsa boş bırakın.`}
            >
              {(props) => (
                <Input
                  {...props}
                  autoComplete="off"
                  value={label}
                  onChange={(event) => setLabel(event.target.value)}
                />
              )}
            </Field>
          </FormGridItem>
        )}
        {isField ? null : (
          <FormGridItem span={12}>
            <Field label="Teslim alan">
              {(props) => (
                <Input
                  {...props}
                  value={handedTo}
                  onChange={(event) => setHandedTo(event.target.value)}
                />
              )}
            </Field>
          </FormGridItem>
        )}
        {free !== null || isInvoiced ? null : (
          <FormGridItem span={12}>
            <Checkbox
              label="Fatura kes"
              checked={isInvoice}
              onChange={(event) => setInvoice(event.target.checked)}
              testId="delivery-invoice"
            />
          </FormGridItem>
        )}
        {invoiced.fields}
      </FormGrid>
    </WriteFormDialog>
  );
};

type Free = {
  readonly resource: { readonly id: string; readonly name: string };
  readonly freeAt: string;
};

/** "2026-12-14T14:30" as "14.12.2026 14:30". */
const wallText = (wall: string): string => {
  const [day = "", time = ""] = wall.split("T");
  return `${day.split("-").reverse().join(".")} ${time}`;
};

/**
 * A wall time on its hour ("2026-12-18T09:40" → "2026-12-18T10:00"): İş planla works in whole
 * hours on hour slots (ux/oto-servis.md 1.6); a time past the hour moves to the next one.
 */
const onTheHour = (wall: string): string => {
  const found = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(wall);
  if (found === null) return wall;
  const [, day, hour, minute] = found as unknown as [
    string,
    string,
    string,
    string,
  ];
  if (minute === "00") return `${day}T${hour}:00`;
  const next = new Date(`${day}T${hour}:00:00Z`);
  next.setUTCHours(next.getUTCHours() + 1);
  return `${next.toISOString().slice(0, 13)}:00`;
};

/**
 * Planla (FormDialog 640): the usta the job goes to and when (the plan books staff only); the usta
 * with the fewest open jobs is offered, from the time they come free.
 */
const PlanDialog = ({
  workOrder,
  onClose,
  onPlanned,
}: {
  readonly workOrder: string;
  readonly onClose: () => void;
  readonly onPlanned: () => void;
}): ReactElement => {
  const { call, term } = useService();
  const [technicians, setTechnicians] = useState<readonly Free[] | null>(null);
  const [technician, setTechnician] = useState<string | null>(null);
  const [startsAt, setStartsAt] = useState("");
  const [hours, setHours] = useState("1");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const usta = term("resource");
  // ux/oto-servis.md 1.11: the hours of the services its labour lines came from, offered.
  useEffect(() => {
    void call<number | null>("workorder.serviceHours", { workOrder }).then(
      (found) => {
        if (found !== null && found > 0) setHours(String(found));
      },
      () => undefined
    );
  }, [call, workOrder]);
  useEffect(() => {
    void call<{ technicians: Free[] }>("planning.suggestResource", {
      workOrder,
    }).then(
      (found) => {
        setTechnicians(found.technicians);
        setTechnician(found.technicians[0]?.resource.id ?? null);
        setStartsAt(onTheHour(found.technicians[0]?.freeAt ?? ""));
      },
      (cause: unknown) => {
        setTechnicians([]);
        setError(sayError(cause));
      }
    );
  }, [call, workOrder]);
  const submit = async (): Promise<void> => {
    const wholeHours = Number(hours.trim());
    if (technician === null) {
      setError(`Bir ${usta.toLocaleLowerCase("tr-TR")} seçin.`);
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(startsAt)) {
      setError("Başlangıç gününü ve saatini seçin.");
      return;
    }
    if (!Number.isInteger(wholeHours) || wholeHours < 1 || wholeHours > 24) {
      setError("Süreyi tam saat yazın; en çok 24 saat.");
      return;
    }
    setSaving(true);
    try {
      await call("planning.assign", {
        workOrder,
        resources: [technician],
        startsAt,
        durationMin: wholeHours * 60,
      });
      toast.success(`İş planlandı: ${wallText(startsAt)}.`);
      onPlanned();
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="İşi planla"
      submitLabel="Planla"
      onSubmit={submit}
      isSubmitting={isSaving}
      isSubmitDisabled={technicians === null || technicians.length === 0}
      submitDisabledReason={
        technicians === null
          ? "Boş zamanlar okunuyor."
          : `Planlanacak ${usta.toLocaleLowerCase("tr-TR")} yok; Personel sayfasından ekleyin.`
      }
      error={error}
      size="standard"
      testId="plan-dialog"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field label={usta}>
            {(props) => (
              <Select<string>
                id={props.id}
                label={usta}
                placeholder="Seçilmedi"
                options={(technicians ?? []).map((row) => ({
                  value: row.resource.id,
                  label: `${row.resource.name} · ${wallText(row.freeAt)} boş`,
                }))}
                value={technician}
                onChange={(value) => {
                  setTechnician(value);
                  const free = technicians?.find(
                    (row) => row.resource.id === value
                  );
                  if (free !== undefined) setStartsAt(onTheHour(free.freeAt));
                }}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={6}>
          <Field label="Başlangıç">
            {(props) => (
              <Input
                {...props}
                type="datetime-local"
                step={3600}
                value={startsAt}
                onChange={(event) => setStartsAt(onTheHour(event.target.value))}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={6}>
          <Field label="Süre (saat)" hint="Tam saat: 1, 2, 3…">
            {(props) => (
              <WholeNumberInput {...props} value={hours} onChange={setHours} />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

/**
 * Özeti düzenle (FormDialog 640): what the customer said and what was found.
 */
const SummaryDialog = ({
  order,
  fields = [],
  values = {},
  onClose,
  onSaved,
}: {
  readonly order: {
    readonly id: string;
    readonly version: number;
    readonly complaint: string | null;
    readonly finding: string | null;
  };
  /** The program's own intake fields (a phone's screen lock) and their values. */
  readonly fields?: readonly IntakeField[];
  readonly values?: Readonly<Record<string, string>>;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call } = useService();
  const [complaint, setComplaint] = useState(order.complaint ?? "");
  const [finding, setFinding] = useState(order.finding ?? "");
  const [extra, setExtra] = useState<Readonly<Record<string, string>>>(values);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const isExtraDirty = fields.some(
    (each) => (extra[each.key] ?? "") !== (values[each.key] ?? "")
  );
  const submit = async (): Promise<void> => {
    setSaving(true);
    try {
      await call("workorder.work-order:save", {
        id: order.id,
        version: order.version,
        complaint: complaint.trim() === "" ? null : complaint.trim(),
        finding: finding.trim() === "" ? null : finding.trim(),
      });
      if (isExtraDirty)
        await call("workorder.fields.save", {
          workOrder: order.id,
          fields: Object.fromEntries(
            fields.map((each) => [each.key, extra[each.key] ?? ""])
          ),
        });
      toast.success("Kaydedildi.");
      onSaved();
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  const area = (label: string, value: string, set: (value: string) => void) => (
    <FormGridItem span={12}>
      <Field label={label}>
        {(props) => (
          <Textarea
            {...props}
            rows={3}
            value={value}
            onChange={(event) => set(event.target.value)}
          />
        )}
      </Field>
    </FormGridItem>
  );
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="Şikâyet ve tespit"
      submitLabel="Kaydet"
      onSubmit={submit}
      isSubmitting={isSaving}
      isDirty={
        complaint !== (order.complaint ?? "") ||
        finding !== (order.finding ?? "") ||
        isExtraDirty
      }
      error={error}
      size="standard"
      testId="summary-dialog"
    >
      <FormGrid>
        {area("Şikâyet", complaint, setComplaint)}
        {fields.map((each) => (
          <FormGridItem key={each.key} span={6}>
            <Field label={each.label}>
              {(props) => (
                <Input
                  {...props}
                  autoComplete="off"
                  {...(each.placeholder === undefined
                    ? {}
                    : { placeholder: each.placeholder })}
                  value={extra[each.key] ?? ""}
                  onChange={(event) =>
                    setExtra({ ...extra, [each.key]: event.target.value })
                  }
                />
              )}
            </Field>
          </FormGridItem>
        ))}
        {area("Tespit", finding, setFinding)}
      </FormGrid>
    </WriteFormDialog>
  );
};

export type { Delivery };
export { DeliveryDialog, PlanDialog, SummaryDialog };
