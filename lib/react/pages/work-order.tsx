import {
  ContentCard,
  RecordPage,
  TableCard,
  useNavigation,
} from "@handijitcom/app-kit/react";
import {
  createAttachmentClient,
  pairByAngle,
} from "@handijitcom/domain-attachment";
import {
  AttachmentPanel,
  AttachmentTextsProvider,
} from "@handijitcom/domain-attachment/react";
import {
  COVERAGE_TYPE_OPTIONS,
  invoiceStatus,
  objectIdentity,
  workOrderStatus,
} from "@handijitcom/engine-service-and-work-order";
import {
  Button,
  ConfirmDialog,
  DataTable,
  formatDate,
  formatDateTime,
  formatMoney,
  FormGrid,
  FormGridItem,
  PromptDialog,
  ReadOnlyValue,
  StatusBadge,
  Timeline,
  toast,
  UIVariant,
} from "@handijitcom/ui";
import type { RecordAction, RecordNextStep } from "@handijitcom/app-kit/react";
import type { DataTableColumn } from "@handijitcom/ui";
import type { ComponentProps, ReactElement } from "react";
import { useMemo, useState } from "react";

import {
  instantOf,
  Reference,
  sayError,
  useLoad,
  useOpen,
  useService,
  wallText,
} from "../kit";
import { MessageDialog, momentValues, objectValues } from "../messages";
import type { MessageAsk } from "../messages";
import type { OutputItem, Page } from "../kit";
import type { ServiceRoute } from "../routes";
import { useIsMaintenanceType, usePrintCard } from "./maintenance";
import { CollectFor } from "./account";
import { WarrantyDialog } from "./brand-claims";
import { ExternalReturnDialog, ExternalSendDialog } from "./external";
import type { External } from "./external";
import { WorkOrderFault } from "./faults";
import { InvoiceDialog } from "./invoice-recipients";
import { MeasurementsTab, useMeasurementFormCount } from "./measurements";
import type { AccountStateRow } from "./account";
import {
  DeliveryDialog,
  PlanDialog,
  SummaryDialog,
} from "./work-order-dialogs";
import { CancelInvoicedDialog } from "./cancel-invoiced";
import { PapersDialog } from "./papers-dialog";
import type { Paper } from "./papers-dialog";
import type { Delivery } from "./work-order-dialogs";
import { useJobWork, WorkOrderLines } from "./work-order-lines";

type Order = {
  readonly id: string;
  readonly version: number;
  readonly code: string;
  readonly status: string;
  readonly type: string;
  readonly complaint: string | null;
  readonly finding: string | null;
  readonly note: string | null;
  readonly work_done: string | null;
  readonly coverage_type: string;
  readonly opened_on: string;
  readonly planned_start: string | null;
};

type Head = {
  readonly customer: {
    readonly id: string;
    readonly name: string;
    readonly phone: string | null;
  };
  readonly object: {
    readonly id: string;
    readonly code: string;
    readonly name: string;
  } | null;
  readonly vehicle: {
    readonly make: string;
    readonly model: string;
    readonly year: number | null;
  } | null;
  readonly meter: { readonly value: number; readonly unit: string } | null;
  /** A job entered on a later day than it came in (Kabul tarihi); null for any other. */
  readonly past: {
    readonly receivedOn: string;
    readonly deliveredOn: string | null;
    readonly enteredOn: string;
    /** Its parts left the shelf on the day they were entered: that shelf was counted since. */
    readonly stockMoved: boolean;
  } | null;
};

type Invoice = {
  readonly id: string;
  readonly version: number;
  readonly number: string | null;
  readonly status: string;
  readonly payable: number;
  readonly open_amount: number;
  readonly account: string | null;
  readonly party_name: string;
  /** The e-document recorded on it. */
  readonly e_document_number: string | null;
  /** Whose debt it is of; another than `account` when it was made out to somebody else. */
  readonly payer: string | null;
};

/** A proforma of the work order as `billing.proforma.list` answers it. */
type Proforma = {
  readonly id: string;
  readonly number: string | null;
  readonly date: string;
  readonly validUntil: string | null;
  readonly party: string;
  readonly payable: number;
};

type Step = {
  readonly from: string | null;
  readonly to: string;
  readonly at: string;
  readonly reason: string | null;
};

/**
 * The two stages of a job: under way in the sector's word (`workOrder.inProgress`, "Onarımda"; a
 * tyre hotel's "Montajda") and handed over; a job at the customer's is open, then done.
 */
const WORKSHOP_END = { id: "over", label: "Teslim" };
const FIELD_STAGES = [
  { id: "work", label: "Açık" },
  { id: "over", label: "Bitti" },
];

/** The coverages under which the customer pays nothing. */
const FREE: readonly string[] = ["warranty", "contract", "free_revisit"];

