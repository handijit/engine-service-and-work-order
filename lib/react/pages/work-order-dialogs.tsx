import { WriteFormDialog } from "@handijitcom/app-kit/react";
import {
  Alert,
  ChipGroup,
  DateField,
  Field,
  FormGrid,
  FormGridItem,
  formatMoney,
  Input,
  SegmentedControl,
  Select,
  Textarea,
  toast,
} from "@handijitcom/ui";
import type { IntakeField } from "@handijitcom/engine-service-and-work-order";
import type { ReactElement } from "react";
import { useEffect, useState } from "react";

import { sayError, todayIso, useService, WholeNumberInput } from "../kit";
import { CollectFor } from "./account";

/** A work order line as `workorder.line.list` answers it. */
type Line = {
  readonly id: string;
  readonly version: number;
  readonly kind: string;
  readonly description: string;
  readonly itemId: string | null;
  /** The part's card (its page); null for labour and free text. */
  readonly productId: string | null;
  /** Set on a part line of a card that keeps stock. */
  readonly warehouseId: string | null;
  /** "Stoktan düş" (ux/oto-servis.md 1.4). */
  readonly deductStock: boolean;
  readonly employeeId: string | null;
  readonly quantity: number;
  readonly unitPrice: number;
  readonly vatRate: number;
  readonly approvalStatus: string;
  readonly net: number;
  /** What its montaj paketi includes of a part line (`Qty4`); null for a line of none. */
  readonly included?: number | null;
};

/**
 * Onaya gönder (FormDialog 480): the lines the customer has not answered, asked without a code
 * (no "Nasıl soruldu", ux/oto-servis.md 1.6); the answer is entered with Onayı kaydet. Under the
 * program's threshold the lines are approved without asking (the answer says so).
 */
