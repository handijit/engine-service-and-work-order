import { messageOf } from "@handijitcom/app-kit";
import { ListDetail } from "@handijitcom/app-kit/react";
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  Field,
  Input,
  Modal,
  Panel,
  PanelForm,
  SegmentedControl,
  Select,
  Stat,
  toast,
  TotalsList,
  UIVariant,
} from "@handijitcom/ui";
import type { BadgeTone } from "@handijitcom/ui";
import type { FormEvent, ReactElement } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";

import type { ServiceBridge } from "./bridge";
import { FieldSegmented, FieldSelect } from "./field-select";
import { operationInvoke, valueOf } from "./bridge";
import { money } from "./format";
import { useTerm } from "./terms";

type Status =
  "pending" | "answered" | "locked" | "expired" | "withdrawn" | "superseded";

/** A request as `approval.queue` lists it. */
type Queued = {
  readonly id: string;
  readonly workOrder: { readonly id: string; readonly code: string };
  readonly customer: string;
  readonly mode: "code" | "codeless";
  readonly amount: number;
  readonly waitingHours: number;
  readonly status: Status;
};

/** A request as `approval.get` reads it (domain-customer-approval's). */
type Request = {
  readonly id: string;
  readonly mode: "code" | "codeless";
  readonly channel: string;
  readonly recipient: string | null;
  readonly expiresAt: string | null;
  readonly status: Status;
  readonly attemptsLeft: number | null;
  readonly amount: number;
  readonly subject: { readonly id: string };
  readonly lines: readonly {
    readonly lineId: string;
    readonly position: number;
    readonly label: string;
    readonly amount: number;
  }[];
};

/** A new request's code, as `approval.request` and `.reissue` answer it once. */
type Issued = {
  readonly request: string | null;
  readonly code: string | null;
  readonly expiresAt: string | null;
  readonly recipient?: string | null;
  readonly autoApproved?: boolean;
};

type Outcome = "approved" | "rejected" | "deferred";

/** A line's answer as the customer gives it. */
const OUTCOMES: { value: Outcome; label: string }[] = [
  { value: "approved", label: "Onay" },
  { value: "rejected", label: "Ret" },
  { value: "deferred", label: "Ertele" },
];

/** The request's channels in the user's words (domain-customer-approval's `CHANNELS`). */
const CHANNELS = [
  { value: "sms", label: "SMS" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "email", label: "E-posta" },
  { value: "phone", label: "Telefon" },
  { value: "in_person", label: "Yüz yüze" },
] as const;
/** A code travels in a message: only these channels carry one. */
const CODE_CHANNELS = new Set(["sms", "whatsapp", "email"]);

const STATUS: Readonly<Record<Status, { label: string; tone: BadgeTone }>> = {
  pending: { label: "Yanıt bekliyor", tone: "ink" },
  answered: { label: "Yanıtlandı", tone: "info" },
  locked: { label: "Kilitlendi", tone: "danger" },
  expired: { label: "Süresi geçti", tone: "ink" },
  withdrawn: { label: "Geri çekildi", tone: "neutral" },
  superseded: { label: "Yenilendi", tone: "neutral" },
};

/** The queue's views: what waits, and the requests that need a new one. */
const VIEWS: { value: Status; label: string }[] = [
  { value: "pending", label: "Bekleyen" },
  { value: "locked", label: "Kilitlenen" },
  { value: "expired", label: "Süresi geçen" },
  { value: "answered", label: "Yanıtlanan" },
];

/** K-3: how soon a deferred job is due (domain-work-order's `DEFER_URGENCIES`). */
const URGENCIES = [
  { value: "urgent", label: "Acil" },
  { value: "soon", label: "Yakında" },
  { value: "watch", label: "İzlenecek" },
];

const instant = (iso: string): string =>
  new Intl.DateTimeFormat("tr-TR", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "Europe/Istanbul",
  }).format(Date.parse(iso));