/** A photo angle's two sides, as `attachments.compare` pairs them. */
type PhotoPair = { readonly before: unknown; readonly after: unknown };

/** Whether "Öncesi ve sonrası" has something to show: an angle taken both before and after. */
const isCompared = (pairs: readonly PhotoPair[]): boolean =>
  pairs.some((pair) => pair.before !== null && pair.after !== null);

/** The states of a job that is over. */
const OVER = ["delivered", "closed"];

/** The issued invoices (a draft or a cancelled one is not). */
const isIssued = (invoice: Invoice): boolean =>
  invoice.status !== "draft" && invoice.status !== "cancelled";

/** "48.250 km". */
const meterText = (meter: Head["meter"]): string =>
  meter === null
    ? "–"
    : `${new Intl.NumberFormat("tr-TR").format(meter.value)} ${meter.unit === "hour" ? "saat" : "km"}`;

/**
 * A work order (RecordPage): its two stages, the one step that ends it (Teslim et, "İşi bitir" at
 * the customer's), every other step in Diğer işlemler, and its two tabs: İş, its parts, its services, its labour
 * and its total, and Bilgiler, everything told of it (the vehicle, the photos, the invoices, its
 * past).
 */
const WorkOrderPage = ({
  id,
  tab: initialTab,
}: {
  readonly id: string;
  readonly tab?: string;
}): ReactElement => {
  const service = useService();
  const { call, bridge, term, lower, profile, has } = service;
  const navigation = useNavigation<ServiceRoute>();
  const open = useOpen();
  const [tab, setTab] = useState(
    initialTab === undefined || initialTab === "lines" ? "lines" : "info"
  );
  // `round` reads everything again; a part written reads the page around the parts again.
  const [round, setRound] = useState(0);
  const [pageRound, setPageRound] = useState(0);
  const [dialog, setDialog] = useState<
    | { kind: "collect" }
    | { kind: "invoice" }
    | { kind: "waiting" }
    | { kind: "delivery"; delivery: Delivery }
    | { kind: "plan" }
    | { kind: "summary" }
    | { kind: "papers" }
    | { kind: "reason"; transition: "reopen" | "cancel" }
    | { kind: "external-send" }
    | { kind: "warranty" }
    | { kind: "external-return"; job: External }
    | { kind: "message" }
    | null
  >(null);
  const [isBusy, setBusy] = useState(false);
  // The photos as the panel last read them, until the page is read again.
  const [hasPairs, setHasPairs] = useState<boolean | null>(null);
  const load = useLoad(async () => {
    const order = await call<Order>("workorder.work-order:get", id);
    const [head, timeline, invoices, type, proformas, papers, pairs, payers] =
      await Promise.all([
        call<Head>("workorder.head", { id }),
        call<{ history: readonly Step[] }>("workorder.timeline", { id }),
        call<Page<Invoice>>("billing.invoice:list", {
          filters: { "work-order": [id] },
          limit: 20,
        }),
        call<{ name: string; flow: string }>(
          "workorder.type:get",
          order.type
        ).catch(() => ({ name: "", flow: "workshop" })),
        call<readonly Proforma[]>("billing.proforma.list", {
          workOrder: id,
        }).catch(() => [] as readonly Proforma[]),
        // A field job's form and an installation's report (the field module's; none without it).
        call<{ fieldForm: boolean; installationReport: boolean }>(
          "field.papers",
          { workOrder: id }
        ).catch(() => ({ fieldForm: false, installationReport: false })),
        call<readonly PhotoPair[]>("attachments.compare", {
          entity: { type: "workorder.work_order", id },
        }).catch(() => [] as readonly PhotoPair[]),
        // Whose part of the job has no invoice yet.
        call<readonly unknown[]>("billing.invoice.payers", {
          workOrder: id,
        }).catch(() => [] as readonly unknown[]),
      ]);
    // The program's own intake fields (a phone's screen lock), shown on Özet.
    const fields =
      (profile.intake?.fields ?? []).length === 0
        ? {}
        : await call<Readonly<Record<string, string>>>("workorder.fields.get", {
            workOrder: id,
          });
    // The customer's Güncel borç (ORTAK §17): the side card's and the collection's.
    const account =
      head.customer.id === ""
        ? null
        : await call<AccountStateRow>("billing.account.state", {
            account: head.customer.id,
          }).catch(() => null);
    return {
      order,
      head,
      timeline,
      invoices: invoices.rows,
      type,
      account,
      proformas,
      papers,
      isCompared: isCompared(pairs),
      isUninvoiced: payers.length > 0,
      fields,
      // The moment the page was read: a planned start after it is still ahead.
      readAt: Date.now(),
    };
  }, [id, round, pageRound]);
  const reload = (): void => {
    setDialog(null);
    setRound((value) => value + 1);
  };
  const work = useJobWork(id, round, () => setPageRound((value) => value + 1));
  const data = load.data;
  const order = data?.order ?? null;
  const { parts, services } = work;
  const hasWork =
    parts.length > 0 || services.length > 0 || work.labour !== undefined;
  const isField = data?.type.flow === "field";
  // Who pays is not the customer: a warranty, a contract, a free return.
  const free = FREE.includes(order?.coverage_type ?? "")
    ? (COVERAGE_TYPE_OPTIONS.find((each) => each.value === order?.coverage_type)
        ?.label ?? null)
    : null;
  const isFree = free !== null;
  const isOver = order !== null && OVER.includes(order.status);
  // An earlier version's job whose work ended: handed over as it is, changed once opened again.
  const isReady = order?.status === "completed";
  const issued = (data?.invoices ?? []).filter(isIssued);
  // What a cancelled job would leave standing (`rejected` is no longer valid by itself).
  const standing = issued.filter(({ status }) => status !== "rejected");
  // A cancelled invoice stays in the list; its part can be invoiced again.
  const listed = (data?.invoices ?? []).filter(
    ({ status }) => status !== "draft"
  );
  const proformas = data?.proformas ?? [];

  /** A step of the flow; a refusal is said, the page is read again either way. */
  const transit = async (
    transition: string,
    reason?: string,
    more: { readonly cancelInvoices?: boolean } = {}
  ): Promise<void> => {
    if (order === null) return;
    setBusy(true);
    try {
      const done = await call<{ warnings?: { message: string }[] }>(
        "workorder.transition",
        {
          id: order.id,
          version: order.version,
          transition,
          ...(reason === undefined ? {} : { reason }),
          ...more,
        }
      );
      for (const warning of done.warnings ?? []) toast.warning(warning.message);
    } catch (error) {
      toast.error(sayError(error));
    }
    setBusy(false);
    reload();
  };

  /**
   * Whether everything typed on the page is saved: a field left by the press on a button is still
   * on its way. What was refused is said and nothing is opened.
   */
  const isSaved = async (): Promise<boolean> => {
    const problem = await work.settled();
    if (problem !== null) toast.error(problem);
    return problem === null;
  };
  /** Every paper opened from the page: of the job as it is saved. */
  const openPaper = async (item: OutputItem): Promise<boolean> =>
    (await isSaved()) && service.open([item]);
  const print = async (item: OutputItem): Promise<void> => {
    await openPaper(item);
  };
  /** A window that says what the job comes to, or writes of it: once it is saved. */
  const openSaved = async (
    kind: "collect" | "invoice" | "message"
  ): Promise<void> => {
    if (await isSaved()) setDialog({ kind });
  };

  /** Proforma hazırla (ux/oto-servis.md 1.2): made of the lines now, printed, listed on its tab. */
  const [undrawn, setUndrawn] = useState<readonly string[] | null>(null);
  const proforma = async (): Promise<boolean> => {
    if (order === null || !(await isSaved())) return false;
    let isOpen = false;
    try {
      // Made but not drawn: the next press draws the same one, not a second proforma.
      const made =
        undrawn ??
        (await call<string[]>("billing.proforma.fromWorkOrder", {
          workOrder: order.id,
        }));
      isOpen = await service.open(
        made.map((record) => ({ output: "proforma", record }))
      );
      setUndrawn(isOpen ? null : made);
    } catch (error) {
      toast.error(sayError(error));
    }
    setRound((value) => value + 1);
    return isOpen;
  };

  /** Parça bekliyor: the mark on the job, put and taken by the same button. */
  const setWaiting = async (waiting: boolean): Promise<boolean> => {
    try {
      await call("workorder.partsWaiting.set", { workOrder: id, waiting });
      reload();
      return true;
    } catch (cause) {
      toast.error(sayError(cause));
      return false;
    }
  };

  /** Teslim et: the window once everything typed on the page is saved. */
  const openDelivery = async (): Promise<void> => {
    setBusy(true);
    try {
      if (await isSaved()) {
        const delivery = await call<Delivery>("workorder.delivery", {
          workOrder: id,
        });
        setDialog({ kind: "delivery", delivery });
      }
    } catch (cause) {
      toast.error(sayError(cause));
    }
    setBusy(false);
  };

  const isMaintenance = useIsMaintenanceType(order?.type ?? null);
  const printCard = usePrintCard();

  const nextStep = ((): RecordNextStep | undefined => {
    if (order === null) return undefined;
    const step = (
      label: string,
      onClick: RecordNextStep["onClick"]
    ): RecordNextStep => ({
      label,
      onClick,
      isLoading: isBusy,
    });
    switch (order.status) {
      case "open":
      case "in_progress":
      case "completed":
        return step(
          isField ? "İşi bitir" : "Teslim et",
          () => void openDelivery()
        );
      case "awaiting_parts":
        return step(isField ? "İşi bitir" : "Teslim et", () =>
          setDialog({ kind: "waiting" })
        );
      // S37: the device comes back with its return and its day.
      case "at_external_service":
        return step("Dış servisten döndü", () => void bringBack());
      case "delivered":
      case "closed":
        // Of what this job left unpaid; another debt of the customer's is in Diğer işlemler.
        return (work.data?.due ?? 0) > 0
          ? step("Tahsil et", () => void openSaved("collect"))
          : undefined;
      default:
        return undefined;
    }
  })();

  /** Ücretliye çevir: the job is paid by its customer again. */
  const toPaid = async (): Promise<void> => {
    if (order === null) return;
    try {
      await call("warranty.coverage.set", {
        workOrder: order.id,
        version: order.version,
        brand: null,
      });
      toast.success("Ücretli iş olarak işaretlendi.");
      reload();
    } catch (cause) {
      toast.error(sayError(cause));
    }
  };

  /** The job of a device out at an external service, for its return. */
  const bringBack = async (): Promise<void> => {
    try {
      const out = await call<{ rows: readonly External[] }>(
        "workorder.external.list",
        { tab: "sent", workOrder: id }
      );
      const job = out.rows[0];
      if (job !== undefined) setDialog({ kind: "external-return", job });
    } catch (cause) {
      toast.error(sayError(cause));
    }
  };

  const head = data?.head ?? null;
  const objectName =
    head?.vehicle === null || head?.vehicle === undefined
      ? (head?.object?.name ?? "")
      : [head.vehicle.make, head.vehicle.model, head.vehicle.year]
          .filter(Boolean)
          .join(" ");
  // "WhatsApp'ı metinle aç" (ORTAK §13): the appointment's texts while the job is planned ahead. No
  // payment reminder.
  const messageValues = {
    iş: order?.code ?? "",
    ...objectValues(head?.object?.code, objectName),
  };
  const isPlannedAhead =
    order !== null &&
    order.planned_start !== null &&
    data !== null &&
    instantOf(order.planned_start) > data.readAt &&
    !isOver &&
    order.status !== "cancelled";
  const messageAsks: readonly MessageAsk[] =
    !isPlannedAhead || head === null || head.customer.id === ""
      ? []
      : (["appointment", "appointmentReminder"] as const).map((kind) => ({
          kind,
          values: {
            ...messageValues,
            ...momentValues(order.planned_start as string),
          },
        }));

  /** A paper of the job opened to be printed. */
  const paper = (output: string, label: string, isOn = true): Paper[] =>
    order === null || !isOn
      ? []
      : [
          {
            id: output,
            label,
            open: () => openPaper({ output, record: order.id }),
          },
        ];
  const isCancelled = order?.status === "cancelled";
  // The intake's slip and label and the delivery's slip are the intake module's: a program without
  // it (kombi) has none.
  const hasIntake = profile.intake !== undefined;
  const maintained =
    isMaintenance && objectIdentity(profile).isVehicle && isOver
      ? (data?.head?.object ?? null)
      : null;
  const papers: readonly Paper[] =
    order === null
      ? []
      : [
          ...paper("intake-receipt", "Kabul fişi", hasIntake),
          ...(hasIntake
            ? [
                {
                  id: "intake-label",
                  label: "Kabul etiketi",
                  open: () =>
                    openPaper({
                      output: "label",
                      record: order.id,
                      params: { kind: "workOrder" },
                    }),
                },
              ]
            : []),
          // A field job: its form while it is to be done, an installation's report once it is.
          ...paper(
            "field-form",
            "Saha formu",
            data?.papers.fieldForm === true && !isOver && !isCancelled
          ),
          // While there is work to offer (ux/oto-servis.md 1.2).
          ...(hasWork && !isOver && !isCancelled
            ? [
                {
                  id: "proforma",
                  label: "Proforma hazırla",
                  open: () => proforma(),
                },
              ]
            : []),
          ...paper("delivery-receipt", "Teslim fişi", hasIntake && isOver),
          ...paper("service-report", "Servis raporu", isOver),
          ...paper(
            "installation-report",
            "Kurulum tutanağı",
            data?.papers.installationReport === true && isOver
          ),
          // ux/oto-servis.md 1.10: a vehicle's periodic maintenance job handed over.
          ...(maintained === null
            ? []
            : [
                {
                  id: "maintenance-card",
                  label: "Bakım kartı",
                  open: () => printCard(maintained.id),
                },
              ]),
          ...paper(
            "comparison",
            "Öncesi ve sonrası",
            (hasPairs ?? data?.isCompared) === true
          ),
        ];

  const actions: RecordAction[] =
    order === null
      ? []
      : [
          // One printout stands beside the next step whatever the job's state, the work order's
          // own; every other paper is under Belgeler.
          ...(["open", "in_progress", "awaiting_parts"].includes(order.status)
            ? [
                {
                  id: "plan",
                  label: "Planla",
                  onSelect: () => setDialog({ kind: "plan" }),
                },
              ]
            : []),
          // A job handed over without its invoice can still have it.
          ...(isOver && !isFree && (data?.isUninvoiced ?? false) && hasWork
            ? [
                {
                  id: "invoice",
                  label: "Fatura kes",
                  onSelect: () => openSaved("invoice"),
                },
              ]
            : []),
          // Tahsil et from the page too (UX.md item 8), while the customer owes.
          ...((data?.account?.balance ?? 0) > 0 &&
          nextStep?.label !== "Tahsil et"
            ? [
                {
                  id: "collect",
                  label: "Tahsil et",
                  onSelect: () => openSaved("collect"),
                },
              ]
            : []),
          ...(!isField && ["open", "in_progress"].includes(order.status)
            ? [
                {
                  id: "external",
                  label: "Dış servise gönder",
                  onSelect: () => setDialog({ kind: "external-send" }),
                },
              ]
            : []),
          {
            id: "print",
            label: `${term("workOrder")} yazdır`,
            onSelect: () => print({ output: "work-order", record: order.id }),
          },
          ...(papers.length === 0
            ? []
            : [
                {
                  id: "papers",
                  label: "Belgeler",
                  onSelect: () => setDialog({ kind: "papers" }),
                },
              ]),
          ...(messageAsks.length === 0
            ? []
            : [
                {
                  id: "message",
                  label: "Müşteriye mesaj yaz",
                  onSelect: () => openSaved("message"),
                },
              ]),
          // Garantili (the warranty module's): while the job is still open.
          ...(has("warranty") &&
          !isOver &&
          !isReady &&
          order.status !== "cancelled"
            ? [
                order.coverage_type === "warranty"
                  ? {
                      id: "paid",
                      label: "Ücretliye çevir",
                      onSelect: () => toPaid(),
                    }
                  : {
                      id: "warranty",
                      label: "Garantili yap",
                      onSelect: () => setDialog({ kind: "warranty" }),
                    },
              ]
            : []),
          ...(isOver || isReady
            ? [
                {
                  id: "reopen",
                  label: "Yeniden aç",
                  onSelect: () =>
                    setDialog({ kind: "reason", transition: "reopen" }),
                },
              ]
            : []),
          ...(isOver || isReady || order.status === "cancelled"
            ? []
            : [
                {
                  id: "cancel",
                  label: `${term("workOrder")} iptal et`,
                  isDanger: true,
                  onSelect: () =>
                    setDialog({ kind: "reason", transition: "cancel" }),
                },
              ]),
        ];

  const title =
    order === null
      ? term("workOrder")
      : [head?.object?.code ?? "", objectName]
          .filter((part) => part !== "")
          .join(" · ") || order.code;
  const isCancellingInvoiced =
    dialog?.kind === "reason" &&
    dialog.transition === "cancel" &&
    standing.length > 0;
  // A past day's job entered as handed over takes its lines afterwards, until its invoice.
  const isPastOpen =
    (head?.past?.deliveredOn ?? null) !== null && isOver && issued.length === 0;
  const isLocked =
    order !== null &&
    !isPastOpen &&
    (isOver || isReady || order.status === "cancelled");

  const measurementForms = useMeasurementFormCount(order?.id ?? null);

  const invoiceColumns: DataTableColumn<Invoice>[] = [
    {
      key: "number",
      label: "Fatura no",
      isAlwaysVisible: true,
      render: (row) => row.number ?? "Taslak",
    },
    {
      key: "party",
      label: "Alıcı",
      render: (row) =>
        row.payer === row.account
          ? row.party_name
          : `${row.party_name} (işin ödeyeninden farklı)`,
    },
    {
      key: "status",
      label: "Durum",
      render: (row) => {
        const status =
          row.open_amount > 0 && row.open_amount < row.payable
            ? { label: "Kısmen ödendi", tone: "warning" as const }
            : row.open_amount === 0 && isIssued(row)
              ? { label: "Ödendi", tone: "success" as const }
              : invoiceStatus(row.status);
        return <StatusBadge tone={status.tone}>{status.label}</StatusBadge>;
      },
    },
    {
      key: "payable",
      label: "Tutar",
      isMoney: true,
      readOnly: "final",
      render: (row) => formatMoney(row.payable),
    },
    {
      key: "open",
      label: "Kalan",
      isMoney: true,
      readOnly: "computed",
      render: (row) => formatMoney(row.open_amount),
    },
  ];

  return (
    <>
      <RecordPage
        title={title}
        {...(order === null
          ? {}
          : {
              status: workOrderStatus(
                order.status,
                term,
                isField ? "field" : "workshop"
              ),
            })}
        {...(order === null || head === null
          ? {}
          : {
              meta: (
                <>
                  {title === order.code ? "" : `${order.code} · `}
                  {head.customer.id === "" ? null : (
                    <>
                      <Reference
                        text={head.customer.name}
                        onOpen={open("customer", head.customer.id)}
                      />
                      {" · "}
                    </>
                  )}
                  {`Açılış ${formatDate(order.opened_on)}`}
                  {head.past === null
                    ? ""
                    : ` · ${formatDate(head.past.enteredOn)} tarihinde girildi`}
                  {head.past?.stockMoved === true
                    ? "; sonradan sayım yapıldığı için parçalar stoktan o gün düştü"
                    : ""}
                </>
              ),
              reference: order.code,
            })}
        stages={
          isField
            ? FIELD_STAGES
            : [
                { id: "work", label: term("workOrder.inProgress") },
                WORKSHOP_END,
              ]
        }
        {...(order === null || order.status === "cancelled"
          ? {}
          : { currentStageId: isOver ? "over" : "work" })}
        back={{
          label: term("workOrder.plural"),
          onClick: () => navigation.navigate({ view: "work-orders" }),
        }}
        {...(nextStep === undefined ? {} : { nextStep })}
        actions={actions}
        activeTabId={tab}
        onTabChange={setTab}
        isLoading={load.isLoading && data === null}
        error={load.error}
        onRetry={load.reload}
        testId="work-order"
        tabs={[
          {
            id: "lines",
            label: "İş",
            count: parts.length + services.length,
            frame: "cards",
            content:
              order === null || work.data === null ? null : (
                <WorkOrderLines
                  workOrder={order.id}
                  workDone={order.work_done ?? ""}
                  device={objectName}
                  work={work}
                  isLocked={isLocked}
                  isWaiting={order.status === "awaiting_parts"}
                  // A device that is out at another service waits for its return.
                  {...(isOver ||
                  isReady ||
                  order.status === "at_external_service"
                    ? {}
                    : {
                        onWaiting: async (waiting: boolean) => {
                          await setWaiting(waiting);
                        },
                      })}
                />
              ),
          },
          {
            id: "info",
            label: "Bilgiler",
            frame: "cards",
            content:
              order === null || head === null ? null : (
                <div className="hd-service-info">
                  <div className="hd-service-info__column">
                    <ContentCard
                      title={`${term("object")} ve iş`}
                      {...(order.status === "cancelled"
                        ? {}
                        : {
                            actions: (
                              <Button
                                type="button"
                                variant={UIVariant.SECONDARY}
                                aria-label="Şikâyeti ve tespiti düzenle"
                                onClick={() => setDialog({ kind: "summary" })}
                              >
                                Düzenle
                              </Button>
                            ),
                          })}
                    >
                      <FormGrid>
                        <FormGridItem span={4}>
                          <ReadOnlyValue
                            label={term("object")}
                            value={
                              [head.object?.code, objectName]
                                .filter(Boolean)
                                .join(" · ") || "–"
                            }
                            onOpen={open("object", head.object?.id)}
                          />
                        </FormGridItem>
                        {profile.intake?.isVehicle === true ? (
                          <FormGridItem span={4}>
                            <ReadOnlyValue
                              label="Kilometre"
                              value={meterText(head.meter)}
                            />
                          </FormGridItem>
                        ) : null}
                        <FormGridItem span={4}>
                          <ReadOnlyValue
                            label="İş türü"
                            value={data?.type.name || "–"}
                          />
                        </FormGridItem>
                        <FormGridItem span={4}>
                          <ReadOnlyValue
                            label="Ödeme şekli"
                            value={
                              COVERAGE_TYPE_OPTIONS.find(
                                (each) => each.value === order.coverage_type
                              )?.label ?? "Ücretli"
                            }
                          />
                        </FormGridItem>
                        <FormGridItem span={4}>
                          <ReadOnlyValue
                            label="Plan"
                            value={
                              order.planned_start === null
                                ? "Planlanmadı"
                                : wallText(order.planned_start)
                            }
                          />
                        </FormGridItem>
                        {(profile.intake?.fields ?? []).map((each) => (
                          <FormGridItem key={each.key} span={4}>
                            <ReadOnlyValue
                              label={each.label}
                              value={data?.fields[each.key] ?? "–"}
                            />
                          </FormGridItem>
                        ))}
                        <FormGridItem span={12}>
                          <ReadOnlyValue
                            label="Şikâyet"
                            value={order.complaint ?? "Yazılmadı."}
                          />
                        </FormGridItem>
                        <FormGridItem span={12}>
                          <ReadOnlyValue
                            label="Tespit"
                            value={order.finding ?? "Yazılmadı."}
                          />
                        </FormGridItem>
                        {order.note === null ? null : (
                          <FormGridItem span={12}>
                            <ReadOnlyValue label="İş notu" value={order.note} />
                          </FormGridItem>
                        )}
                        {/* The fault code library on the job (the `faults` module). */}
                        {has("faults") ? (
                          <WorkOrderFault
                            workOrder={order.id}
                            isLocked={order.status === "cancelled"}
                          />
                        ) : null}
                      </FormGrid>
                    </ContentCard>
                    {measurementForms > 0 ? (
                      <MeasurementsTab
                        workOrder={order.id}
                        isLocked={order.status === "cancelled"}
                      />
                    ) : null}
                    {listed.length + proformas.length === 0 ? (
                      <ContentCard title="Fatura ve tahsilat">
                        <p className="hd-service-line__note">
                          {`Henüz fatura yok. ${isField ? "İşi bitir" : "Teslim et"} penceresinde Fatura kes işaretlenince kesilir; öncesinde Proforma hazırla ile teklif verilir.`}
                        </p>
                      </ContentCard>
                    ) : (
                      <>
                        {listed.length === 0 ? null : (
                          <TableCard title="Faturalar">
                            <DataTable<Invoice>
                              label="Faturalar"
                              columns={invoiceColumns}
                              rows={listed}
                              getRowKey={(row) => row.id}
                              onRowActivate={(row) =>
                                navigation.navigate({
                                  view: "invoice",
                                  id: row.id,
                                })
                              }
                            />
                          </TableCard>
                        )}
                        {proformas.length === 0 ? null : (
                          <TableCard
                            title="Proformalar"
                            footer="Proforma fatura değildir ve borç yazmaz; borç işin tutarından doğar."
                          >
                            <DataTable<Proforma>
                              label="Proformalar"
                              rows={proformas}
                              getRowKey={(row) => row.id}
                              // A proforma has no page: its row shows it as it prints.
                              onRowActivate={(row) =>
                                print({
                                  output: "proforma",
                                  record: row.id,
                                })
                              }
                              columns={[
                                {
                                  key: "number",
                                  label: "Proforma no",
                                  isAlwaysVisible: true,
                                  render: (row) => row.number ?? "–",
                                },
                                {
                                  key: "date",
                                  label: "Tarih",
                                  render: (row) => formatDate(row.date),
                                },
                                {
                                  key: "valid",
                                  label: "Geçerlilik",
                                  render: (row) =>
                                    row.validUntil === null
                                      ? "–"
                                      : formatDate(row.validUntil),
                                },
                                {
                                  key: "payable",
                                  label: "Tutar",
                                  isMoney: true,
                                  readOnly: "final",
                                  isAlwaysVisible: true,
                                  render: (row) => formatMoney(row.payable),
                                },
                              ]}
                            />
                          </TableCard>
                        )}
                      </>
                    )}
                  </div>
                  <div className="hd-service-info__column">
                    <PhotosTab
                      workOrder={order.id}
                      bridge={bridge}
                      onChange={(documents) =>
                        setHasPairs(isCompared(pairByAngle(documents)))
                      }
                    />
                    <ContentCard title="Geçmiş">
                      <Timeline
                        label="Geçmiş"
                        events={(data?.timeline.history ?? [])
                          .filter(
                            (step, index) =>
                              index === 0 || step.from !== step.to
                          )
                          .map((step, index) => ({
                            id: `${String(index)}:${step.at}`,
                            title: workOrderStatus(
                              step.to,
                              term,
                              isField ? "field" : "workshop"
                            ).label,
                            time: formatDateTime(step.at),
                            ...(step.reason === null
                              ? {}
                              : { description: step.reason }),
                            status: "done" as const,
                          }))}
                      />
                    </ContentCard>
                  </div>
                </div>
              ),
          },
        ]}
      />
      {order === null ? null : (
        <>
          {dialog?.kind === "collect" && head !== null ? (
            <CollectFor
              target={{ workOrder: order.id }}
              suggested={data?.account?.balance ?? 0}
              title={`Tahsil et · ${head.customer.name}`}
              onClose={() => setDialog(null)}
              onCollected={reload}
            />
          ) : null}
          {dialog?.kind === "invoice" ? (
            <InvoiceDialog
              workOrder={order.id}
              onClose={() => setDialog(null)}
              onIssued={() => {
                setDialog(null);
                setTab("info");
                reload();
              }}
            />
          ) : null}
          {dialog?.kind === "delivery" ? (
            <DeliveryDialog
              workOrder={order.id}
              delivery={dialog.delivery}
              isField={isField}
              free={free}
              isInvoiced={issued.length > 0}
              onClose={() => setDialog(null)}
              onDelivered={reload}
            />
          ) : null}
          {dialog?.kind === "plan" ? (
            <PlanDialog
              workOrder={order.id}
              onClose={() => setDialog(null)}
              onPlanned={reload}
            />
          ) : null}
          {dialog?.kind === "message" && head !== null ? (
            <MessageDialog
              recipient={{
                name: head.customer.name,
                phone: head.customer.phone,
              }}
              asks={messageAsks}
              onClose={() => setDialog(null)}
            />
          ) : null}
          {dialog?.kind === "warranty" ? (
            <WarrantyDialog
              workOrder={order.id}
              version={order.version}
              onClose={() => setDialog(null)}
              onDone={reload}
            />
          ) : null}
          {dialog?.kind === "external-send" ? (
            <ExternalSendDialog
              workOrder={order.id}
              onClose={() => setDialog(null)}
              onSent={reload}
            />
          ) : null}
          {dialog?.kind === "external-return" ? (
            <ExternalReturnDialog
              job={dialog.job}
              onClose={() => setDialog(null)}
              onReturned={reload}
            />
          ) : null}
          <PapersDialog
            isOpen={dialog?.kind === "papers"}
            papers={papers}
            onClose={() => {
              setUndrawn(null);
              setDialog(null);
            }}
          />
          {dialog?.kind === "summary" ? (
            <SummaryDialog
              order={order}
              fields={profile.intake?.fields ?? []}
              values={data?.fields ?? {}}
              onClose={() => setDialog(null)}
              onSaved={reload}
            />
          ) : null}
          <ConfirmDialog
            isOpen={dialog?.kind === "waiting"}
            title={
              isField
                ? "Bu iş parça bekliyor, yine de bitirilsin mi?"
                : "Bu iş parça bekliyor, yine de teslim edilsin mi?"
            }
            description="Parça bekliyor işareti kalkar."
            confirmLabel={isField ? "İşi bitir" : "Teslim et"}
            kind="warning"
            onClose={() => setDialog(null)}
            onConfirm={async () => {
              if (await setWaiting(false)) await openDelivery();
            }}
          />
          {isCancellingInvoiced ? (
            <CancelInvoicedDialog
              title={`${term("workOrder")} iptal edilsin mi?`}
              invoices={standing}
              onClose={() => setDialog(null)}
              onSubmit={(reason, cancelInvoices) =>
                transit("cancel", reason, { cancelInvoices })
              }
            />
          ) : null}
          <PromptDialog
            isOpen={dialog?.kind === "reason" && !isCancellingInvoiced}
            title={
              dialog?.kind === "reason" && dialog.transition === "cancel"
                ? `${term("workOrder")} iptal edilsin mi?`
                : `${term("workOrder")} yeniden açılsın mı?`
            }
            label="Neden"
            submitLabel={
              dialog?.kind === "reason" && dialog.transition === "cancel"
                ? "İptal et"
                : "Yeniden aç"
            }
            cancelLabel="Vazgeç"
            isRequired
            inputMode="multiline"
            {...(dialog?.kind === "reason" &&
            dialog.transition === "reopen" &&
            issued.length > 0
              ? {
                  description: `Bu ${lower("workOrder")} için kesilmiş fatura var. Parçaları, hizmetleri ya da işçiliği değiştirirseniz faturayı iptal edip yeniden kesin.`,
                }
              : {})}
            onClose={() => setDialog(null)}
            onSubmit={async (reason) => {
              if (dialog?.kind === "reason")
                await transit(dialog.transition, reason);
            }}
          />
        </>
      )}
    </>
  );
};