const ApprovalRequestDialog = ({
  workOrder,
  lines,
  isOpenOrder,
  version,
  onClose,
  onSent,
}: {
  readonly workOrder: string;
  readonly lines: readonly Line[];
  /** Not started yet: the job starts as the customer is asked. */
  readonly isOpenOrder: boolean;
  readonly version: number;
  readonly onClose: () => void;
  readonly onSent: () => void;
}): ReactElement => {
  const { call } = useService();
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const total = lines.reduce((sum, line) => sum + line.net, 0);
  const submit = async (): Promise<void> => {
    setSaving(true);
    try {
      if (isOpenOrder)
        await call("workorder.transition", {
          id: workOrder,
          version,
          transition: "start",
        });
      const sent = await call<{ code: string | null; autoApproved?: boolean }>(
        "approval.request",
        {
          workOrder,
          lines: lines.map((line) => line.id),
          mode: "codeless",
          channel: "phone",
        }
      );
      toast.success(
        sent.autoApproved === true
          ? "Tutar onay sınırının altında; kalemler onaylandı."
          : sent.code === null
            ? "Onay istendi. Müşterinin yanıtını Onayı kaydet ile girin."
            : `Onay kodu ${sent.code} gönderildi.`
      );
      onSent();
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="Müşteriye onaya gönder"
      description={`${String(lines.length)} kalem, ${formatMoney(total)} (KDV hariç).`}
      submitLabel="Onaya gönder"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      size="compact"
      testId="approval-request"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <ul className="hd-service-lines">
            {lines.map((line) => (
              <li key={line.id}>
                {line.description} · {formatMoney(line.net)}
              </li>
            ))}
          </ul>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

/** A request as `approval.get` answers it. */
type Request = {
  readonly id: string;
  readonly mode: "code" | "codeless";
  readonly channel: string;
  readonly lines: readonly {
    readonly lineId: string;
    readonly label: string;
    readonly amount: number;
  }[];
};

const OUTCOMES = [
  { value: "approved", label: "Onay" },
  { value: "rejected", label: "Ret" },
  { value: "deferred", label: "Ertele" },
] as const;

/**
 * Onayı kaydet (FormDialog 640): the customer's answer line by line (approved by default), who
 * answered and, for a coded request, the code; a deferred line keeps its day for the reminder.
 */
const ApprovalAnswerDialog = ({
  request,
  customer,
  onClose,
  onSaved,
}: {
  readonly request: Request;
  /** Who usually answers: the customer (changed when someone else does). */
  readonly customer: string;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call } = useService();
  const [outcomes, setOutcomes] = useState<Readonly<Record<string, string>>>(
    () =>
      Object.fromEntries(request.lines.map((line) => [line.lineId, "approved"]))
  );
  const [responder, setResponder] = useState(customer);
  const [code, setCode] = useState("");
  const [until, setUntil] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const isDeferring = Object.values(outcomes).includes("deferred");
  const submit = async (): Promise<void> => {
    if (responder.trim() === "") {
      setError("Yanıt verenin adını yazın.");
      return;
    }
    if (request.mode === "code" && code.trim() === "") {
      setError("Müşterinin söylediği onay kodunu yazın.");
      return;
    }
    if (isDeferring && until === "") {
      setError("Ertelenen kalemlerin ne zaman yapılacağını seçin.");
      return;
    }
    setSaving(true);
    try {
      const answer = await call<{ status: string; message?: string }>(
        "approval.answer",
        {
          request: request.id,
          replyChannel: request.channel,
          ...(responder.trim() === "" ? {} : { responder: responder.trim() }),
          ...(request.mode === "code" ? { code: code.trim() } : {}),
          lines: request.lines.map((line) => {
            const outcome = outcomes[line.lineId] ?? "approved";
            return {
              line: line.lineId,
              outcome,
              ...(outcome === "deferred" ? { urgency: "soon", until } : {}),
            };
          }),
        }
      );
      if (answer.status === "wrong-code") {
        setError(answer.message ?? "Kod yanlış. Müşteriye yeniden sorun.");
        setSaving(false);
        return;
      }
      toast.success("Müşterinin yanıtı kaydedildi.");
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
      title="Müşterinin yanıtı"
      submitLabel="Yanıtı kaydet"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      size="standard"
      testId="approval-answer"
    >
      <FormGrid>
        {request.lines.map((line) => (
          <FormGridItem span={12} key={line.lineId}>
            <Field label={`${line.label} · ${formatMoney(line.amount)}`}>
              {(props) => (
                <ChipGroup<string>
                  id={props.id}
                  label={line.label}
                  options={OUTCOMES.map((each) => ({
                    value: each.value,
                    label: each.label,
                  }))}
                  value={outcomes[line.lineId] ?? "approved"}
                  onChange={(value) =>
                    setOutcomes({
                      ...outcomes,
                      [line.lineId]: value ?? "approved",
                    })
                  }
                />
              )}
            </Field>
          </FormGridItem>
        ))}
        {isDeferring ? (
          <FormGridItem span={6}>
            <Field label="Ertelenenler ne zaman yapılacak" isRequired>
              {(props) => (
                <DateField
                  {...props}
                  min={todayIso()}
                  value={until}
                  onChange={(event) => setUntil(event.target.value)}
                />
              )}
            </Field>
          </FormGridItem>
        ) : null}
        <FormGridItem span={6}>
          <Field label="Yanıt veren" isRequired>
            {(props) => (
              <Input
                {...props}
                value={responder}
                onChange={(event) => setResponder(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        {request.mode === "code" ? (
          <FormGridItem span={6}>
            <Field label="Onay kodu" isRequired>
              {(props) => (
                <Input
                  {...props}
                  inputMode="numeric"
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                />
              )}
            </Field>
          </FormGridItem>
        ) : null}
      </FormGrid>
    </WriteFormDialog>
  );
};

/** What is unpaid of the work at the delivery (`intake.delivery.find`). */
type Due = { readonly due: number };

/**
 * Teslim et (FormDialog 480): the label scanned or typed (a wrong one is refused, nothing is
 * written), who takes it; the delivery slip is printed. When the work has an unpaid part
 * (ORTAK §17) it says so, "Bu işin X TL'si ödenmedi.", and asks: "Şimdi tahsil et" (Tahsil et,
 * then the delivery) or "Veresiye bırak" with its required payment day (vade).
 */
const DeliveryDialog = ({
  workOrder,
  version,
  code,
  customer,
  onClose,
  onDelivered,
}: {
  readonly workOrder: string;
  readonly version: number;
  readonly code: string;
  readonly customer: string;
  readonly onClose: () => void;
  readonly onDelivered: () => void;
}): ReactElement => {
  const { call, term, lower, printAll } = useService();
  const [scan, setScan] = useState("");
  const [handedTo, setHandedTo] = useState("");
  const [due, setDue] = useState(0);
  const [choice, setChoice] = useState<"collect" | "credit">("collect");
  const [dueOn, setDueOn] = useState("");
  const [isCollecting, setCollecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dueError, setDueError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  useEffect(() => {
    void call<Due | null>("intake.delivery.find", { number: code }).then(
      (found) => setDue(found?.due ?? 0),
      () => setDue(0)
    );
  }, [call, code]);
  const deliver = async (credit: boolean): Promise<void> => {
    const done = await call<{
      status: string;
      prints: { output: string; record: string }[];
    }>("intake.delivery.complete", {
      workOrder,
      version,
      scan: scan.trim(),
      ...(handedTo.trim() === "" ? {} : { handedTo: handedTo.trim() }),
      ...(credit ? { dueOn } : {}),
    });
    await printAll(done.prints);
    toast.success(
      done.status === "closed"
        ? `Teslim edildi, ${lower("workOrder")} kapandı.`
        : "Teslim edildi."
    );
    onDelivered();
  };
  const submit = async (): Promise<void> => {
    if (scan.trim() === "") {
      setError("Etiketi okutun ya da numarayı yazın.");
      return;
    }
    const isCredit = due > 0 && choice === "credit";
    if (isCredit && dueOn === "") {
      setDueError("Veresiye bırakmak için ödeme tarihini seçin.");
      return;
    }
    setSaving(true);
    try {
      // The label first: a wrong one is refused before any money is taken.
      const checked = await call<{ match: boolean }>("intake.delivery.verify", {
        workOrder,
        scan: scan.trim(),
      });
      if (!checked.match) {
        setError(
          `Okutulan etiket bu ${lower("workOrder.gen")} değil; doğru etiketi okutun.`
        );
        setSaving(false);
        return;
      }
      if (due > 0 && choice === "collect") {
        setCollecting(true);
        setSaving(false);
        return;
      }
      await deliver(isCredit);
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  if (isCollecting)
    return (
      <CollectFor
        target={{ workOrder }}
        suggested={due}
        title={`Tahsil et · ${customer}`}
        onClose={() => setCollecting(false)}
        onCollected={() =>
          void deliver(false).catch((cause: unknown) => {
            setError(sayError(cause));
            setCollecting(false);
          })
        }
      />
    );
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="Teslim et"
      description={`Etiketi okutun ya da ${lower("workOrder")} numarasını (${code}) yazın.`}
      submitLabel={
        due > 0 && choice === "collect" ? "Tahsil et ve teslim et" : "Teslim et"
      }
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      size="compact"
      testId="delivery-dialog"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field
            label="Etiket"
            isRequired
            hint={`${term("workOrder")}, ${lower("object")} ya da raf etiketi`}
          >
            {(props) => (
              <Input
                {...props}
                autoFocus
                autoComplete="off"
                value={scan}
                onChange={(event) => setScan(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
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
        {due > 0 ? (
          <>
            <FormGridItem span={12}>
              <Alert tone="warning" testId="delivery-due">
                {`Bu işin ${formatMoney(due)}'si ödenmedi.`}
              </Alert>
            </FormGridItem>
            <FormGridItem span={12}>
              <SegmentedControl
                label="Ödenmeyen tutar"
                value={choice}
                onChange={(value) => setChoice(value as "collect" | "credit")}
                options={[
                  { value: "collect", label: "Şimdi tahsil et" },
                  { value: "credit", label: "Veresiye bırak" },
                ]}
              />
            </FormGridItem>
            {choice === "credit" ? (
              <FormGridItem span={12}>
                <Field
                  label="Ödeme tarihi"
                  isRequired
                  {...(dueError === null ? {} : { error: dueError })}
                >
                  {(props) => (
                    <DateField
                      {...props}
                      min={todayIso()}
                      value={dueOn}
                      onChange={(event) => {
                        setDueOn(event.target.value);
                        setDueError(null);
                      }}
                    />
                  )}
                </Field>
              </FormGridItem>
            ) : null}
          </>
        ) : null}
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
 * Planla (FormDialog 640): the usta the job goes to and when (7.0: the plan books staff only); the
 * usta with the fewest open jobs is offered, from the time they come free.
 */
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
 * Özeti düzenle (FormDialog 640): what the customer said, what was found and what was done.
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
    readonly work_done: string | null;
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
  const [workDone, setWorkDone] = useState(order.work_done ?? "");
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
        work_done: workDone.trim() === "" ? null : workDone.trim(),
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
      title="Şikâyet ve yapılan iş"
      submitLabel="Kaydet"
      onSubmit={submit}
      isSubmitting={isSaving}
      isDirty={
        complaint !== (order.complaint ?? "") ||
        finding !== (order.finding ?? "") ||
        workDone !== (order.work_done ?? "") ||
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
        {area("Yapılan işlem", workDone, setWorkDone)}
      </FormGrid>
    </WriteFormDialog>
  );
};

export type { Line, Request };
export {
  ApprovalAnswerDialog,
  ApprovalRequestDialog,
  DeliveryDialog,
  PlanDialog,
  SummaryDialog,
};