/** Prints the request's list (with its code, the only time it is known) on the default printer. */
const printList = async (
  bridge: ServiceBridge,
  request: { id: string; workOrder: string },
  code: string | null
): Promise<string> => {
  const done = (await bridge.invoke("outputs:print", {
    output: "approval-list",
    record: request.id,
    params: {
      workOrder: request.workOrder,
      ...(code === null ? {} : { code }),
    },
  })) as { printed: boolean; error: string | null };
  return done.printed
    ? "Onay listesi yazıcıya gönderildi."
    : String(done.error);
};

/**
 * The code panel: a new request's six-digit code, shown once (only its hash is kept), with where
 * it goes and until when; without the message add-on nothing is sent, so the code is read to the
 * customer or printed on the approval list (S27).
 */
const CodePanel = ({
  bridge,
  issued,
  workOrder,
}: {
  readonly bridge: ServiceBridge;
  readonly issued: Issued;
  readonly workOrder: string;
}): ReactElement => {
  const [notice, setNotice] = useState<string | null>(null);
  const request = issued.request as string;
  // Shown in a dialog: no frame of its own (no border inside a border).
  return (
    <div data-testid="approval-code">
      <PanelForm>
        {issued.code === null ? null : (
          <Stat
            variant="plain"
            label="Onay kodu"
            value={`${issued.code.slice(0, 3)} ${issued.code.slice(3)}`}
            description={
              issued.expiresAt === null
                ? undefined
                : `${instant(issued.expiresAt)} tarihine kadar geçerli`
            }
          />
        )}
        <Alert tone="info" variant="inline">
          {issued.code === null
            ? "Onay isteği açıldı. Müşterinin yanıtını Onay kuyruğundan, yanıtlayanın adıyla kaydedin."
            : `Mesaj eklentisi açık değil; kod gönderilmedi. Kodu müşteriye${
                issued.recipient === null || issued.recipient === undefined
                  ? ""
                  : ` (${issued.recipient})`
              } siz iletin ya da onay listesini basıp verin. Müşteri kodu söyleyince Onay kuyruğunda yanıtı kaydedin.`}
        </Alert>
        <div>
          <Button
            variant={UIVariant.SECONDARY}
            onClick={() =>
              void printList(
                bridge,
                { id: request, workOrder },
                issued.code
              ).then(setNotice)
            }
          >
            Onay listesini yazdır
          </Button>
        </div>
        {notice === null ? null : (
          <Alert tone="success" variant="inline">
            {notice}
          </Alert>
        )}
      </PanelForm>
    </div>
  );
};

/**
 * Onaya gönder (section 5.2 `approval.request`, from the work order): the lines to ask about,
 * with the code or without one, the channel and where it goes (the customer's phone or e-mail by
 * default); under the program's threshold the lines are approved at once (K-2). The code is
 * shown once in the code panel.
 */
