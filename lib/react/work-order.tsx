import {
  formatDateTime,
  formatPct,
  formatPrice,
  formatQuantity,
  parsePct,
  parsePrice,
  parseQuantity,
  messageOf,
} from "@handijitcom/app-kit";
import { DocumentEditor, PatternState } from "@handijitcom/app-kit/react";
import type {
  DocumentAction,
  DocumentField,
  DocumentTotal,
  GridChange,
  GridColumn,
} from "@handijitcom/app-kit/react";
import {
  COVERAGE_TYPE_OPTIONS,
  LINE_APPROVAL_OPTIONS,
  LINE_KIND_OPTIONS,
  WORK_ORDER_STATUS_OPTIONS,
  workOrderTransitions,
} from "@handijitcom/engine-service-and-work-order";
import type { WorkOrderTransitionButton } from "@handijitcom/engine-service-and-work-order";
import {
  Alert,
  Button,
  Combobox,
  Field,
  Input,
  Modal,
  Panel,
  PanelForm,
  PromptDialog,
  SectionHeader,
  Timeline,
  TotalsList,
  UIVariant,
} from "@handijitcom/ui";
import type { FormEvent, ReactElement } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { ApprovalRequestDialog } from "./approvals";
import { WorkOrderInvoices } from "./billing";
import type { ServiceBridge } from "./bridge";
import { FieldSelect } from "./field-select";
import { operationInvoke, recordOf, rowsOf, valueOf } from "./bridge";
import { money } from "./format";
import { OutputActions, runOutput } from "./output-actions";
import type { OutputNotice } from "./output-actions";
import { PartStockPanel } from "./part-stock";
import { createRefLookups } from "./record-client";
import { lower, useTerm } from "./terms";

/** The work order as its record answers it (`workorder.work-order`). */
type Order = {
  readonly id: string;
  readonly version: number;
  readonly code: string;
  readonly status: string;
  readonly type: string;
  readonly account: string;
  readonly object: string | null;
  readonly complaint: string | null;
  readonly coverage_type: string;
  readonly opened_on: string;
};

/** The editor's head as `workorder.head` answers it. */
type Head = {
  readonly customer: { readonly name: string; readonly phone: string | null };
  readonly object: { readonly code: string; readonly name: string } | null;
  readonly vehicle: {
    readonly make: string;
    readonly model: string;
    readonly year: number | null;
  } | null;
  readonly meter: { readonly value: number; readonly unit: string } | null;
};

/** A line as `workorder.line.list` answers it (domain-work-order's line, its net in kuruş). */
type Line = {
  readonly id: string;
  readonly version: number;
  readonly kind: string;
  readonly description: string;
  readonly itemId: string | null;
  readonly employeeId: string | null;
  readonly quantity: number;
  readonly unitPrice: number;
  readonly vatRate: number;
  readonly approvalStatus: string;
  readonly net: number;
};

type Lines = {
  readonly lines: readonly Line[];
  readonly total: {
    net: number;
    vat: number;
    gross: number;
    pendingNet: number;
    rejectedNet: number;
    deferredNet: number;
  };
};

type Step = {
  /** Null for the opening and a stage move. */
  readonly transition: string | null;
  readonly from: string | null;
  readonly to: string;
  readonly at: string;
  readonly reason: string | null;
};

/** What the editor shows of the work order, read together. */
type Loaded = {
  readonly order: Order;
  readonly head: Head;
  readonly type: { readonly name: string; readonly duration: number | null };
  readonly transitions: readonly WorkOrderTransitionButton[];
  readonly lines: Lines;
  readonly history: readonly Step[];
};

/** A refusal or a warning the engine answers with a transition. */
type Warning = { readonly reason: string; readonly message: string };

/**
 * Why the lines no longer change in each state where they are locked (domain-work-order's), in
 * the work order's words: a completed, delivered or closed order goes on (delivered, closed,
 * reopened); a cancelled one is final.
 */
const LOCKED_NOTES: Readonly<Record<string, string>> = {
  completed:
    "İş emri tamamlandı; kalemleri değişmez. Değiştirmek için yeniden açın.",
  delivered:
    "İş emri teslim edildi; kalemleri değişmez. Değiştirmek için yeniden açın.",
  closed: "İş emri kapandı; kalemleri değişmez. Değiştirmek için yeniden açın.",
};
const CANCELLED_NOTE = "İş emri iptal edildi; değiştirilemez.";

/** The states in which a work order is invoiced (the owner's decision of 13 Dec 2026). */
const INVOICED = new Set(["completed", "delivered", "closed"]);

