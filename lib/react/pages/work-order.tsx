import {
  ContentCard,
  RecordPage,
  TableCard,
  useNavigation,
  WriteButton,
  useTabTitle,
  ReadOnlyProvider,
  useReadOnly,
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
  objectIdentity,
  workOrderStatus,
} from "@handijitcom/engine-service-and-work-order";
import {
  Alert,
  ConfirmDialog,
  DataTable,
  formatDate,
  formatDateTime,
  formatMoney,
  StatusBadge,
  Timeline,
  toast,
  UIVariant,
} from "@handijitcom/ui";
import type { RecordAction, RecordNextStep } from "@handijitcom/app-kit/react";
import type { DataTableColumn } from "@handijitcom/ui";
import type { ComponentProps, ReactElement } from "react";
import { useMemo, useRef, useState } from "react";

import {
  usePageTab,
  instantOf,
  Reference,
  sayError,
  useLoad,
  useOpen,
  useService,
} from "../kit";
import { savedWork } from "../saved-work";
import { MessageDialog, momentValues, objectValues } from "../messages";
import type { MessageAsk } from "../messages";
import type { OutputItem, Page } from "../kit";
import type { ServiceRoute } from "../routes";
import { useIsMaintenanceType, usePrintCard } from "./maintenance";
import { CollectFor } from "./account";
import { WarrantyDialog } from "./brand-claims";
import { ExternalReturnDialog, ExternalSendDialog } from "./external";
import type { External } from "./external";
import type { Fault } from "./faults";
import { invoiceBadge } from "./invoice-badge";
import { InvoiceDialog } from "./invoice-recipients";
import { MeasurementsTab, useMeasurementFormCount } from "./measurements";
import { DeliveryDialog, PlanDialog } from "./work-order-dialogs";
import { phoneText } from "../views";
import { JobEditDialog } from "./job-edit";
import { JobFacts } from "./job-facts";
import type { JobAbout, JobHead, JobOrder } from "./job-facts";
import { JobLabourCard } from "./job-labour";
import {
  CancelJobDialog,
  eDocumentNote,
  RefundDialog,
  RestoreJobDialog,
} from "./job-money-dialogs";
import { JobSum } from "./job-sum";
import { PapersDialog } from "./papers-dialog";
import type { Paper } from "./papers-dialog";
import type { Delivery } from "./work-order-dialogs";
import { JobPartsCard, useJobWork } from "./work-order-lines";

type Order = JobOrder & {
  readonly version: number;
  readonly code: string;
  readonly work_done: string | null;
};

