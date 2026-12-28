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
  toast,
  TotalsList,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import {
  sayError,
  todayIso,
  useLoad,
  useService,
  WholeNumberInput,
} from "../kit";
import type { OutputItem } from "../kit";
import { useInvoiceQuestions } from "./invoice-recipients";
import { KEEP_OR_RETURN, MoneyChoice } from "./job-money-dialogs";
import type { JobMoney } from "./work-order-lines";

/** What Teslim et asks and shows (`workorder.delivery`), in kuruş. */
type Delivery = {
  readonly version: number;
  readonly isVatIncluded: boolean;
  readonly amount: {
    readonly before: number;
    readonly discount: number;
    readonly discountName: string;
    readonly vat: number;
    readonly gross: number;
  };
  readonly money: JobMoney;
  /** A paid job with nothing to pay on it. */
  readonly isFree: boolean;
  readonly dueOn: string | null;
  /** The invoice of a job opened again that no longer says what the job comes to. */
  readonly oldInvoice: {
    readonly payable: number;
    readonly hasEDocument: boolean;
  } | null;
  readonly isWaitingForParts: boolean;
  /** The labels of the goods kept for the job (a tyre set). */
  readonly kept: readonly string[];
};

const METHODS = [
  { value: "cash", label: "Nakit" },
  { value: "card", label: "Kart" },
  { value: "wire_transfer", label: "Havale" },
];

/** What was paid now of what is left. */
type Paid = "all" | "part" | "none";