/** What each transition did, as the editor tells it. */
const DONE: Readonly<Record<string, string>> = {
  plan: "İş planlandı.",
  set_out: "Yola çıkıldı.",
  start: "İşe başlandı.",
  await_approval: "İş emri onay bekliyor.",
  await_parts: "İş emri parça bekliyor.",
  send_external: "İş dış servise gönderildi.",
  resume: "İşe devam ediliyor.",
  complete: "İş emri tamamlandı.",
  deliver: "Araç teslim edildi.",
  close: "İş emri kapandı.",
  reopen: "İş emri yeniden açıldı.",
  cancel: "İş emri iptal edildi.",
};

/** A line counts in no total: rejected or deferred. */
const isOut = (line: Line): boolean =>
  line.approvalStatus === "rejected" || line.approvalStatus === "deferred";

/** A label of options; a value no option has as it is. */
const labelOf = (
  options: readonly { value: string; label: string }[],
  value: string
): string => options.find((option) => option.value === value)?.label ?? value;

/** A record's name read by id (`refLabels`); "–" for none or one not read. */
const nameOf = (
  names: ReadonlyMap<string, string>,
  id: string | null
): string => names.get(id ?? "") ?? "–";

/** A typed approval, by the start of its label ("red" → "Reddedildi"; the first match wins). */
const approvalOf = (text: string): { value: unknown } | { error: string } => {
  const typed = lower(text.trim());
  const found = LINE_APPROVAL_OPTIONS.find((option) =>
    lower(option.label).startsWith(typed)
  );
  return found === undefined
    ? {
        error: `Şunlardan birini yazın: ${LINE_APPROVAL_OPTIONS.map((option) => option.label).join(", ")}.`,
      }
    : { value: found.value };
};

/** A cell's parse: the value, or why it is refused. */
const parsed = (
  value: number | null,
  error: string
): { value: unknown } | { error: string } =>
  value === null ? { error } : { value };

/** An optional number of the add form: absent when empty (the card's), null when unreadable. */
const optional = (
  text: string,
  parse: (text: string) => number | null
): number | null | undefined => (text.trim() === "" ? undefined : parse(text));

/** What the add form holds before `workorder.line.add`. */
type Draft = {
  kind: string;
  product: string | null;
  employee: string | null;
  description: string;
  quantity: string;
  unitPrice: string;
  vatRate: string;
  approval: string;
};

const EMPTY_DRAFT: Draft = {
  kind: "labour",
  product: null,
  employee: null,
  description: "",
  quantity: "1",
  unitPrice: "",
  vatRate: "",
  approval: "not_required",
};

/** The lines' columns: the kind, the staff member and the amount read only, the rest edited. */
const columnsOf = (
  staff: ReadonlyMap<string, string>,
  staffTitle: string
): readonly GridColumn<Line>[] => [
  {
    key: "kind",
    label: "Tür",
    width: "110px",
    render: (line) => labelOf(LINE_KIND_OPTIONS, line.kind),
  },
  {
    key: "description",
    label: "Açıklama",
    width: "minmax(200px, 1fr)",
    render: (line) => line.description,
    edit: {
      text: (line) => line.description,
      parse: (text) =>
        text.trim() === ""
          ? { error: "Açıklama yazın." }
          : { value: text.trim() },
    },
  },
  {
    key: "employee",
    label: staffTitle,
    width: "140px",
    render: (line) =>
      line.employeeId === null ? "" : nameOf(staff, line.employeeId),
  },
  {
    key: "quantity",
    label: "Miktar",
    width: "90px",
    align: "end",
    render: (line) => formatQuantity(line.quantity as never, 2),
    edit: {
      text: (line) => formatQuantity(line.quantity as never, 4),
      parse: (text) => parsed(parseQuantity(text), "Miktarı sayı yazın."),
    },
  },
  {
    key: "unitPrice",
    label: "Birim fiyat",
    width: "110px",
    align: "end",
    render: (line) => formatPrice(line.unitPrice as never),
    edit: {
      text: (line) => formatPrice(line.unitPrice as never),
      parse: (text) => parsed(parsePrice(text), "Fiyatı sayı yazın."),
    },
  },
  {
    key: "vatRate",
    label: "KDV",
    width: "70px",
    align: "end",
    render: (line) => formatPct(line.vatRate as never),
    edit: {
      text: (line) => formatPct(line.vatRate as never),
      parse: (text) => parsed(parsePct(text), "KDV oranını yazın."),
    },
  },
  {
    key: "approvalStatus",
    label: "Onay",
    width: "130px",
    render: (line) => labelOf(LINE_APPROVAL_OPTIONS, line.approvalStatus),
    edit: {
      text: (line) => labelOf(LINE_APPROVAL_OPTIONS, line.approvalStatus),
      parse: approvalOf,
    },
  },
  {
    key: "net",
    label: "Tutar",
    width: "120px",
    align: "end",
    // A line outside the total says so: its amount is not summed.
    render: (line) => (isOut(line) ? `(${money(line.net)})` : money(line.net)),
  },
];