type Head = JobHead & {
  readonly customer: { readonly phone: string | null };
  /** Where the customer is; empty when it is not known. */
  readonly address: string;
  readonly vehicle: {
    readonly make: string;
    readonly model: string;
    readonly year: number | null;
  } | null;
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

/** What was given back of a cancelled job, and what was taken for it with its receipts. */
type JobPayments = {
  readonly refunded: number;
  readonly payments: readonly {
    readonly id: string;
    readonly date: string;
    readonly amount: number;
  }[];
};

/** The delivery's papers by name. */
const PAPER_NAMES: Readonly<Record<string, string>> = {
  "delivery-receipt": "Teslim fişi",
  receipt: "Tahsilat makbuzu",
  invoice: "Fatura",
  "installation-report": "Kurulum tutanağı",
};

/** "Para geri ver", in sight while there is money to give back. */
const refundAction = (onSelect: () => Promise<void>): RecordAction => ({
  id: "refund",
  label: "Para geri ver",
  onSelect,
});

/**
 * A work order (RecordPage): the one step that ends it (Teslim et, "İşi bitir" at the customer's),
 * Düzenle beside it, every other step in Diğer işlemler, and its two tabs: İş, what it was opened
 * with to be read, its parts and its labour typed where they stand, its money beside them; and
 * Bilgiler, what is kept of it (the photos, the invoices, its past).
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
  const [tab, setTab] = usePageTab(
    { view: "work-order", id },
    initialTab === undefined || initialTab === "lines" ? initialTab : "info",
    "lines"
  );
  // `round` reads everything again; a part written reads the page around the parts again.
  const [round, setRound] = useState(0);
  const [pageRound, setPageRound] = useState(0);
  const [dialog, setDialog] = useState<
    | { kind: "edit" }
    | { kind: "collect" }
    | { kind: "invoice" }
    | { kind: "waiting" }
    | { kind: "delivery"; delivery: Delivery }
    | { kind: "plan" }
    | { kind: "papers" }
    | { kind: "delivered"; prints: readonly OutputItem[] }
    | { kind: "cancel" }
    | { kind: "restore" }
    | { kind: "refund" }
    | { kind: "renew" }
    | { kind: "external-send" }
    | { kind: "warranty" }
    | { kind: "return" }
    | { kind: "external-return"; job: External }
    | { kind: "message" }
    | null
  >(null);
  const [isBusy, setBusy] = useState(false);
  // The photos as the panel last read them, until the page is read again.
  const [hasPairs, setHasPairs] = useState<boolean | null>(null);
  const load = useLoad(async () => {
    const order = await call<Order>("workorder.work-order:get", id);
    const [
      head,
      timeline,
      invoices,
      type,
      proformas,
      papers,
      pairs,
      payers,
      types,
      payments,
      { faultCode },
    ] = await Promise.all([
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
      call<Page<{ id: string; name: string }>>("workorder.type:list", {
        limit: 200,
      }),
      call<JobPayments>("workorder.money", { workOrder: id }),
      has("faults")
        ? call<{ faultCode: Fault | null }>("workorder.fault.get", {
            workOrder: id,
          })
        : { faultCode: null },
    ]);
    // An issued invoice that no longer says what the job comes to.
    const oldInvoice =
      OVER.includes(order.status) && invoices.rows.some(isIssued)
        ? (await call<Delivery>("workorder.delivery", { workOrder: id }))
            .oldInvoice
        : null;
    // The program's own intake fields (a phone's screen lock).
    const fields =
      (profile.intake?.fields ?? []).length === 0
        ? {}
        : await call<Readonly<Record<string, string>>>("workorder.fields.get", {
            workOrder: id,
          });
    return {
      order,
      head,
      timeline,
      invoices: invoices.rows,
      type,
      types: types.rows,
      payments,
      oldInvoice,
      proformas,
      papers,
      isCompared: isCompared(pairs),
      isUninvoiced: payers.length > 0,
      fields,
      fault: faultCode,
      // The moment the page was read: a planned start after it is still ahead.
      readAt: Date.now(),
    };
  }, [id, round, pageRound]);
  const reload = (): void => {
    setDialog(null);
    setRound((value) => value + 1);
  };
  const fieldsRef = useRef<HTMLDivElement>(null);
  const work = useJobWork(
    id,
    round,
    () => setPageRound((value) => value + 1),
    fieldsRef
  );
  const data = load.data;
  const order = data?.order ?? null;
  const { parts, services } = work;
  const hasWork =
    parts.length > 0 || services.length > 0 || work.labourLine !== undefined;
  const isField = data?.type.flow === "field";
  // Who pays is not the customer: a warranty, a contract, a free return.
  const free = FREE.includes(order?.coverage_type ?? "")
    ? (COVERAGE_TYPE_OPTIONS.find((each) => each.value === order?.coverage_type)
        ?.label ?? null)
    : null;
  const isFree = free !== null;
  const isOver = order !== null && OVER.includes(order.status);
  const isCancelled = order?.status === "cancelled";
  // An earlier version's job whose work ended: handed over as it is, changed once opened again.
  const isReady = order?.status === "completed";
  const issued = (data?.invoices ?? []).filter(isIssued);
  // A cancelled invoice stays in the list; its part can be invoiced again.
  const listed = (data?.invoices ?? []).filter(
    ({ status }) => status !== "draft"
  );
  const takenBack = listed.flatMap(({ status, number }) =>
    status === "cancelled" && number !== null ? [number] : []
  );
  const proformas = data?.proformas ?? [];

  /** A step of the flow; what is refused is answered in the user's words, the page is read again. */
  const transit = async (
    transition: string,
    more: Readonly<Record<string, unknown>> = {}
  ): Promise<string | null> => {
    setBusy(true);
    try {
      const { version } = await call<Order>("workorder.work-order:get", id);
      await service.ask("workorder.transition", {
        id,
        version,
        transition,
        ...more,
      });
    } catch (error) {
      setBusy(false);
      return sayError(error);
    }
    setBusy(false);
    reload();
    return null;
  };
  /** One pressed on the page itself: a refusal is a notice. */
  const step = async (transition: string): Promise<void> => {
    const problem = await transit(transition);
    if (problem !== null) toast.error(problem);
  };

  /**
   * Whether everything typed on the page is saved: a field left by the press on a button is still
   * on its way. What was refused is said and nothing is opened.
   */
  const isSaved = (): Promise<boolean> => savedWork(work);
  /**
   * The papers of a delivery: the one slip opens by itself; several are listed in one window. A
   * payment's receipt alone opens nothing: the slip says it, Belgeler has it.
   */
  const showPapers = async (prints: readonly OutputItem[]): Promise<void> => {
    const slips = prints.filter(({ output }) => output !== "receipt");
    if (slips.length > 1) setDialog({ kind: "delivered", prints });
    else await service.open(slips);
  };
  /** Every paper opened from the page: of the job as it is saved. */
  const openPaper = async (item: OutputItem): Promise<boolean> =>
    (await isSaved()) && service.open([item]);
  const print = async (item: OutputItem): Promise<void> => {
    await openPaper(item);
  };
  /** A window that says what the job comes to, or writes of it: once it is saved. */
  const openSaved = async (
    kind: "edit" | "collect" | "invoice" | "message" | "cancel" | "refund"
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
    const next = (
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
        return next(
          isField ? "İşi bitir" : "Teslim et",
          () => void openDelivery()
        );
      case "awaiting_parts":
        return next(isField ? "İşi bitir" : "Teslim et", () =>
          setDialog({ kind: "waiting" })
        );
      // S37: the device comes back with its return and its day.
      case "at_external_service":
        return next("Dış servisten döndü", () => void bringBack());
      case "delivered":
      case "closed":
        // Of what this job left unpaid; another debt of the customer's is on their page.
        return (work.data?.money.remaining ?? 0) > 0
          ? next("Tahsil et", () => void openSaved("collect"))
          : undefined;
      case "cancelled":
        return next("İptali geri al", () =>
          (data?.payments.refunded ?? 0) > 0 || takenBack.length > 0
            ? setDialog({ kind: "restore" })
            : void step("restore")
        );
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
                  label: "Teklif (proforma) yazdır",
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
          ...issued.map((invoice) => ({
            id: `invoice:${invoice.id}`,
            label: `Fatura ${invoice.number ?? ""}`,
            open: () => openPaper({ output: "invoice", record: invoice.id }),
          })),
          ...(data?.payments.payments ?? []).map((payment) => ({
            id: `receipt:${payment.id}`,
            label: `Tahsilat makbuzu · ${formatMoney(payment.amount)}`,
            open: () => openPaper({ output: "receipt", record: payment.id }),
          })),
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

  const { received = 0, toReturn = 0 } = work.data?.money ?? {};
  /** Under the amounts: a part of the money before the job is handed over, or what is given back. */
  const moneyAction: RecordAction | null =
    toReturn > 0
      ? refundAction(() => openSaved("refund"))
      : order === null || isCancelled || isOver || isFree
        ? null
        : {
            id: "collect",
            label: "Tahsil et",
            onSelect: () => openSaved("collect"),
          };
  const isLocked = order !== null && (isOver || isReady || isCancelled);
  /** Beside the next step, in sight. */
  const besides: RecordAction[] =
    order === null || isLocked
      ? []
      : [
          {
            id: "edit",
            label: "Düzenle",
            onSelect: () => openSaved("edit"),
          },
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
          // The mark on a job that waits for its part, put and taken by the same step.
          ...(["open", "in_progress", "awaiting_parts"].includes(order.status)
            ? [
                {
                  id: "waiting",
                  label:
                    order.status === "awaiting_parts"
                      ? `${term("part")} geldi`
                      : term("part.waiting"),
                  onSelect: async () => {
                    await setWaiting(order.status !== "awaiting_parts");
                  },
                },
              ]
            : []),
          ...(!isField &&
          ["open", "in_progress", "awaiting_parts"].includes(order.status)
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
                ["warranty", "free_revisit"].includes(order.coverage_type)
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
          // A repair back in its support period, found out after the intake: free from now on.
          ...(profile.qualityClasses === true &&
          order.coverage_type === "paid" &&
          ["open", "in_progress", "awaiting_parts"].includes(order.status)
            ? [
                {
                  id: "return",
                  label: "Garantili dönüş yap",
                  onSelect: () => setDialog({ kind: "return" }),
                },
              ]
            : []),
          ...(isCancelled
            ? []
            : [
                {
                  id: "cancel",
                  label: "İptal et",
                  isDanger: true,
                  onSelect: () => openSaved("cancel"),
                },
              ]),
        ];

  const title =
    order === null
      ? term("workOrder")
      : [head?.object?.code ?? "", objectName]
          .filter((part) => part !== "")
          .join(" · ") || order.code;
  // The open tab has room for the plate and whose it is, not for the model between them.
  useTabTitle(
    order === null
      ? null
      : [head?.object?.code || objectName, head?.customer?.name ?? ""]
          .filter(Boolean)
          .join(" · ") || order.code
  );
  const lockedText = isCancelled
    ? "İptal edildi. Düzeltmek için İptali geri al'a basın."
    : `${isField || !isOver ? "İş bitti" : "Teslim edildi"}. Düzeltmek için Yeniden aç'a basın.`;
  const about: JobAbout | null =
    order === null || head === null || data === null
      ? null
      : {
          order,
          head,
          types: data.types,
          fields: data.fields,
          fault: data.fault,
        };

  const measurementForms = useMeasurementFormCount(order?.id ?? null);

  const invoiceColumns: DataTableColumn<Invoice>[] = [
    {
      key: "number",
      label: "Fatura no",
      isAlwaysVisible: true,
      render: (row) => (
        <Reference
          text={row.number ?? "Taslak"}
          onOpen={open("invoice", row.id)}
        />
      ),
    },
    {
      key: "party",
      label: "Alıcı",
      // A long name gives way to the amounts beside it.
      className: "hd-service-name",
      isWrapped: true,
      render: (row) =>
        row.payer === row.account
          ? row.party_name
          : `${row.party_name} (işin ödeyeninden farklı)`,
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
    {
      key: "status",
      label: "Durum",
      render: (row) => {
        const status = invoiceBadge(row);
        return <StatusBadge tone={status.tone}>{status.label}</StatusBadge>;
      },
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
                  {head.customer.id === "" ? null : (
                    <>
                      <Reference
                        text={head.customer.name}
                        onOpen={open("customer", head.customer.id)}
                      />
                      {" · "}
                      {phoneText(head.customer.phone) === ""
                        ? ""
                        : `${phoneText(head.customer.phone)} · `}
                      {isField && head.address !== ""
                        ? `${head.address} · `
                        : ""}
                    </>
                  )}
                  {head.object === null ? null : (
                    <>
                      {/* Its page opens at what was done to it. */}
                      <Reference
                        text={`${term("object")} geçmişi`}
                        onOpen={open("object", head.object.id)}
                      />
                    </>
                  )}
                  {head.past === null
                    ? ""
                    : ` · ${formatDate(head.past.enteredOn)} tarihinde girildi`}
                  {head.past?.stockMoved === true
                    ? `; sonradan sayım yapıldığı için ${lower("part.plural")} stoktan o gün düştü`
                    : ""}
                </>
              ),
              reference: order.code,
            })}
        back={{
          label: term("workOrder.plural"),
          onClick: () => navigation.navigate({ view: "work-orders" }),
        }}
        {...(nextStep === undefined ? {} : { nextStep })}
        actions={actions}
        secondaryActions={besides}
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
            frame: "cards",
            content:
              order === null || head === null || work.data === null ? null : (
                <>
                  {data?.oldInvoice === null ||
                  data?.oldInvoice === undefined ? null : (
                    <Alert
                      tone="warning"
                      action={
                        <WriteButton
                          type="button"
                          variant={UIVariant.SECONDARY}
                          onClick={() => setDialog({ kind: "renew" })}
                        >
                          Yenisini kes
                        </WriteButton>
                      }
                    >
                      {`Kesilen fatura ${formatMoney(data.oldInvoice.payable)}, iş şimdi ${formatMoney(work.data.amount.gross)}.`}
                    </Alert>
                  )}
                  {/* Corrected in this one way. */}
                  {isOver || isReady ? (
                    <Alert
                      tone="info"
                      action={
                        <WriteButton
                          type="button"
                          variant={UIVariant.SECONDARY}
                          isLoading={isBusy}
                          onClick={() => step("reopen")}
                        >
                          Yeniden aç
                        </WriteButton>
                      }
                    >
                      {lockedText}
                    </Alert>
                  ) : null}
                  {/* Written after its day: the day it closes on was said as it was entered. */}
                  {isLocked ||
                  head.past === null ||
                  head.past.deliveredOn === null ? null : (
                    <Alert tone="info" testId="past-day">
                      {`${isField ? "Tamamlanma" : "Teslim"} tarihi ${formatDate(head.past.deliveredOn)}. ${service.head("part.plural.acc")} ve işçiliği yazın, sonra ${isField ? "İşi bitir'e" : "Teslim et'e"} basın; iş bu tarihle kapanır.`}
                    </Alert>
                  )}
                  <ContentCard>
                    <JobFacts
                      {...(about as JobAbout)}
                      isPlanned={!isOver && !isCancelled}
                    />
                  </ContentCard>
                  <div className="hd-service-work" ref={fieldsRef}>
                    <div className="hd-service-work__main">
                      <JobPartsCard
                        workOrder={order.id}
                        work={work}
                        isLocked={isLocked}
                      />
                      <JobLabourCard
                        workOrder={order.id}
                        workDone={order.work_done ?? ""}
                        device={objectName}
                        work={work}
                        isLocked={isLocked}
                      />
                    </div>
                    <JobSum
                      workOrder={order.id}
                      work={work}
                      isLocked={isLocked}
                      isCancelled={isCancelled}
                      payments={data?.payments.payments ?? []}
                      customer={head.customer.name}
                      onChanged={reload}
                      action={
                        moneyAction === null ? null : (
                          <WriteButton
                            type="button"
                            variant={UIVariant.SECONDARY}
                            onClick={() => moneyAction.onSelect()}
                          >
                            {moneyAction.label}
                          </WriteButton>
                        )
                      }
                    />
                  </div>
                </>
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
                    {measurementForms > 0 ? (
                      <MeasurementsTab
                        workOrder={order.id}
                        isLocked={isLocked}
                      />
                    ) : null}
                    {listed.length + proformas.length === 0 ? (
                      <ContentCard title="Fatura ve tahsilat">
                        <p className="hd-service-line__note">
                          {`Henüz fatura yok. ${isField ? "İşi bitir" : "Teslim et"} penceresinde Fatura kes işaretlenince kesilir; teklif vermek için Diğer işlemler › Belgeler'den Teklif (proforma) yazdır'a basın.`}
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
                      lockedText={isLocked ? lockedText : null}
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
          {dialog?.kind === "edit" && about !== null ? (
            <JobEditDialog
              {...about}
              objectName={objectName}
              received={received}
              onClose={() => setDialog(null)}
              onSaved={reload}
            />
          ) : null}
          {dialog?.kind === "collect" && head !== null ? (
            <CollectFor
              target={{ workOrder: order.id }}
              suggested={work.data?.money.remaining ?? 0}
              title={`Tahsil et · ${head.customer.name}`}
              onClose={() => setDialog(null)}
              onCollected={reload}
            />
          ) : null}
          {dialog?.kind === "invoice" ? (
            <InvoiceDialog
              workOrder={order.id}
              onClose={() => setDialog(null)}
              onIssued={(prints) => {
                reload();
                void service.open(prints);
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
              onDelivered={(prints) => {
                reload();
                void showPapers(prints);
              }}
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
            isOpen={dialog?.kind === "papers" || dialog?.kind === "delivered"}
            papers={
              dialog?.kind === "delivered"
                ? dialog.prints.map((item) => ({
                    id: `${item.output}:${item.record ?? ""}`,
                    label: PAPER_NAMES[item.output] ?? "Belge",
                    open: () => service.open([item]),
                  }))
                : papers
            }
            onClose={() => {
              setUndrawn(null);
              setDialog(null);
            }}
          />
          {dialog?.kind === "cancel" ? (
            <CancelJobDialog
              workOrder={order.id}
              received={received}
              // `rejected` is no longer valid by itself.
              invoices={issued.filter(({ status }) => status !== "rejected")}
              onClose={() => setDialog(null)}
              onDone={reload}
            />
          ) : null}
          {dialog?.kind === "restore" ? (
            <RestoreJobDialog
              refunded={data?.payments.refunded ?? 0}
              invoices={takenBack}
              onClose={() => setDialog(null)}
              onRestore={(money) =>
                transit("restore", money === null ? {} : { money })
              }
            />
          ) : null}
          {dialog?.kind === "refund" ? (
            <RefundDialog
              workOrder={order.id}
              toReturn={toReturn}
              onClose={() => setDialog(null)}
              onDone={reload}
            />
          ) : null}
          <ConfirmDialog
            isOpen={dialog?.kind === "renew"}
            title="Eski fatura iptal edilip yenisi kesilsin mi?"
            description={
              eDocumentNote(issued) ??
              "Yeni fatura işin şimdiki tutarıyla, aynı alıcıya kesilir."
            }
            confirmLabel="Yenisini kes"
            onClose={() => setDialog(null)}
            onConfirm={async () => {
              try {
                const made = await call<readonly string[]>(
                  "workorder.invoice.renew",
                  { workOrder: id }
                );
                reload();
                await service.open(
                  made.map((record) => ({ output: "invoice", record }))
                );
              } catch (cause) {
                toast.error(sayError(cause));
              }
            }}
          />
          <ConfirmDialog
            isOpen={dialog?.kind === "return"}
            title="Garantili dönüş yapılsın mı?"
            description="Müşteriden ücret alınmaz; yazılmış fiyatlar 0 olur."
            confirmLabel="Garantili dönüş yap"
            onClose={() => setDialog(null)}
            onConfirm={async () => {
              if (!(await isSaved())) return;
              try {
                await call("warranty.returnJob.set", { workOrder: order.id });
                toast.success("Garantili dönüş olarak işaretlendi.");
              } catch (cause) {
                toast.error(sayError(cause));
              }
              reload();
            }}
          />
          <ConfirmDialog
            isOpen={dialog?.kind === "waiting"}
            title={
              isField
                ? `Bu iş ${lower("part")} bekliyor, yine de bitirilsin mi?`
                : `Bu iş ${lower("part")} bekliyor, yine de teslim edilsin mi?`
            }
            description={`${term("part.waiting")} işareti kalkar.`}
            confirmLabel={isField ? "İşi bitir" : "Teslim et"}
            kind="warning"
            onClose={() => setDialog(null)}
            onConfirm={async () => {
              if (await setWaiting(false)) await openDelivery();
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
  lockedText = null,
}: {
  /** The record the files are of: a work order, or another (a tyre set) with its type. */
  readonly workOrder: string;
  readonly entityType?: string;
  readonly emptyText?: string;
  /** Why no file is added, changed or taken out now; null while one may be. */
  readonly lockedText?: string | null;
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
  // The license's own words come first.
  const license = useReadOnly();
  const notice =
    license ??
    (lockedText === null ? null : { message: lockedText, tooltip: lockedText });
  return (
    <ContentCard>
      <AttachmentTextsProvider
        texts={{
          panel: {
            emptyTitle: "Fotoğraf ya da belge yok",
            emptyText: lockedText ?? emptyText,
            ...(lockedText === null ? {} : { readOnlyDrop: lockedText }),
          },
        }}
      >
        <ReadOnlyProvider notice={notice}>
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
        </ReadOnlyProvider>
      </AttachmentTextsProvider>
    </ContentCard>
  );
};

export { PhotosTab, WorkOrderPage };