const ApprovalRequestDialog = ({
  bridge,
  workOrder,
  lines,
  onClose,
}: {
  readonly bridge: ServiceBridge;
  readonly workOrder: { readonly id: string; readonly code: string };
  readonly lines: readonly {
    readonly id: string;
    readonly description: string;
    readonly net: number;
  }[];
  readonly onClose: () => void;
}): ReactElement => {
  const term = useTerm();
  const invoke = useMemo(() => operationInvoke(bridge), [bridge]);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(
    () => new Set(lines.map((line) => line.id))
  );
  const [mode, setMode] = useState<"code" | "codeless">("code");
  const [channel, setChannel] = useState<string>("sms");
  const [recipient, setRecipient] = useState("");
  const [issued, setIssued] = useState<Issued | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const channels = CHANNELS.filter(
    (option) => mode === "codeless" || CODE_CHANNELS.has(option.value)
  );
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (chosen.size === 0) {
      setProblem("Onaya gönderilecek en az bir kalem seçin.");
      return;
    }
    void valueOf<Issued>(
      invoke("approval.request", {
        workOrder: workOrder.id,
        lines: lines
          .filter((line) => chosen.has(line.id))
          .map((line) => line.id),
        mode,
        channel,
        ...(recipient.trim() === "" ? {} : { recipient: recipient.trim() }),
      })
    ).then(
      (done) => {
        setIssued(done);
        setProblem(null);
      },
      (cause: unknown) => setProblem(messageOf(cause))
    );
  };
  const toggle = (line: string, isOn: boolean): void => {
    const next = new Set(chosen);
    if (isOn) next.add(line);
    else next.delete(line);
    setChosen(next);
  };
  return (
    <Modal
      isOpen
      size="lg"
      title={`${term("workOrder")} ${workOrder.code}: onaya gönder`}
      closeLabel="Kapat"
      onClose={onClose}
      footer={
        issued === null ? (
          <>
            <Button variant={UIVariant.SECONDARY} onClick={onClose}>
              Vazgeç
            </Button>
            <Button type="submit" form="approval-request">
              Onaya gönder
            </Button>
          </>
        ) : (
          <Button onClick={onClose}>Tamam</Button>
        )
      }
    >
      {issued === null ? (
        <form id="approval-request" aria-label="Onay isteği" onSubmit={submit}>
          <PanelForm>
            <div role="group" aria-label="Kalemler">
              {lines.map((line) => (
                <Checkbox
                  key={line.id}
                  label={`${line.description} · ${money(line.net)} + KDV`}
                  checked={chosen.has(line.id)}
                  onChange={(event) => toggle(line.id, event.target.checked)}
                />
              ))}
            </div>
            <FieldSegmented
              label="Kip"
              value={mode}
              onChange={(next: "code" | "codeless") => {
                setMode(next);
                if (next === "code" && !CODE_CHANNELS.has(channel))
                  setChannel("sms");
              }}
              options={[
                { value: "code", label: "Kodlu" },
                { value: "codeless", label: "Kodsuz" },
              ]}
            />
            <FieldSelect
              label="Kanal"
              options={[...channels]}
              value={channel}
              // A choice is always made: the list has no empty one.
              onChange={(next) => setChannel(next as string)}
            />
            {CODE_CHANNELS.has(channel) ? (
              <Field
                label={channel === "email" ? "E-posta" : "Telefon"}
                hint={`Boş bırakılırsa ${channel === "email" ? "müşterinin e-postası" : "müşterinin telefonu"} kullanılır.`}
              >
                {(props) => (
                  <Input
                    {...props}
                    value={recipient}
                    onChange={(event) => setRecipient(event.target.value)}
                  />
                )}
              </Field>
            ) : null}
          </PanelForm>
          {problem === null ? null : <Alert tone="danger">{problem}</Alert>}
        </form>
      ) : issued.autoApproved === true ? (
        <Alert tone="success">
          Tutar onay eşiğinin altında: kalemler müşteriye sorulmadan onaylandı.
        </Alert>
      ) : (
        <CodePanel bridge={bridge} issued={issued} workOrder={workOrder.id} />
      )}
    </Modal>
  );
};

/**
 * A request's answer (`approval.answer`): line by line approved, rejected or deferred (K-3, with
 * its urgency and day), with the code the customer gives or the responder's name; a wrong code
 * is told with the tries left. A locked or expired request is answered no more: a new one
 * (`approval.reissue`) takes its place, its code in the code panel.
 */