/** The head of the work order as the document's labelled grid. */
const headOf = (
  term: (key: string) => string,
  loaded: Loaded
): DocumentField[] => {
  const { order, head, type } = loaded;
  const vehicle =
    head.vehicle === null
      ? ""
      : [head.vehicle.make, head.vehicle.model, head.vehicle.year]
          .filter((part) => part !== null && part !== "")
          .join(" ");
  return [
    {
      label: term("account"),
      value:
        head.customer.phone === null
          ? head.customer.name
          : `${head.customer.name} · ${head.customer.phone}`,
    },
    {
      label: term("object"),
      value:
        head.object === null
          ? "–"
          : [head.object.code, vehicle === "" ? head.object.name : vehicle]
              .filter((part) => part !== "")
              .join(" · "),
    },
    {
      label: head.meter?.unit === "hour" ? "Çalışma saati" : "Kilometre",
      value:
        head.meter === null
          ? "–"
          : `${new Intl.NumberFormat("tr-TR").format(head.meter.value)} ${
              head.meter.unit === "hour" ? "saat" : "km"
            }`,
    },
    { label: term("workOrderType"), value: type.name },
    {
      label: "Kapsam tipi",
      value: labelOf(COVERAGE_TYPE_OPTIONS, order.coverage_type),
    },
    { label: "Açılış", value: order.opened_on.split("-").reverse().join(".") },
    { label: "Şikâyet", value: order.complaint ?? "–" },
  ];
};

/** A lift or a technician `planning.suggestResource` answers, with when it is free. */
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
 * Planla (section 5.2 `planning.assign`): the lift the order goes on, the technician who does it
 * and when, the first lift free offered first (V15) and the technician with the fewest open jobs;
 * the plan books them and the order is planned.
 */
const PlanDialog = ({
  bridge,
  order,
  duration,
  onClose,
  onPlanned,
}: {
  readonly bridge: ServiceBridge;
  readonly order: Order;
  readonly duration: number | null;
  readonly onClose: () => void;
  readonly onPlanned: (text: string) => void;
}): ReactElement => {
  const term = useTerm();
  const invoke = useMemo(() => operationInvoke(bridge), [bridge]);
  const [lifts, setLifts] = useState<readonly Free[] | null>(null);
  const [technicians, setTechnicians] = useState<readonly Free[]>([]);
  const [lift, setLift] = useState<string | null>(null);
  const [technician, setTechnician] = useState<string | null>(null);
  const [startsAt, setStartsAt] = useState("");
  const [minutes, setMinutes] = useState(String(duration ?? 60));
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    void valueOf<{ lifts: Free[]; technicians: Free[] }>(
      invoke("planning.suggestResource", { workOrder: order.id })
    ).then(
      (found) => {
        setLifts(found.lifts);
        setTechnicians(found.technicians);
        const first = found.lifts[0];
        setLift(first?.resource.id ?? null);
        setTechnician(found.technicians[0]?.resource.id ?? null);
        if (first !== undefined) setStartsAt(first.freeAt);
      },
      (cause: unknown) => {
        setLifts([]);
        setProblem(messageOf(cause));
      }
    );
  }, [invoke, order.id]);
  const option = (row: Free) => ({
    value: row.resource.id,
    label: `${row.resource.name} · ${wallText(row.freeAt)}`,
  });
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const durationMin = Number(minutes);
    if (lift === null && technician === null) {
      setProblem(`Bir ${lower(term("resource"))} seçin.`);
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(startsAt)) {
      setProblem("Başlangıç gününü ve saatini seçin.");
      return;
    }
    if (!Number.isInteger(durationMin) || durationMin < 1) {
      setProblem("Süreyi dakika olarak yazın.");
      return;
    }
    void valueOf(
      invoke("planning.assign", {
        workOrder: order.id,
        resources: [lift, technician].filter(
          (resource): resource is string => resource !== null
        ),
        startsAt,
        durationMin,
      })
    ).then(
      () => onPlanned(`İş planlandı: ${wallText(startsAt)}.`),
      (cause: unknown) => setProblem(messageOf(cause))
    );
  };
  return (
    <Modal
      isOpen
      size="lg"
      title={`${term("workOrder")} ${order.code}: planla`}
      closeLabel="Kapat"
      onClose={onClose}
      footer={
        <>
          <Button variant={UIVariant.SECONDARY} onClick={onClose}>
            Vazgeç
          </Button>
          <Button
            type="submit"
            form="work-order-plan"
            disabled={lifts === null}
          >
            Planla
          </Button>
        </>
      }
    >
      <form id="work-order-plan" onSubmit={submit} aria-label="Plan">
        <PanelForm columns={2}>
          <FieldSelect
            label="Lift"
            placeholder={lifts === null ? "Okunuyor…" : "Lift seçin"}
            options={(lifts ?? []).map(option)}
            value={lift}
            onChange={(value) => {
              setLift(value);
              // A lift is chosen among those read: it has its free time.
              const chosen = (lifts as readonly Free[]).find(
                (row) => row.resource.id === value
              ) as Free;
              setStartsAt(chosen.freeAt);
            }}
          />
          <FieldSelect
            label="Usta"
            placeholder="Usta seçin"
            options={technicians.map(option)}
            value={technician}
            onChange={setTechnician}
          />
          <Field label="Başlangıç">
            {(props) => (
              <Input
                {...props}
                type="datetime-local"
                value={startsAt}
                onChange={(event) => setStartsAt(event.target.value)}
              />
            )}
          </Field>
          <Field label="Süre (dakika)">
            {(props) => (
              <Input
                {...props}
                inputMode="numeric"
                value={minutes}
                onChange={(event) => setMinutes(event.target.value)}
              />
            )}
          </Field>
        </PanelForm>
      </form>
      {problem === null ? null : <Alert tone="danger">{problem}</Alert>}
    </Modal>
  );
};