/**
 * Teslim et (ux/oto-servis.md 1.6), "İşi bitir" at the customer's: the one step that ends a job.
 * What is paid now is collected; what is left is let off or stays the customer's debt; what was
 * taken over the job is given back or stays on the account; the invoice is issued when asked.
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
  /** The papers of the delivery, to be shown. */
  readonly onDelivered: (prints: readonly OutputItem[]) => void;
}): ReactElement => {
  const { ask } = useService();
  const { amount, money, oldInvoice } = delivery;
  const { remaining, toReturn } = money;
  const [paid, setPaid] = useState<Paid>("all");
  const [part, setPart] = useState<number | null>(null);
  const [method, setMethod] = useState("cash");
  const [rest, setRest] = useState<"debt" | "off" | null>(null);
  const [dueOn, setDueOn] = useState(delivery.dueOn ?? "");
  const [over, setOver] = useState<"refunded" | "kept" | null>(null);
  const [isReissue, setReissue] = useState(true);
  const [isInvoice, setInvoice] = useState(false);
  const invoiced = useInvoiceQuestions(workOrder, isInvoice);
  const [handedTo, setHandedTo] = useState("");
  const [label, setLabel] = useState("");
  const [isChecked, setChecked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const taken =
    remaining === 0 || paid === "none"
      ? 0
      : paid === "all"
        ? remaining
        : (part ?? 0);
  const left = remaining - taken;
  const partProblem =
    remaining === 0 || paid !== "part"
      ? null
      : part === null || part <= 0
        ? "Alınan tutarı yazın."
        : part > remaining
          ? `En çok ${formatMoney(remaining)} alınır.`
          : null;
  const isRestAsked = left > 0 && partProblem === null;
  const submit = async (): Promise<void> => {
    setChecked(true);
    const isInvoiceReady = invoiced.check();
    if (
      partProblem !== null ||
      (isRestAsked && rest === null) ||
      (toReturn > 0 && over === null) ||
      !isInvoiceReady
    )
      return;
    setSaving(true);
    try {
      const done = await ask<{
        kept: readonly string[];
        warnings: readonly string[];
        prints: readonly OutputItem[];
      }>("workorder.deliver", {
        workOrder,
        version: delivery.version,
        invoice: isInvoice,
        ...(isInvoice ? invoiced.answers : {}),
        ...(oldInvoice === null ? {} : { reissue: isReissue }),
        ...(taken === 0 ? {} : { payment: { amount: taken, method } }),
        ...(toReturn === 0 ? {} : { overpaid: over }),
        ...(!isRestAsked
          ? {}
          : rest === "off"
            ? { letOff: true }
            : dueOn === ""
              ? {}
              : { dueOn }),
        ...(handedTo.trim() === "" ? {} : { handedTo: handedTo.trim() }),
        ...(label.trim() === "" ? {} : { labels: [label.trim()] }),
      });
      if (done !== undefined) {
        for (const warning of done.warnings) toast.warning(warning);
        toast.success(
          isField
            ? "İş bitirildi."
            : done.kept.length === 0
              ? "Teslim edildi."
              : `Teslim edildi; emanette kalan: ${done.kept.join(", ")}.`
        );
        onDelivered(done.prints);
        return;
      }
    } catch (cause) {
      setError(sayError(cause));
    }
    setSaving(false);
  };
  const title = isField ? "İşi bitir" : "Teslim et";
  const row = (term: string, kurus: number, isTotal = false) => ({
    term,
    description: formatMoney(kurus),
    ...(isTotal ? { isTotal } : {}),
  });
  const others = amount.gross - money.total;
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={title}
      submitLabel={title}
      onSubmit={submit}
      isSubmitting={isSaving}
      isDirty={
        paid !== "all" ||
        rest !== null ||
        over !== null ||
        handedTo !== "" ||
        label !== ""
      }
      error={error}
      reads={[invoiced.load]}
      size="compact"
      testId="delivery-dialog"
    >
      <FormGrid>
        {free !== null ? (
          <FormGridItem span={12}>
            <Alert tone="info">
              {remaining > 0
                ? `${free} iş: müşteri yalnız kapsam dışı satırları öder.`
                : `${free} iş: müşteriden ücret alınmaz.`}
            </Alert>
          </FormGridItem>
        ) : delivery.isFree ? (
          <FormGridItem span={12}>
            <Alert tone="warning">
              Bu işe ücret yazılmadı; böyle teslim edilirse müşteriden para
              istenmez.
            </Alert>
          </FormGridItem>
        ) : (
          <FormGridItem span={12}>
            <TotalsList
              items={[
                ...(amount.discount === 0
                  ? []
                  : [
                      row("Ara toplam", amount.before),
                      row(amount.discountName, -amount.discount),
                    ]),
                ...(delivery.isVatIncluded
                  ? []
                  : [
                      row("KDV hariç tutar", amount.gross - amount.vat),
                      row("KDV", amount.vat),
                    ]),
                row("Toplam", amount.gross),
                ...(others === 0 ? [] : [row("Diğer ödeyenin payı", others)]),
                ...(money.received === 0
                  ? []
                  : [row("Önceden alınan", money.received)]),
                toReturn > 0
                  ? row("Müşteriye geri verilecek", toReturn, true)
                  : row("Alınacak", remaining, true),
              ]}
            />
          </FormGridItem>
        )}
        {toReturn > 0 ? (
          <FormGridItem span={12}>
            <MoneyChoice
              label={`Fazla alınan ${formatMoney(toReturn)}`}
              options={KEEP_OR_RETURN}
              value={over}
              onChange={setOver}
              isMissing={isChecked}
            />
          </FormGridItem>
        ) : null}
        {remaining > 0 ? (
          <FormGridItem span={12}>
            <SegmentedControl<Paid>
              label="Ödeme"
              value={paid}
              onChange={(next) => {
                setPaid(next);
                setError(null);
              }}
              options={[
                { value: "all", label: "Hepsini aldım" },
                { value: "part", label: "Bir kısmını aldım" },
                { value: "none", label: "Almadım" },
              ]}
            />
          </FormGridItem>
        ) : null}
        {remaining > 0 && paid === "part" ? (
          <FormGridItem span={6}>
            <Field
              label="Alınan"
              isRequired
              {...(isChecked && partProblem !== null
                ? { error: partProblem }
                : {})}
            >
              {(props) => (
                <MoneyInput
                  {...props}
                  minorDigits={2}
                  currency="TL"
                  value={part}
                  onChange={(value) => {
                    setPart(value);
                    setChecked(false);
                    setError(null);
                  }}
                />
              )}
            </Field>
          </FormGridItem>
        ) : null}
        {remaining > 0 && paid !== "none" ? (
          <FormGridItem span={paid === "part" ? 6 : 12}>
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
        ) : null}
        {isRestAsked ? (
          <>
            <FormGridItem span={12}>
              <MoneyChoice
                label={`Kalan ${formatMoney(left)}`}
                options={[
                  { value: "debt", label: "Borç yaz" },
                  { value: "off", label: "İndirim yap" },
                ]}
                value={rest}
                onChange={setRest}
                isMissing={isChecked}
              />
            </FormGridItem>
            {rest === "debt" ? (
              <FormGridItem span={12}>
                <Field label="Ne zaman ödeyecek (isteğe bağlı)">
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
          </>
        ) : null}
        {oldInvoice === null ? null : (
          <FormGridItem span={12}>
            <Checkbox
              label={`Eski fatura ${formatMoney(oldInvoice.payable)}. İptal edip yenisini kes`}
              {...(oldInvoice.hasEDocument
                ? {
                    description:
                      "Eski faturanın e-belgesi burada iptal edilmez; kesildiği yerde ayrıca iptal edin.",
                  }
                : {})}
              checked={isReissue}
              onChange={(event) => setReissue(event.target.checked)}
              testId="delivery-reissue"
            />
          </FormGridItem>
        )}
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
        {free !== null || isInvoiced || delivery.isFree ? null : (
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
  const { ask, call, term } = useService();
  const [picked, setPicked] = useState<string | null>(null);
  const [typedStart, setTypedStart] = useState<string | null>(null);
  const [typedHours, setTypedHours] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const usta = term("resource");
  // ux/oto-servis.md 1.11: the hours of the services its labour lines came from, offered.
  const planned = useLoad(
    () => call<number | null>("workorder.serviceHours", { workOrder }),
    [workOrder]
  );
  const free = useLoad(
    () =>
      call<{
        technicians: Free[];
        /** The job's own person and hour, when it is planned already. */
        current: {
          resource: string | null;
          startsAt: string;
          minutes: number;
        } | null;
      }>("planning.suggestResource", { workOrder }),
    [workOrder]
  );
  const technicians = free.data?.technicians ?? [];
  const current = free.data?.current ?? null;
  // A planned job keeps its person and hour; a new one is offered the first to come free.
  const technician =
    picked ?? current?.resource ?? technicians[0]?.resource.id ?? null;
  const startsAt =
    typedStart ??
    current?.startsAt.slice(0, 16) ??
    onTheHour(
      technicians.find((row) => row.resource.id === technician)?.freeAt ?? ""
    );
  const hours =
    typedHours ??
    String(
      current === null
        ? Math.max(1, planned.data ?? 1)
        : Math.ceil(current.minutes / 60)
    );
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
      const done = await ask("planning.assign", {
        workOrder,
        resources: [technician],
        startsAt,
        durationMin: wholeHours * 60,
      });
      if (done === undefined) {
        setSaving(false);
        return;
      }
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
      reads={[planned, free]}
      isSubmitDisabled={technicians.length === 0}
      submitDisabledReason={`Planlanacak ${usta.toLocaleLowerCase("tr-TR")} yok; Personel sayfasından ekleyin.`}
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
                options={technicians.map((row) => ({
                  value: row.resource.id,
                  label: `${row.resource.name} · ${wallText(row.freeAt)} boş`,
                }))}
                value={technician}
                onChange={(value) => {
                  setPicked(value);
                  setTypedStart(null);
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
                onChange={(event) =>
                  setTypedStart(onTheHour(event.target.value))
                }
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={6}>
          <Field label="Süre (saat)" hint="Tam saat: 1, 2, 3…">
            {(props) => (
              <WholeNumberInput
                {...props}
                value={hours}
                onChange={setTypedHours}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

export type { Delivery };
export { DeliveryDialog, PlanDialog };