const RequestPanel = ({
  bridge,
  id,
  onAnswered,
  onRefused,
  onIssued,
}: {
  readonly bridge: ServiceBridge;
  readonly id: string;
  /** The answer was recorded: the request leaves the waiting ones. */
  readonly onAnswered: (text: string) => void;
  /** A wrong code was counted: the list reads its state (a locked one moves to its view). */
  readonly onRefused: (locked: boolean) => void;
  /** A new request took this one's place: its code is shown once. */
  readonly onIssued: (issued: Issued, workOrder: string) => void;
}): ReactElement => {
  const invoke = useMemo(() => operationInvoke(bridge), [bridge]);
  const [request, setRequest] = useState<Request | null>(null);
  // No line is answered before the customer's word is chosen (audit N12).
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({});
  const [unanswered, setUnanswered] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const [code, setCode] = useState("");
  const [responder, setResponder] = useState("");
  const [until, setUntil] = useState("");
  const [urgency, setUrgency] = useState("soon");
  const [codeError, setCodeError] = useState<string | undefined>(undefined);
  const [notice, setNotice] = useState<{
    tone: "success" | "danger";
    text: string;
  } | null>(null);
  const load = useCallback(() => {
    void valueOf<Request>(operationInvoke(bridge)("approval.get", { id })).then(
      // A line's answer is chosen once: reading the request again (a wrong code) keeps it.
      (detail) => setRequest(detail),
      (cause: unknown) => setNotice({ tone: "danger", text: messageOf(cause) })
    );
  }, [bridge, id]);
  useEffect(load, [load]);
  if (request === null)
    return notice === null ? <></> : <Alert tone="danger">{notice.text}</Alert>;
  const isDeferring = Object.values(outcomes).includes("deferred");
  const answer = (event: FormEvent): void => {
    event.preventDefault();
    const missing = new Set(
      request.lines
        .filter((line) => outcomes[line.lineId] === undefined)
        .map((line) => line.lineId)
    );
    setUnanswered(missing);
    if (missing.size > 0) {
      setNotice({
        tone: "danger",
        text: "Her kalem için müşterinin yanıtını seçin.",
      });
      return;
    }
    void valueOf<{ status: string; message?: string; locked?: boolean }>(
      invoke("approval.answer", {
        request: request.id,
        replyChannel: request.mode === "code" ? request.channel : "phone",
        ...(request.mode === "code" ? { code } : { responder }),
        lines: request.lines.map((line) => {
          const outcome = outcomes[line.lineId] as Outcome;
          return outcome === "deferred"
            ? { line: line.lineId, outcome, urgency, until }
            : { line: line.lineId, outcome };
        }),
      })
    ).then(
      (done) => {
        if (done.status === "recorded") {
          onAnswered("Yanıt kaydedildi.");
          return;
        }
        // A wrong code: its attempt counts (and may lock the request); said under the field.
        setCodeError(String(done.message));
        setNotice(null);
        setCode("");
        load();
        onRefused(done.locked === true);
      },
      (cause: unknown) => setNotice({ tone: "danger", text: messageOf(cause) })
    );
  };
  const reissue = (): void => {
    void valueOf<Issued>(invoke("approval.reissue", { id: request.id })).then(
      (done) => onIssued(done, request.subject.id),
      (cause: unknown) => setNotice({ tone: "danger", text: messageOf(cause) })
    );
  };
  const status = STATUS[request.status];
  return (
    <div data-testid="approval-request">
      <Panel
        title="İstenen işler"
        actions={<Badge tone={status.tone}>{status.label}</Badge>}
      >
        <TotalsList
          items={[
            ...request.lines.map((line) => ({
              term: `${String(line.position)}. ${line.label}`,
              description: money(line.amount),
            })),
            {
              term: "Toplam (KDV dahil)",
              description: money(request.amount),
              isTotal: true,
            },
          ]}
        />
      </Panel>
      {request.status === "pending" ? (
        <Panel
          title="Müşterinin yanıtı"
          footer={
            <>
              <Button type="submit" form={`approval-answer-${request.id}`}>
                Yanıtı kaydet
              </Button>
              <Button
                variant={UIVariant.SECONDARY}
                onClick={() =>
                  void printList(
                    bridge,
                    { id: request.id, workOrder: request.subject.id },
                    null
                  ).then((text) => setNotice({ tone: "success", text }))
                }
              >
                Onay listesini yazdır
              </Button>
            </>
          }
        >
          <form
            id={`approval-answer-${request.id}`}
            aria-label="Onay yanıtı"
            onSubmit={answer}
          >
            <PanelForm>
              {request.lines.map((line) => (
                <Field
                  key={line.lineId}
                  label={`${String(line.position)}. ${line.label} (${money(line.amount)})`}
                  error={
                    unanswered.has(line.lineId) ? "Yanıtı seçin." : undefined
                  }
                  isRequired
                >
                  {(props) => (
                    <Select<Outcome>
                      id={props.id}
                      label={`${String(line.position)}. ${line.label}`}
                      placeholder="Seçin"
                      value={outcomes[line.lineId] ?? null}
                      onChange={(outcome) => {
                        setOutcomes({ ...outcomes, [line.lineId]: outcome });
                        const rest = new Set(unanswered);
                        rest.delete(line.lineId);
                        setUnanswered(rest);
                      }}
                      options={OUTCOMES}
                    />
                  )}
                </Field>
              ))}
              {isDeferring ? (
                <>
                  <FieldSelect
                    label="Ertelenen işin aciliyeti"
                    options={URGENCIES}
                    value={urgency}
                    onChange={(next) => setUrgency(next as string)}
                  />
                  <Field label="Ertelenen işin tarihi">
                    {(props) => (
                      <Input
                        {...props}
                        type="date"
                        value={until}
                        onChange={(event) => setUntil(event.target.value)}
                      />
                    )}
                  </Field>
                </>
              ) : null}
              {request.mode === "code" ? (
                <Field
                  label="Müşterinin söylediği kod"
                  error={codeError}
                  // A coded request counts its tries.
                  hint={`${String(request.attemptsLeft)} yanlış denemeden sonra istek kilitlenir.`}
                >
                  {(props) => (
                    <Input
                      {...props}
                      inputMode="numeric"
                      autoComplete="off"
                      value={code}
                      onChange={(event) => setCode(event.target.value)}
                    />
                  )}
                </Field>
              ) : (
                <Field label="Yanıtlayanın adı">
                  {(props) => (
                    <Input
                      {...props}
                      value={responder}
                      onChange={(event) => setResponder(event.target.value)}
                    />
                  )}
                </Field>
              )}
            </PanelForm>
          </form>
        </Panel>
      ) : request.status === "locked" || request.status === "expired" ? (
        <Panel
          title="Yeni istek"
          footer={<Button onClick={reissue}>Yeni istek aç</Button>}
        >
          <Alert tone="warning">
            {request.status === "locked"
              ? "Bu istek beş yanlış kodla kilitlendi; doğru kod da artık kabul edilmez. Yeni bir istek açın."
              : "Bu isteğin kodunun süresi geçti. Yeni bir istek açın."}
          </Alert>
        </Panel>
      ) : null}
      {notice === null ? null : (
        <Alert tone={notice.tone} testId="approval-notice">
          {notice.text}
        </Alert>
      )}
    </div>
  );
};