/**
 * Teslim et from the work order (section 5.2 `intake.delivery.complete`, audit N03): the same
 * delivery as the Teslim screen's, never a bare transition. The label is scanned (a wrong one is
 * refused and nothing is written), who takes it is written, and the slips it answers are printed;
 * a work order with nothing kept any more is closed.
 */
const DeliveryDialog = ({
  bridge,
  order,
  onClose,
  onDelivered,
}: {
  readonly bridge: ServiceBridge;
  readonly order: Order;
  readonly onClose: () => void;
  readonly onDelivered: (text: string) => void;
}): ReactElement => {
  const term = useTerm();
  const invoke = useMemo(() => operationInvoke(bridge), [bridge]);
  const [scan, setScan] = useState("");
  const [handedTo, setHandedTo] = useState("");
  const [scanError, setScanError] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<string | null>(null);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (scan.trim() === "") {
      setScanError("Etiketi okutun ya da yazın.");
      return;
    }
    setScanError(undefined);
    void valueOf<{
      status: string;
      prints: { output: string; record: string }[];
    }>(
      invoke("intake.delivery.complete", {
        workOrder: order.id,
        version: order.version,
        scan: scan.trim(),
        ...(handedTo.trim() === "" ? {} : { handedTo: handedTo.trim() }),
      })
    ).then(
      async (done) => {
        const printed = await Promise.all(
          done.prints.map((print) => runOutput(bridge, "outputs:print", print))
        );
        const failed = printed.find((result) => result?.tone === "danger");
        const said =
          done.status === "closed"
            ? `Teslim edildi, ${lower(term("workOrder"))} kapandı.`
            : `Teslim edildi; teslim edilmeyen ${lower(term("custody"))} var, ${lower(term("workOrder"))} açık.`;
        onDelivered(
          failed === undefined
            ? `${said} Teslim fişi yazıcıya gönderildi.`
            : `${said} ${String(failed?.text)}`
        );
      },
      (cause: unknown) => setProblem(messageOf(cause))
    );
  };
  return (
    <Modal
      isOpen
      title={`${term("workOrder")} ${order.code}: teslim et`}
      closeLabel="Kapat"
      onClose={onClose}
      footer={
        <>
          <Button variant={UIVariant.SECONDARY} onClick={onClose}>
            Vazgeç
          </Button>
          <Button type="submit" form="work-order-delivery">
            Teslim et
          </Button>
        </>
      }
    >
      {/* The missing label is said under its field in the program's words, not the browser's. */}
      <form
        id="work-order-delivery"
        aria-label="Teslim"
        noValidate
        onSubmit={submit}
      >
        <PanelForm>
          <Field
            label="Okutulan etiket"
            hint={`${term("workOrder")}, ${lower(term("object"))} ya da ${lower(term("custody"))} etiketi`}
            error={scanError}
            isRequired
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
          <Field label="Teslim alan">
            {(props) => (
              <Input
                {...props}
                value={handedTo}
                onChange={(event) => setHandedTo(event.target.value)}
              />
            )}
          </Field>
        </PanelForm>
      </form>
      {problem === null ? null : (
        <Alert tone="danger" testId="work-order-delivery-problem">
          {problem}
        </Alert>
      )}
    </Modal>
  );
};

/** The states after the delivery: the delivery slip is printed again from the work order. */
const DELIVERED = new Set(["delivered", "closed"]);