/** Fotoğraflar: a record's photos and files, each under its name and opened from its card. */
const PhotosTab = ({
  workOrder,
  bridge,
  entityType = "workorder.work_order",
  onChange,
  emptyText = "Kabulde ya da işin sonunda çekilen fotoğrafları ve işin belgelerini ekleyin.",
}: {
  /** The record the files are of: a work order, or another (a tyre set) with its type. */
  readonly workOrder: string;
  readonly entityType?: string;
  readonly emptyText?: string;
  readonly onChange?: ComponentProps<typeof AttachmentPanel>["onChange"];
  readonly bridge: {
    readonly invoke: (channel: string, input?: unknown) => Promise<unknown>;
  };
}): ReactElement => {
  const api = useMemo(
    () =>
      createAttachmentClient(
        (method, args) =>
          bridge.invoke("attachments:files", { method, args }) as never
      ),
    [bridge]
  );
  return (
    <ContentCard>
      <AttachmentTextsProvider
        texts={{ panel: { emptyTitle: "Fotoğraf ya da belge yok", emptyText } }}
      >
        <AttachmentPanel
          api={api}
          entity={{ type: entityType, id: workOrder }}
          title="Fotoğraf ve belgeler"
          hasOpenButton
          isAddPrimary={false}
          // A job keeps files: no papers with only a number and days to watch.
          canAddWithoutFile={false}
          {...(onChange === undefined ? {} : { onChange })}
        />
      </AttachmentTextsProvider>
    </ContentCard>
  );
};

export { PhotosTab, WorkOrderPage };