/**
 * Onay kuyruğu (`approvals`, section 6.1, F8, `liste-ayrinti` + the code panel): the requests
 * waiting for the customer, the longest first, and those locked or expired that need a new one;
 * the chosen request's lines, its answer or its new code beside the list.
 */
const Approvals = ({
  bridge,
}: {
  readonly bridge: ServiceBridge;
}): ReactElement => {
  const term = useTerm();
  const invoke = useMemo(() => operationInvoke(bridge), [bridge]);
  const [view, setView] = useState<Status>("pending");
  const [queue, setQueue] = useState<readonly Queued[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [issued, setIssued] = useState<{
    issued: Issued;
    workOrder: string;
  } | null>(null);
  const closeIssued = (): void => setIssued(null);
  const load = useCallback(() => {
    void valueOf<{ rows: Queued[] }>(
      operationInvoke(bridge)("approval.queue", { status: view })
    ).then(
      (page) => {
        setQueue(page.rows);
        setError(null);
      },
      (cause: unknown) => setError(messageOf(cause))
    );
  }, [bridge, view]);
  useEffect(load, [load]);
  return (
    <>
      <ListDetail<Queued>
        title="Onay kuyruğu"
        label="Onay istekleri"
        testId="approvals"
        toolbar={
          <SegmentedControl
            label="Gösterilen"
            value={view}
            onChange={(next: Status) => {
              setView(next);
              setSelected(null);
            }}
            options={VIEWS}
          />
        }
        // What a step did is said in a notice of the shell, never in the header (audit N14).
        actions={
          <Button
            variant={UIVariant.SECONDARY}
            onClick={() =>
              void valueOf<{ opened: number }>(
                invoke("approval.remind", {})
              ).then(
                (done) =>
                  toast.info(
                    done.opened === 0
                      ? "Görev açılacak yanıtsız istek yok."
                      : `${String(done.opened)} hatırlatma görevi açıldı.`
                  ),
                (cause: unknown) => toast.error(messageOf(cause))
              )
            }
          >
            Yanıtsızlara görev aç
          </Button>
        }
        columns={[
          {
            key: "work-order",
            label: term("workOrder"),
            width: "120px",
            render: (row) => row.workOrder.code,
          },
          {
            key: "customer",
            label: term("account"),
            width: "minmax(160px, 1fr)",
            render: (row) => row.customer,
          },
          {
            key: "mode",
            label: "Kip",
            width: "90px",
            // At 1280 the mode and the wait give way before the state (audit AK4).
            drop: 1,
            render: (row) => (row.mode === "code" ? "Kodlu" : "Kodsuz"),
          },
          {
            key: "amount",
            label: "Tutar",
            width: "120px",
            align: "end",
            render: (row) => money(row.amount),
          },
          {
            key: "waiting",
            label: "Bekleme",
            width: "100px",
            drop: 2,
            align: "end",
            render: (row) => `${String(row.waitingHours)} saat`,
          },
          {
            key: "status",
            label: "Durum",
            width: "130px",
            render: (row) => (
              <Badge tone={STATUS[row.status].tone}>
                {STATUS[row.status].label}
              </Badge>
            ),
          },
        ]}
        rows={queue ?? []}
        rowKey={(row) => row.id}
        isLoading={queue === null && error === null}
        error={error}
        onRetry={load}
        empty={{
          title:
            view === "pending"
              ? "Onay bekleyen iş yok"
              : "Bu durumda onay isteği yok",
          description:
            view === "pending"
              ? `Bir ${term("workOrder").toLocaleLowerCase("tr")} ekranında "Onaya gönder" ile istek açılır.`
              : undefined,
        }}
        selectedKey={selected}
        onSelect={(row) => setSelected(row.id)}
        detailTitle={(row) => `${row.workOrder.code} · ${row.customer}`}
        renderDetail={(row) => (
          <RequestPanel
            key={row.id}
            bridge={bridge}
            id={row.id}
            onAnswered={(text) => {
              toast.success(`${row.workOrder.code}: ${text}`);
              setSelected(null);
              load();
            }}
            onRefused={(locked) => {
              // A locked request leaves the waiting ones: it is shown among the locked (N13).
              if (locked && view !== "locked") setView("locked");
              else load();
            }}
            onIssued={(next, workOrder) => {
              setIssued({ issued: next, workOrder });
              setSelected(null);
              load();
            }}
          />
        )}
      />
      {issued === null ? null : (
        <Modal
          isOpen
          title="Yeni onay isteği"
          closeLabel="Kapat"
          onClose={closeIssued}
          footer={<Button onClick={closeIssued}>Tamam</Button>}
        >
          <CodePanel
            bridge={bridge}
            issued={issued.issued}
            workOrder={issued.workOrder}
          />
        </Modal>
      )}
    </>
  );
};

export { ApprovalRequestDialog, Approvals };