/**
 * The work order's documents on its own screen (section 6.4, audit N02): the work order, the
 * intake slip, the service report once completed and the delivery slip once delivered, each
 * printed again or saved as a PDF.
 */
const WorkOrderDocuments = ({
  bridge,
  order,
  onNotice,
}: {
  readonly bridge: ServiceBridge;
  readonly order: Order;
  readonly onNotice: (notice: OutputNotice | null) => void;
}): ReactElement => {
  const term = useTerm();
  const documents = [
    { output: "work-order", name: term("workOrder") },
    { output: "intake-receipt", name: "Kabul fişi" },
    ...(INVOICED.has(order.status)
      ? [{ output: "service-report", name: "Servis raporu" }]
      : []),
    ...(DELIVERED.has(order.status)
      ? [{ output: "delivery-receipt", name: "Teslim fişi" }]
      : []),
  ];
  return (
    <section aria-label="Belgeler" data-testid="work-order-documents">
      <SectionHeader title="Belgeler" as="h3" size="sm" />
      <TotalsList
        items={documents.map((document) => ({
          term: document.name,
          description: (
            <OutputActions
              bridge={bridge}
              item={{ output: document.output, record: order.id }}
              label={`${document.name} çıktısı`}
              size="sm"
              onNotice={onNotice}
              testId={`work-order-output-${document.output}`}
            />
          ),
        }))}
      />
    </section>
  );
};

/**
 * İş emri (`work-order`, section 6.1, `belge-duzenleyici`): the work order's head as the
 * document's grid (the customer, the object with its vehicle and its last meter reading, the
 * type, the coverage, the complaint), its lines as a keyboard-filled sheet (labour, a part with
 * or without its card, a service; quantity, price, VAT and the approval state edited in place, a
 * rejected or deferred line muted and out of the totals), the line added from the form under it
 * (Enter adds and goes back to its first field; Enter under the last line comes to the form),
 * the totals with what waits for approval and what was rejected, the flow's transitions in its
 * state (planning asks for the lift and the time, a reopening or a cancellation asks why), the
 * request for the customer's approval, the print (Mod+P), the timeline and, once completed, its
 * invoices (one draft per payer). A completed order locks its lines only: its flow goes on.
 *
 * Every write carries the version it read: the line's for a line, the work order's for a
 * transition; after each write both are read again, so a change made elsewhere is refused
 * (`VERSION_CONFLICT`) and shown, never overwritten.
 */
const WorkOrderEditor = ({
  bridge,
  id,
  modules,
}: {
  readonly bridge: ServiceBridge;
  readonly id: string;
  /** The program's modules (`service:layout`): with `intake` a delivery scans its label. */
  readonly modules?: readonly string[];
}): ReactElement => {
  const term = useTerm();
  const invoke = useMemo(() => operationInvoke(bridge), [bridge]);
  const lookups = useMemo(() => createRefLookups(invoke), [invoke]);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<readonly Warning[]>([]);
  const [asking, setAsking] = useState<WorkOrderTransitionButton | null>(null);
  const [dialog, setDialog] = useState<"plan" | "approval" | "delivery" | null>(
    null
  );
  const [invoiced, setInvoiced] = useState<readonly string[]>([]);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [cards, setCards] = useState<{ value: string; label: string }[]>([]);
  const [staff, setStaff] = useState<{ value: string; label: string }[]>([]);
  const [stockLine, setStockLine] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);

  const read = useCallback(async (): Promise<Loaded> => {
    const order = await recordOf<Order>(invoke("workorder.work-order:get", id));
    const [type, head, lines, timeline] = await Promise.all([
      recordOf<{
        flow: string;
        name: string;
        default_duration_min: number | null;
      }>(invoke("workorder.type:get", order.type)),
      valueOf<Head>(invoke("workorder.head", { id })),
      valueOf<Lines>(invoke("workorder.line.list", { workOrder: id })),
      valueOf<{ history: Step[] }>(invoke("workorder.timeline", { id })),
    ]);
    return {
      order,
      head,
      type: { name: type.name, duration: type.default_duration_min },
      transitions: workOrderTransitions(type.flow),
      lines,
      // A stage move inside a state is not a step of the order's own.
      history: timeline.history.filter(
        (step, index) => index === 0 || step.from !== step.to
      ),
    };
  }, [id, invoke]);

  // The issued invoices of an invoiced order, named when it is reopened (audit N19).
  const status = loaded?.order.status;
  useEffect(() => {
    // Only an invoiced order is reopened: another keeps what it read last.
    if (status === undefined || !INVOICED.has(status)) return;
    void rowsOf<{ number: string | null; status: string }>(
      invoke("billing.invoice:list", {
        filters: { "work-order": [id] },
        limit: 20,
      })
    ).then(
      (rows) =>
        setInvoiced(
          rows.flatMap((row) =>
            row.status === "draft" ||
            row.status === "cancelled" ||
            row.number === null
              ? []
              : [row.number]
          )
        ),
      // Without the billing module there is no invoice to name.
      () => setInvoiced([])
    );
  }, [id, invoke, status]);

  const reload = useCallback(() => {
    void read().then(
      (value) => {
        setLoaded(value);
        setError(null);
      },
      (cause: unknown) => setError(messageOf(cause))
    );
  }, [read]);
  useEffect(reload, [reload]);
  const searchCards = useCallback(
    (text: string) => {
      void lookups
        .options("product", text)
        .then(setCards, (cause: unknown) => setProblem(messageOf(cause)));
    },
    [lookups]
  );
  useEffect(() => searchCards(""), [searchCards]);
  // The staff a line is done by (a commission's labour, E19); none without the staff module.
  useEffect(() => {
    void lookups.options("employee", "").then(setStaff, () => setStaff([]));
  }, [lookups]);

  /** Reads the work order again after a write, awaited. */
  const load = async (): Promise<void> => {
    try {
      setLoaded(await read());
      setError(null);
    } catch (cause) {
      setError(messageOf(cause));
    }
  };

  /** A write: its sentence or its refusal replaces the last; the order is read again either way. */
  const write = async (work: () => Promise<string>): Promise<void> => {
    setNotice(null);
    setWarnings([]);
    try {
      setNotice(await work());
      setProblem(null);
    } catch (cause) {
      setProblem(messageOf(cause));
    }
    await load();
  };

  if (loaded === null)
    return (
      <PatternState isLoading error={error} onRetry={reload}>
        {null}
      </PatternState>
    );
  const { order, lines, history, transitions } = loaded;

  const transit = (
    transition: WorkOrderTransitionButton,
    reason?: string
  ): void => {
    void write(async () => {
      const done = await valueOf<{ warnings: Warning[] }>(
        invoke("workorder.transition", {
          id: order.id,
          version: order.version,
          transition: transition.key,
          reason,
        })
      );
      setWarnings(done.warnings);
      // Every transition of the flows is named in `DONE`.
      return DONE[transition.key] as string;
    });
  };

  const onLinesChange = async (
    changes: readonly GridChange<Line>[]
  ): Promise<void> => {
    setNotice(null);
    const refused: string[] = [];
    for (const { row: line, columnKey, value } of changes) {
      await valueOf(
        columnKey === "approvalStatus"
          ? invoke("workorder.line.setApproval", {
              lines: [{ id: line.id, version: line.version }],
              status: value,
            })
          : invoke("workorder.line.update", {
              id: line.id,
              version: line.version,
              [columnKey]: value,
            })
      ).catch((cause: unknown) => refused.push(messageOf(cause)));
    }
    await load();
    // The grid shows a refused edit's sentence on its cell.
    if (refused.length > 0) throw new Error(refused.join(" "));
  };

  const add = (event: FormEvent): void => {
    event.preventDefault();
    const quantity = parseQuantity(draft.quantity);
    const unitPrice = optional(draft.unitPrice, parsePrice);
    const vatRate = optional(draft.vatRate, parsePct);
    if (quantity === null || unitPrice === null || vatRate === null) {
      setProblem("Miktarı, fiyatı ve KDV'yi sayı olarak yazın.");
      return;
    }
    const description = draft.description.trim();
    void write(async () => {
      await valueOf(
        invoke("workorder.line.add", {
          workOrder: id,
          kind: draft.kind,
          quantity,
          approvalStatus: draft.approval,
          product: draft.product ?? undefined,
          employee: draft.employee ?? undefined,
          description: description === "" ? undefined : description,
          unitPrice,
          vatRate,
        })
      );
      // The next line starts empty but for its kind: a part is not done by the last one's
      // technician (audit N10).
      setDraft({ ...EMPTY_DRAFT, kind: draft.kind });
      (first.current as HTMLInputElement).focus();
      return "Kalem eklendi.";
    });
  };

  const hasIntake = modules === undefined || modules.includes("intake");
  // A printout's end: a success as the editor's notice, a refusal as its problem.
  const tellOutput = (said: OutputNotice | null): void => {
    if (said === null) return;
    if (said.tone === "success") setNotice(said.text);
    else setProblem(said.text);
  };
  // Reopening an invoiced work order says so first (audit N19): its lines may part from it.
  const reopenNote =
    asking?.key === "reopen" && invoiced.length > 0
      ? `Bu ${lower(term("workOrder"))} için kesilmiş ${lower(term("invoice"))} var (${invoiced.join(", ")}). Yeniden açıp kalemleri değiştirirseniz ${lower(term("invoice"))} ile ayrışır; farkı iade ya da fark ${lower(term("invoice"))}sıyla kapatın.`
      : undefined;
  const isCancelled = order.status === "cancelled";
  const lockedNote = LOCKED_NOTES[order.status];
  const isLocked = isCancelled || lockedNote !== undefined;
  const staffNames = new Map(staff.map((row) => [row.value, row.label]));
  // A part line of a card: its warehouse, its serial or where it comes from (`PartStockPanel`).
  const partLines = lines.lines.filter(
    (line) => line.kind === "part" && line.itemId !== null
  );
  const chosenPart = partLines.find((line) => line.id === stockLine);
  // The lines the customer may be asked about: those not answered yet.
  const askable = lines.lines.filter(
    (line) =>
      line.approvalStatus === "not_required" ||
      line.approvalStatus === "pending"
  );
  const actions: DocumentAction[] = [
    ...transitions
      // Waiting for the customer is the request's own step ("Onaya gönder" below).
      .filter(
        (transition) =>
          transition.from.includes(order.status) &&
          transition.key !== "await_approval"
      )
      .map((transition): DocumentAction => ({
        id: transition.key,
        label: transition.label,
        isPrimary: transition.key === "complete",
        run: () => {
          if (transition.key === "plan") setDialog("plan");
          else if (transition.key === "deliver" && hasIntake)
            setDialog("delivery");
          else if (transition.needsReason) setAsking(transition);
          else transit(transition);
        },
      })),
    ...(isLocked
      ? []
      : [
          {
            id: "approval",
            label: "Onaya gönder",
            isDisabled: askable.length === 0,
            run: () => setDialog("approval"),
          },
        ]),
    {
      id: "print",
      label: "Yazdır",
      shortcut: "Mod+P",
      isWrite: false,
      run: () =>
        void runOutput(bridge, "outputs:print", {
          output: "work-order",
          record: id,
        }).then(tellOutput),
    },
  ];
  const totals: DocumentTotal[] = [
    { label: "Ara toplam", value: money(lines.total.net) },
    { label: "KDV", value: money(lines.total.vat) },
    {
      label: "Genel toplam",
      value: money(lines.total.gross),
      isGrand: true,
    },
    ...(lines.total.pendingNet > 0
      ? [
          {
            label: "Onay bekleyen (KDV hariç, toplama girmez)",
            value: money(lines.total.pendingNet),
            isMuted: true,
          },
        ]
      : []),
    ...(lines.total.rejectedNet > 0
      ? [
          {
            label: "Reddedilen (toplama girmez)",
            value: money(lines.total.rejectedNet),
            isMuted: true,
          },
        ]
      : []),
    ...(lines.total.deferredNet > 0
      ? [
          {
            label: "Ertelenen (toplama girmez)",
            value: money(lines.total.deferredNet),
            isMuted: true,
          },
        ]
      : []),
  ];
  const states = WORK_ORDER_STATUS_OPTIONS;
  const addForm = (
    <Panel
      title="Kalem ekle"
      footer={
        <Button type="submit" form="work-order-line">
          Kalem ekle
        </Button>
      }
    >
      <form id="work-order-line" aria-label="Kalem ekle" onSubmit={add}>
        <PanelForm columns={2}>
          <Field label="Açıklama">
            {(props) => (
              <Input
                {...props}
                ref={first}
                placeholder="Karttan"
                value={draft.description}
                onChange={(event) =>
                  setDraft({ ...draft, description: event.target.value })
                }
              />
            )}
          </Field>
          <FieldSelect
            label="Kalem türü"
            options={[...LINE_KIND_OPTIONS]}
            value={draft.kind}
            onChange={(kind) => setDraft({ ...draft, kind })}
          />
          <Field label={`Kart (${lower(term("product"))})`}>
            {(props) => (
              <Combobox
                id={props.id}
                options={cards}
                value={draft.product}
                onChange={(product) => setDraft({ ...draft, product })}
                onSearch={searchCards}
                isClearable
                labels={{
                  placeholder: "Kartsız",
                  searchPlaceholder: "Kart ara",
                  emptyMessage: "Kart bulunamadı.",
                  clearLabel: "Kartı kaldır",
                }}
              />
            )}
          </Field>
          {staff.length === 0 ? null : (
            <FieldSelect
              label={term("employee")}
              placeholder="Seçilmedi"
              options={staff}
              value={draft.employee}
              onChange={(employee) => setDraft({ ...draft, employee })}
            />
          )}
          <Field label="Miktar">
            {(props) => (
              <Input
                {...props}
                inputMode="decimal"
                value={draft.quantity}
                onChange={(event) =>
                  setDraft({ ...draft, quantity: event.target.value })
                }
              />
            )}
          </Field>
          <Field label="Birim fiyat">
            {(props) => (
              <Input
                {...props}
                inputMode="decimal"
                placeholder="Karttan"
                value={draft.unitPrice}
                onChange={(event) =>
                  setDraft({ ...draft, unitPrice: event.target.value })
                }
              />
            )}
          </Field>
          <Field label="KDV oranı">
            {(props) => (
              <Input
                {...props}
                inputMode="decimal"
                placeholder="Karttan"
                value={draft.vatRate}
                onChange={(event) =>
                  setDraft({ ...draft, vatRate: event.target.value })
                }
              />
            )}
          </Field>
          <FieldSelect
            label="Onay durumu"
            options={[...LINE_APPROVAL_OPTIONS]}
            value={draft.approval}
            onChange={(approval) => setDraft({ ...draft, approval })}
          />
        </PanelForm>
      </form>
    </Panel>
  );
  return (
    <>
      <DocumentEditor<Line>
        testId="work-order-editor"
        title={`${term("workOrder")} ${order.code}`}
        status={{ label: labelOf(states, order.status) }}
        isFinal={isCancelled}
        finalNote={CANCELLED_NOTE}
        {...(lockedNote === undefined ? {} : { lockedNote })}
        error={error}
        onRetry={reload}
        problem={problem}
        headFields={headOf(term, loaded)}
        columns={columnsOf(staffNames, term("employee"))}
        lines={lines.lines}
        lineKey={(line) => line.id}
        isLineMuted={isOut}
        onLinesChange={onLinesChange}
        // Enter under the last line comes to the add form.
        onAddLine={() => first.current?.focus()}
        addForm={addForm}
        onRemoveLine={(line) =>
          void write(async () => {
            await valueOf(
              invoke("workorder.line.remove", {
                id: line.id,
                version: line.version,
              })
            );
            return "Kalem silindi.";
          })
        }
        totals={totals}
        actions={actions}
        footer={
          <>
            {notice === null ? null : (
              <Alert tone="success" testId="work-order-notice">
                {notice}
              </Alert>
            )}
            {warnings.map((warning) => (
              <Alert
                key={`${warning.reason}:${warning.message}`}
                tone="warning"
                testId="work-order-warning"
              >
                {warning.message}
              </Alert>
            ))}
            {isLocked || partLines.length === 0 ? null : (
              <FieldSelect
                label="Parça stoğu"
                placeholder="Parça kalemi seçin"
                options={partLines.map((line) => ({
                  value: line.id,
                  label: line.description,
                }))}
                value={chosenPart === undefined ? null : chosenPart.id}
                onChange={setStockLine}
              />
            )}
            {isLocked || chosenPart === undefined ? null : (
              <PartStockPanel invoke={invoke} line={chosenPart} write={write} />
            )}
            <Timeline
              label="Geçmiş"
              events={history.map((step, index) => ({
                id: `${String(index)}:${step.at}`,
                title: labelOf(states, step.to),
                time: formatDateTime(step.at),
                description: step.reason ?? undefined,
                status: "done",
              }))}
            />
            {INVOICED.has(order.status) ? (
              <WorkOrderInvoices bridge={bridge} workOrder={id} />
            ) : null}
            <WorkOrderDocuments
              bridge={bridge}
              order={order}
              onNotice={tellOutput}
            />
          </>
        }
      />
      <PromptDialog
        isOpen={asking !== null}
        title={String(asking?.label)}
        label="Gerekçe"
        submitLabel="Tamam"
        cancelLabel="Vazgeç"
        closeLabel="Kapat"
        requiredLabel="(zorunlu)"
        description={reopenNote}
        isRequired
        inputMode="multiline"
        onClose={() => setAsking(null)}
        onSubmit={(reason) => {
          setAsking(null);
          transit(asking as WorkOrderTransitionButton, reason);
        }}
      />
      {dialog === "plan" ? (
        <PlanDialog
          bridge={bridge}
          order={order}
          duration={loaded.type.duration}
          onClose={() => setDialog(null)}
          onPlanned={(text) => {
            setDialog(null);
            void write(() => Promise.resolve(text));
          }}
        />
      ) : null}
      {dialog === "delivery" ? (
        <DeliveryDialog
          bridge={bridge}
          order={order}
          onClose={() => setDialog(null)}
          onDelivered={(text) => {
            setDialog(null);
            void write(() => Promise.resolve(text));
          }}
        />
      ) : null}
      {dialog === "approval" ? (
        <ApprovalRequestDialog
          bridge={bridge}
          workOrder={{ id: order.id, code: order.code }}
          lines={askable}
          onClose={() => {
            setDialog(null);
            void load();
          }}
        />
      ) : null}
    </>
  );
};

export { WorkOrderEditor };
