import {
  ContentCard,
  CustomerSideCard,
  RecordPage,
  TableCard,
  useNavigation,
} from "@handijitcom/app-kit/react";
import {
  COVERAGE_TYPE_OPTIONS,
  invoiceStatus,
  lineApprovalStatus,
  objectIdentity,
  workOrderStatus,
} from "@handijitcom/engine-service-and-work-order";
import {
  Button,
  DataTable,
  EmptyState,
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
  TotalsList,
  UIVariant,
} from "@handijitcom/ui";
import type { DataTableColumn, MenuItem, NextStep } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useEffect, useState } from "react";

import {
  Reference,
  sayError,
  todayIso,
  useLoad,
  useOpen,
  useService,
} from "../kit";
import { LINE_PRICE_LABELS } from "../line-price";
import { MessageDialog, momentValues, objectValues } from "../messages";
import type { MessageAsk } from "../messages";
import type { Page } from "../kit";
import type { ServiceRoute } from "../routes";
import { useIsMaintenanceType, usePrintCard } from "./maintenance";
import { CollectFor } from "./account";
import { WarrantyDialog } from "./brand-claims";
import { ExternalReturnDialog, ExternalSendDialog } from "./external";
import type { External } from "./external";
import { WorkOrderFault } from "./faults";
import { MeasurementsTab, useMeasurementFormCount } from "./measurements";
import type { AccountStateRow } from "./account";
import {
  ApprovalAnswerDialog,
  ApprovalRequestDialog,
  DeliveryDialog,
  LineDialog,
  PlanDialog,
  SummaryDialog,
} from "./work-order-dialogs";
import type { Line, Request } from "./work-order-dialogs";

type Order = {
  readonly id: string;
  readonly version: number;
  readonly code: string;
  readonly status: string;
  readonly type: string;
  readonly complaint: string | null;
  readonly finding: string | null;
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
};

type Totals = {
  readonly net: number;
  readonly vat: number;
  readonly gross: number;
  readonly pendingNet: number;
};

type Invoice = {
  readonly id: string;
  readonly version: number;
  readonly number: string | null;
  readonly status: string;
  readonly payable: number;
  readonly open_amount: number;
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

type Queued = { readonly id: string; readonly status: string };

type Photo = {
  readonly id: string;
  readonly title?: string;
  readonly fileName?: string;
};

/**
 * The record's stages: the shop's day, whatever the sector's own stage names; the first step and
 * the work's in the sector's words (`workOrder.intakeStage`, a call-led program's "Açık";
 * `workOrder.workStage`, a tyre hotel's "Montaj").
 */
const STAGES = [
  { id: "intake", label: "Kabul" },
  { id: "approval", label: "Onay" },
  { id: "repair", label: "Onarım" },
  { id: "ready", label: "Hazır" },
  { id: "delivered", label: "Teslim" },
];
const STAGE_OF: Readonly<Record<string, string>> = {
  open: "intake",
  planned: "intake",
  awaiting_approval: "approval",
  in_progress: "repair",
  awaiting_parts: "repair",
  at_external_service: "repair",
  en_route: "repair",
  completed: "ready",
  delivered: "delivered",
  closed: "delivered",
};

const LINE_KINDS: Readonly<Record<string, string>> = {
  labour: "İşçilik",
  part: "Parça",
  // An older file's Hizmet line reads as İşçilik (ux/oto-servis.md 1.6).
  service: "İşçilik",
  surcharge: "Ek ücret",
  external_service: "Dış servis",
};

/** Lines the customer can still be asked about. */
const isAskable = (line: Line): boolean =>
  line.approvalStatus === "not_required" || line.approvalStatus === "pending";

/** The issued invoices (a draft or a cancelled one is not). */
const isIssued = (invoice: Invoice): boolean =>
  invoice.status !== "draft" && invoice.status !== "cancelled";

/** "48.250 km". */
const meterText = (meter: Head["meter"]): string =>
  meter === null
    ? "–"
    : `${new Intl.NumberFormat("tr-TR").format(meter.value)} ${meter.unit === "hour" ? "saat" : "km"}`;

/**
 * A work order (RecordPage): its header with the stage bar, the one next step its state decides
 * (Kalem ekle → Onaya gönder → Onayı kaydet → Tamamla → Fatura kes → Tahsil et → Teslim et),
 * every other step in ⋯, and its tabs: Özet, Kalemler, Müşteri onayı, Fotoğraflar, Fatura ve
 * tahsilat, Geçmiş.
 */
const WorkOrderPage = ({
  id,
  tab: initialTab,
}: {
  readonly id: string;
  readonly tab?: string;
}): ReactElement => {
  const { call, bridge, term, lower, profile, print, printAll, has } =
    useService();
  // A program without the customer's approval (kombi, lastik oteli) never asks for it: no
  // Onaya gönder, no Müşteri onayı tab, no Onay stage or column.
  const hasApproval = has("approval");
  const navigation = useNavigation<ServiceRoute>();
  const open = useOpen();
  const [tab, setTab] = useState(initialTab ?? "summary");
  const [round, setRound] = useState(0);
  const [dialog, setDialog] = useState<
    | { kind: "line"; line?: Line }
    | { kind: "approval" }
    | { kind: "answer"; request: Request }
    | { kind: "collect" }
    | { kind: "delivery" }
    | { kind: "plan" }
    | { kind: "summary" }
    | { kind: "reason"; transition: "reopen" | "cancel" }
    | { kind: "external-send" }
    | { kind: "warranty" }
    | { kind: "external-return"; job: External }
    | { kind: "message" }
    | null
  >(null);
  const [isBusy, setBusy] = useState(false);
  const load = useLoad(async () => {
    const order = await call<Order>("workorder.work-order:get", id);
    const [head, lines, timeline, invoices, pending, type, proformas, papers] =
      await Promise.all([
        call<Head>("workorder.head", { id }),
        call<{ lines: readonly Line[]; total: Totals }>("workorder.line.list", {
          workOrder: id,
        }),
        call<{ history: readonly Step[] }>("workorder.timeline", { id }),
        call<Page<Invoice>>("billing.invoice:list", {
          filters: { "work-order": [id] },
          limit: 20,
        }).catch(() => ({ rows: [] as Invoice[], total: 0 })),
        hasApproval
          ? call<Page<Queued>>("approval.queue", {
              workOrder: id,
              status: "pending",
              limit: 5,
            }).catch(() => ({ rows: [] as Queued[], total: 0 }))
          : Promise.resolve({ rows: [] as Queued[], total: 0 }),
        call<{ name: string }>("workorder.type:get", order.type).catch(() => ({
          name: "",
        })),
        call<readonly Proforma[]>("billing.proforma.list", {
          workOrder: id,
        }).catch(() => [] as readonly Proforma[]),
        // A field job's form and an installation's report (the field module's; none without it).
        call<{ fieldForm: boolean; installationReport: boolean }>(
          "field.papers",
          { workOrder: id }
        ).catch(() => ({ fieldForm: false, installationReport: false })),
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
      lines,
      timeline,
      invoices: invoices.rows,
      pending: pending.rows,
      type,
      account,
      proformas,
      papers,
      fields,
      // The moment the page was read: a planned start after it is still ahead.
      readAt: Date.now(),
    };
  }, [id, round]);
  const reload = (): void => {
    setDialog(null);
    setRound((value) => value + 1);
  };
  const data = load.data;
  const order = data?.order ?? null;
  const lines = data?.lines.lines ?? [];
  const issued = (data?.invoices ?? []).filter(isIssued);
  const proformas = data?.proformas ?? [];
  const openInvoice = issued.find((invoice) => invoice.open_amount > 0);
  const askable = hasApproval ? lines.filter(isAskable) : [];

  /** A step of the flow; a refusal is said, the page is read again either way. */
  const transit = async (
    transition: string,
    reason?: string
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
        }
      );
      for (const warning of done.warnings ?? []) toast.warning(warning.message);
    } catch (error) {
      toast.error(sayError(error));
    }
    setBusy(false);
    reload();
  };

  const invoice = async (): Promise<void> => {
    if (order === null) return;
    setBusy(true);
    try {
      const drafts = await call<string[]>("billing.invoice.fromWorkOrder", {
        workOrder: order.id,
      });
      const rows = await Promise.all(
        drafts.map((draft) => call<Invoice>("billing.invoice:get", draft))
      );
      const made = await call<{ number: string | null }[]>(
        "billing.invoice.issue",
        {
          invoices: rows.map((row) => ({ id: row.id, version: row.version })),
        }
      );
      toast.success(
        `Fatura kesildi: ${made
          .map((each) => each.number ?? "")
          .filter(Boolean)
          .join(", ")}.`
      );
    } catch (error) {
      toast.error(sayError(error));
    }
    setBusy(false);
    setTab("billing");
    reload();
  };

  /** Proforma yazdır (ux/oto-servis.md 1.2): made of the lines now, printed, listed on its tab. */
  const proforma = async (): Promise<void> => {
    if (order === null) return;
    try {
      const made = await call<string[]>("billing.proforma.fromWorkOrder", {
        workOrder: order.id,
      });
      await printAll(made.map((record) => ({ output: "proforma", record })));
    } catch (error) {
      toast.error(sayError(error));
    }
    setRound((value) => value + 1);
  };

  const answer = async (): Promise<void> => {
    const first = data?.pending[0];
    if (first === undefined) return;
    try {
      const request = await call<Request>("approval.get", { id: first.id });
      setDialog({ kind: "answer", request });
    } catch (error) {
      toast.error(sayError(error));
    }
  };

  const isMaintenance = useIsMaintenanceType(order?.type ?? null);
  const printCard = usePrintCard();

  const nextStep = ((): NextStep | undefined => {
    if (order === null) return undefined;
    const step = (label: string, onClick: () => void): NextStep => ({
      label,
      onClick,
      isLoading: isBusy,
    });
    switch (order.status) {
      case "open":
      case "planned":
        if (lines.length === 0)
          return step("Kalem ekle", () => setDialog({ kind: "line" }));
        return askable.length > 0
          ? step("Onaya gönder", () => setDialog({ kind: "approval" }))
          : step("İşe başla", () => void transit("start"));
      case "in_progress":
        return step("Tamamla", () => void transit("complete"));
      case "awaiting_approval":
        return step("Onayı kaydet", () => void answer());
      // ux/oto-servis.md 1.7: the user takes the order out of waiting for its parts.
      case "awaiting_parts":
        return step("Parça geldi, devam", () => void transit("resume"));
      // S37: the device comes back with its return (the day, the cost), never by a bare resume.
      case "at_external_service":
        return step("Dış servisten döndü", () => void bringBack());
      case "completed":
        if (issued.length === 0)
          return step("Fatura kes", () => void invoice());
        // The delivery asks for what is unpaid (ORTAK §17): it collects or leaves it on credit.
        return step("Teslim et", () => setDialog({ kind: "delivery" }));
      case "delivered":
        if (openInvoice !== undefined)
          return step("Tahsil et", () => setDialog({ kind: "collect" }));
        return step("İşi kapat", () => void transit("close"));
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
      if (job === undefined) {
        // An older file's order sent out before the dispatch existed: it goes on as before.
        await transit("resume");
        return;
      }
      setDialog({ kind: "external-return", job });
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
  // "WhatsApp'ı metinle aç" (ORTAK §13): the ready texts that fit the job as it stands, the
  // appointment's while it is planned ahead, Hazır once done, the lines awaiting the customer's
  // answer while asked. No payment reminder.
  const pendingLines = hasApproval
    ? lines.filter((line) => line.approvalStatus === "pending")
    : [];
  const messageValues = {
    iş: order?.code ?? "",
    ...objectValues(head?.object?.code, objectName),
  };
  const isPlannedAhead =
    order !== null &&
    order.planned_start !== null &&
    data !== null &&
    Date.parse(order.planned_start) > data.readAt &&
    !["completed", "delivered", "closed", "cancelled"].includes(order.status);
  const messageAsks: readonly MessageAsk[] =
    order === null || head === null || head.customer.id === ""
      ? []
      : [
          ...(isPlannedAhead
            ? (["appointment", "appointmentReminder"] as const).map((kind) => ({
                kind,
                values: {
                  ...messageValues,
                  ...momentValues(order.planned_start as string),
                },
              }))
            : []),
          ...(order.status === "completed"
            ? [{ kind: "ready" as const, values: messageValues }]
            : []),
          ...(pendingLines.length > 0
            ? [
                {
                  kind: "approval" as const,
                  values: {
                    ...messageValues,
                    kalemler: pendingLines
                      .map(
                        (line) =>
                          `• ${line.description}: ${formatMoney(line.net)}`
                      )
                      .join("\n"),
                    toplam: formatMoney(
                      pendingLines.reduce((sum, line) => sum + line.net, 0)
                    ),
                  },
                },
              ]
            : []),
        ];

  const actions: MenuItem[] =
    order === null
      ? []
      : [
          // The papers of a field job: its form while it is to be done, an installation's
          // report once it is done; first, so they stand visible beside the next step (TASARIM §6).
          ...(data?.papers.fieldForm === true &&
          ["open", "planned", "en_route", "in_progress"].includes(order.status)
            ? [
                {
                  id: "field-form",
                  label: "Saha formu yazdır",
                  onSelect: () =>
                    void print({ output: "field-form", record: order.id }),
                },
              ]
            : []),
          ...(data?.papers.installationReport === true &&
          ["completed", "delivered", "closed"].includes(order.status)
            ? [
                {
                  id: "installation-report",
                  label: "Kurulum tutanağı yazdır",
                  onSelect: () =>
                    void print({
                      output: "installation-report",
                      record: order.id,
                    }),
                },
              ]
            : []),
          // ux/oto-servis.md 1.10: after a vehicle's periodic maintenance job is handed over, its
          // card is offered first, so it stands visible beside the next step (TASARIM §6); a
          // device has no maintenance card.
          ...(isMaintenance &&
          objectIdentity(profile).isVehicle &&
          ["delivered", "closed"].includes(order.status) &&
          data?.head?.object !== null &&
          data?.head?.object !== undefined
            ? [
                {
                  id: "maintenance-card",
                  label: "Bakım kartı yazdır",
                  onSelect: () =>
                    void printCard((data.head.object as { id: string }).id),
                },
              ]
            : []),
          ...(order.status === "open" || order.status === "planned"
            ? [
                {
                  id: "plan",
                  label: "Planla",
                  onSelect: () => setDialog({ kind: "plan" }),
                },
                ...(lines.length > 0 && askable.length > 0
                  ? [
                      {
                        id: "start",
                        label: "İşe başla",
                        onSelect: () => void transit("start"),
                      },
                    ]
                  : []),
              ]
            : []),
          // ORTAK §17: the work is owed with or without its invoice; a done job is handed over
          // before its invoice too (the delivery asks for what is unpaid).
          ...(order.status === "completed" && issued.length === 0
            ? [
                {
                  id: "deliver",
                  label: "Teslim et",
                  onSelect: () => setDialog({ kind: "delivery" }),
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
                  onSelect: () => setDialog({ kind: "collect" }),
                },
              ]
            : []),
          ...(order.status === "in_progress"
            ? [
                {
                  id: "parts",
                  label: "Parça bekliyor",
                  onSelect: () => void transit("await_parts"),
                },
                ...(askable.length > 0
                  ? [
                      {
                        id: "approval",
                        label: "Onaya gönder",
                        onSelect: () => setDialog({ kind: "approval" }),
                      },
                    ]
                  : []),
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
            onSelect: () =>
              void print({ output: "work-order", record: order.id }),
          },
          // Visible beside the work order's own printout (ux/oto-servis.md 1.2; TASARIM §6 keeps
          // two prints in view, the first two of this list): while there is work to offer.
          ...(lines.length > 0 &&
          !["closed", "cancelled"].includes(order.status)
            ? [
                {
                  id: "proforma",
                  label: "Proforma yazdır",
                  onSelect: () => void proforma(),
                },
              ]
            : []),
          {
            id: "comparison",
            label: "Öncesi ve sonrası yazdır",
            onSelect: () =>
              void print({ output: "comparison", record: order.id }),
          },
          {
            id: "intake-receipt",
            label: "Kabul fişini yazdır",
            onSelect: () =>
              void print({ output: "intake-receipt", record: order.id }),
          },
          ...(["completed", "delivered", "closed"].includes(order.status)
            ? [
                {
                  id: "report",
                  label: "Servis raporunu yazdır",
                  onSelect: () =>
                    void print({ output: "service-report", record: order.id }),
                },
              ]
            : []),
          ...(["delivered", "closed"].includes(order.status)
            ? [
                {
                  id: "delivery-receipt",
                  label: "Teslim fişini yazdır",
                  onSelect: () =>
                    void print({
                      output: "delivery-receipt",
                      record: order.id,
                    }),
                },
              ]
            : []),
          ...(messageAsks.length === 0
            ? []
            : [
                {
                  id: "message",
                  label: "Müşteriye mesaj yaz",
                  onSelect: () => setDialog({ kind: "message" }),
                },
              ]),
          // Garantili (the warranty module's): while the job is still open.
          ...(has("warranty") &&
          !["completed", "delivered", "closed", "cancelled"].includes(
            order.status
          )
            ? [
                order.coverage_type === "warranty"
                  ? {
                      id: "paid",
                      label: "Ücretliye çevir",
                      onSelect: () => void toPaid(),
                    }
                  : {
                      id: "warranty",
                      label: "Garantili yap",
                      onSelect: () => setDialog({ kind: "warranty" }),
                    },
              ]
            : []),
          ...(["completed", "delivered", "closed"].includes(order.status)
            ? [
                {
                  id: "reopen",
                  label: "Yeniden aç",
                  onSelect: () =>
                    setDialog({ kind: "reason", transition: "reopen" }),
                },
              ]
            : []),
          ...(["completed", "delivered", "closed", "cancelled"].includes(
            order.status
          )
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
      : [order.code, head?.object?.code ?? "", objectName]
          .filter((part) => part !== "")
          .join(" · ");
  const isLocked =
    order !== null &&
    ["completed", "delivered", "closed", "cancelled"].includes(order.status);

  const measurementForms = useMeasurementFormCount(order?.id ?? null);

  const lineColumns: DataTableColumn<Line>[] = [
    {
      key: "kind",
      label: "Tür",
      render: (line) => LINE_KINDS[line.kind] ?? "Kalem",
    },
    {
      key: "description",
      label: "Açıklama",
      isAlwaysVisible: true,
      // A part's name opens its page (TASARIM §6); the row itself opens the line.
      render: (line) => (
        <Reference
          text={line.description}
          onOpen={open("part", line.kind === "part" ? line.productId : null)}
        />
      ),
    },
    ...(hasApproval
      ? [
          {
            key: "approval",
            label: "Onay",
            render: (line: Line) => {
              const status = lineApprovalStatus(line.approvalStatus);
              return (
                <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
              );
            },
          },
        ]
      : []),
    {
      key: "net",
      label: LINE_PRICE_LABELS.amount,
      isMoney: true,
      isAlwaysVisible: true,
      render: (line) => formatMoney(line.net),
    },
  ];
  const invoiceColumns: DataTableColumn<Invoice>[] = [
    {
      key: "number",
      label: "Fatura no",
      isAlwaysVisible: true,
      render: (row) => row.number ?? "Taslak",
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
      render: (row) => formatMoney(row.payable),
    },
    {
      key: "open",
      label: "Kalan",
      isMoney: true,
      render: (row) => formatMoney(row.open_amount),
    },
  ];

  return (
    <>
      <RecordPage
        title={title}
        {...(order === null
          ? {}
          : { status: workOrderStatus(order.status, term) })}
        {...(order === null || head === null
          ? {}
          : {
              // The customer and the vehicle are Özet's links (TASARIM §6), not repeated as plain
              // text.
              meta: [
                `Açılış ${formatDate(order.opened_on)}`,
                formatMoney(data?.lines.total.gross ?? 0),
              ]
                .filter(Boolean)
                .join(" · "),
            })}
        stages={STAGES.filter(
          (stage) => hasApproval || stage.id !== "approval"
        ).map((stage) =>
          stage.id === "repair"
            ? { ...stage, label: term("workOrder.workStage") }
            : stage.id === "intake"
              ? { ...stage, label: term("workOrder.intakeStage") }
              : stage
        )}
        {...(order === null || STAGE_OF[order.status] === undefined
          ? {}
          : { currentStageId: STAGE_OF[order.status] as string })}
        back={{
          label: term("workOrder.plural"),
          onClick: () => navigation.navigate({ view: "work-orders" }),
        }}
        {...(nextStep === undefined ? {} : { nextStep })}
        actions={actions}
        {...(head === null || head.customer.id === ""
          ? {}
          : {
              // UX.md item 8: the customer beside the work, the debt and the way to them.
              side: (
                <CustomerSideCard
                  name={head.customer.name}
                  onOpen={() =>
                    navigation.navigate({
                      view: "customer",
                      id: head.customer.id,
                    })
                  }
                  phone={head.customer.phone}
                  balance={{
                    balance: data?.account?.balance ?? 0,
                    dueDate: data?.account?.dueDate ?? null,
                    today: todayIso(),
                  }}
                  references={
                    head.object === null
                      ? []
                      : [
                          {
                            label: term("object"),
                            value: [head.object.code, objectName]
                              .filter(Boolean)
                              .join(" · "),
                            onOpen: () =>
                              navigation.navigate({
                                view: "object",
                                id: (head.object as { id: string }).id,
                              }),
                          },
                        ]
                  }
                  onCollect={() => setDialog({ kind: "collect" })}
                  testId="work-order-customer"
                />
              ),
            })}
        activeTabId={tab}
        onTabChange={setTab}
        isLoading={load.isLoading && data === null}
        error={load.error}
        onRetry={load.reload}
        testId="work-order"
        tabs={[
          {
            id: "summary",
            label: "Özet",
            content:
              order === null || head === null ? null : (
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
                          : formatDateTime(order.planned_start)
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
                  <FormGridItem span={12}>
                    <ReadOnlyValue
                      label="Yapılan işlem"
                      value={order.work_done ?? "Yazılmadı."}
                    />
                  </FormGridItem>
                  {order.status === "cancelled" ? null : (
                    <FormGridItem span={12}>
                      <Button
                        variant={UIVariant.SECONDARY}
                        onClick={() => setDialog({ kind: "summary" })}
                      >
                        Şikâyeti ve yapılanı düzenle
                      </Button>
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
              ),
          },
          {
            id: "lines",
            label: "Kalemler",
            count: lines.length,
            frame: "cards",
            content: (
              <TableCard
                {...(isLocked
                  ? {}
                  : {
                      toolbar: (
                        <div className="hd-service-actions">
                          <Button
                            variant={UIVariant.SECONDARY}
                            onClick={() => setDialog({ kind: "line" })}
                          >
                            Kalem ekle
                          </Button>
                          {/* ux/oto-servis.md 1.7: the job waits for its parts only by this button */}
                          {order?.status === "in_progress" ? (
                            <Button
                              variant={UIVariant.SECONDARY}
                              onClick={() => void transit("await_parts")}
                            >
                              Parça bekliyor
                            </Button>
                          ) : null}
                        </div>
                      ),
                    })}
                totals={
                  <TotalsList
                    items={[
                      {
                        term: "Ara toplam",
                        description: formatMoney(data?.lines.total.net ?? 0),
                      },
                      {
                        term: "KDV",
                        description: formatMoney(data?.lines.total.vat ?? 0),
                      },
                      {
                        term: "Genel toplam",
                        description: formatMoney(data?.lines.total.gross ?? 0),
                      },
                      ...((data?.lines.total.pendingNet ?? 0) > 0
                        ? [
                            {
                              term: "Onay bekleyen (toplama girmez)",
                              description: formatMoney(
                                data?.lines.total.pendingNet ?? 0
                              ),
                            },
                          ]
                        : []),
                    ]}
                  />
                }
              >
                <DataTable<Line>
                  label="Kalemler"
                  columns={lineColumns}
                  rows={lines}
                  getRowKey={(line) => line.id}
                  {...(isLocked
                    ? {}
                    : {
                        onRowActivate: (line: Line) =>
                          setDialog({ kind: "line", line }),
                      })}
                  emptyMessage={`Henüz kalem yok. İşçilik ve parçaları Kalem ekle ile yazın.`}
                />
              </TableCard>
            ),
          },
          ...(hasApproval
            ? [
                {
                  id: "approval",
                  label: "Müşteri onayı",
                  content: (
                    <ApprovalTab
                      lines={lines}
                      pending={(data?.pending.length ?? 0) > 0}
                      onAnswer={() => void answer()}
                      onPrint={() => {
                        const request = data?.pending[0];
                        if (request !== undefined)
                          void print({
                            output: "approval-list",
                            record: request.id,
                          });
                      }}
                    />
                  ),
                },
              ]
            : []),
          // The measurement forms of the job's object type (a kombi's combustion, a klima's).
          ...(order !== null && measurementForms > 0
            ? [
                {
                  id: "measurements",
                  label: "Ölçümler",
                  frame: "cards" as const,
                  content: (
                    <MeasurementsTab
                      workOrder={order.id}
                      isLocked={order.status === "cancelled"}
                    />
                  ),
                },
              ]
            : []),
          {
            id: "photos",
            label: "Fotoğraflar",
            content:
              order === null ? null : (
                <PhotosTab workOrder={order.id} bridge={bridge} />
              ),
          },
          {
            id: "billing",
            label: "Fatura ve tahsilat",
            count: issued.length + proformas.length,
            frame:
              issued.length + proformas.length === 0
                ? ("card" as const)
                : ("cards" as const),
            content:
              issued.length + proformas.length === 0 ? (
                <EmptyState
                  title="Henüz fatura yok."
                  description={`${term("workOrder")} tamamlanınca Fatura kes ile kesilir; öncesinde Proforma yazdır ile teklif verilir.`}
                />
              ) : (
                <>
                  {issued.length === 0 ? null : (
                    <TableCard title="Faturalar">
                      <DataTable<Invoice>
                        label="Faturalar"
                        columns={invoiceColumns}
                        rows={issued}
                        getRowKey={(row) => row.id}
                        onRowActivate={(row) =>
                          navigation.navigate({ view: "invoice", id: row.id })
                        }
                      />
                    </TableCard>
                  )}
                  {proformas.length === 0 ? null : (
                    <TableCard
                      title="Proformalar"
                      footer="Proforma fatura değildir ve borç yazmaz; borç işin kalemlerinden doğar."
                    >
                      <DataTable<Proforma>
                        label="Proformalar"
                        rows={proformas}
                        getRowKey={(row) => row.id}
                        // A proforma has no page: its row shows it as it prints.
                        onRowActivate={(row) =>
                          void print({ output: "proforma", record: row.id })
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
                            label: "Tutar (KDV dahil)",
                            isMoney: true,
                            isAlwaysVisible: true,
                            render: (row) => formatMoney(row.payable),
                          },
                        ]}
                      />
                    </TableCard>
                  )}
                </>
              ),
          },
          {
            id: "history",
            label: "Geçmiş",
            content: (
              <Timeline
                label="Geçmiş"
                events={(data?.timeline.history ?? [])
                  .filter((step, index) => index === 0 || step.from !== step.to)
                  .map((step, index) => ({
                    id: `${String(index)}:${step.at}`,
                    title: workOrderStatus(step.to, term).label,
                    time: formatDateTime(step.at),
                    ...(step.reason === null
                      ? {}
                      : { description: step.reason }),
                    status: "done" as const,
                  }))}
              />
            ),
          },
        ]}
      />
      {order === null ? null : (
        <>
          {dialog?.kind === "line" ? (
            <LineDialog
              workOrder={order.id}
              {...(objectName === "" ? {} : { device: objectName })}
              {...(dialog.line === undefined ? {} : { line: dialog.line })}
              onClose={() => setDialog(null)}
              onSaved={() => {
                setTab("lines");
                reload();
              }}
            />
          ) : null}
          {dialog?.kind === "approval" ? (
            <ApprovalRequestDialog
              workOrder={order.id}
              lines={askable}
              isOpenOrder={
                order.status === "open" || order.status === "planned"
              }
              version={order.version}
              onClose={() => setDialog(null)}
              onSent={reload}
            />
          ) : null}
          {dialog?.kind === "answer" ? (
            <ApprovalAnswerDialog
              request={dialog.request}
              customer={head?.customer.name ?? ""}
              onClose={() => setDialog(null)}
              onSaved={reload}
            />
          ) : null}
          {dialog?.kind === "collect" && head !== null ? (
            <CollectFor
              target={{ workOrder: order.id }}
              suggested={data?.account?.balance ?? 0}
              title={`Tahsil et · ${head.customer.name}`}
              onClose={() => setDialog(null)}
              onCollected={reload}
            />
          ) : null}
          {dialog?.kind === "delivery" ? (
            <DeliveryDialog
              workOrder={order.id}
              version={order.version}
              code={order.code}
              customer={head?.customer.name ?? ""}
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
          {dialog?.kind === "summary" ? (
            <SummaryDialog
              order={order}
              fields={profile.intake?.fields ?? []}
              values={data?.fields ?? {}}
              onClose={() => setDialog(null)}
              onSaved={reload}
            />
          ) : null}
          <PromptDialog
            isOpen={dialog?.kind === "reason"}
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
                  description: `Bu ${lower("workOrder")} için kesilmiş fatura var. Kalemleri değiştirirseniz farkı iade ya da fark faturasıyla kapatın.`,
                }
              : {})}
            onClose={() => setDialog(null)}
            onSubmit={(reason) => {
              if (dialog?.kind === "reason")
                void transit(dialog.transition, reason);
            }}
          />
        </>
      )}
    </>
  );
};

/** Müşteri onayı: each line's answer, and the way to record the customer's reply. */
const ApprovalTab = ({
  lines,
  pending,
  onAnswer,
  onPrint,
}: {
  readonly lines: readonly Line[];
  readonly pending: boolean;
  readonly onAnswer: () => void;
  readonly onPrint: () => void;
}): ReactElement => {
  const asked = lines.filter((line) => line.approvalStatus !== "not_required");
  if (asked.length === 0)
    return (
      <EmptyState
        title="Müşteriye henüz sorulmadı."
        description="Kalemleri yazdıktan sonra Onaya gönder ile müşterinin onayını isteyin."
      />
    );
  return (
    <TableCard
      {...(pending
        ? {
            toolbar: (
              <>
                <Button variant={UIVariant.SECONDARY} onClick={onAnswer}>
                  Müşterinin yanıtını gir
                </Button>
                <Button variant={UIVariant.SECONDARY} onClick={onPrint}>
                  Onay listesini yazdır
                </Button>
              </>
            ),
          }
        : {})}
    >
      <DataTable<Line>
        label="Onay durumu"
        rows={asked}
        getRowKey={(line) => line.id}
        columns={[
          {
            key: "description",
            label: "Kalem",
            isAlwaysVisible: true,
            render: (line) => line.description,
          },
          {
            key: "status",
            label: "Yanıt",
            render: (line) => {
              const status = lineApprovalStatus(line.approvalStatus);
              return (
                <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
              );
            },
          },
          {
            key: "net",
            label: "Tutar",
            isMoney: true,
            render: (line) => formatMoney(line.net),
          },
        ]}
      />
    </TableCard>
  );
};

/** Fotoğraflar: the intake's and the job's photos, added from a file. */
const PhotosTab = ({
  workOrder,
  bridge,
  entityType = "workorder.work_order",
  emptyText = "Kabulde ya da işin sonunda çekilen fotoğrafları ekleyin.",
}: {
  /** The record the photos are of: a work order, or another (a tyre set) with its type. */
  readonly workOrder: string;
  readonly entityType?: string;
  readonly emptyText?: string;
  readonly bridge: {
    readonly invoke: (channel: string, input?: unknown) => Promise<unknown>;
  };
}): ReactElement => {
  const { call } = useService();
  const [round, setRound] = useState(0);
  const [images, setImages] = useState<Readonly<Record<string, string>>>({});
  const photos = useLoad(
    () =>
      call<readonly Photo[]>("attachments.list", {
        entity: { type: entityType, id: workOrder },
      }),
    [workOrder, entityType, round]
  );
  useEffect(() => {
    for (const photo of photos.data ?? [])
      void (
        bridge.invoke("attachments:preview", {
          documentId: photo.id,
        }) as Promise<{
          thumbnail: string | null;
          image: string | null;
        }>
      ).then(
        (preview) => {
          const source = preview.thumbnail ?? preview.image;
          if (source !== null)
            setImages((current) => ({ ...current, [photo.id]: source }));
        },
        () => undefined
      );
  }, [photos.data, bridge]);
  const add = async (): Promise<void> => {
    try {
      const added = (await bridge.invoke("attachments:add", {
        entity: { type: entityType, id: workOrder },
        tag: "photo",
      })) as { outcomes: { status: string; message?: string }[] };
      const rejected = added.outcomes.find(
        (each) => each.status === "rejected"
      );
      if (added.outcomes.length === 0) toast.info("Fotoğraf seçilmedi.");
      else if (rejected !== undefined)
        toast.error(rejected.message ?? "Fotoğraf eklenemedi.");
      else toast.success("Fotoğraf eklendi.");
      setRound((value) => value + 1);
    } catch {
      toast.error("Fotoğraf eklenemedi. Dosyayı denetleyip yeniden deneyin.");
    }
  };
  const list = photos.data ?? [];
  return (
    <ContentCard
      actions={
        // Opens the system's file dialog (qa does not drive a native window).
        <Button
          variant={UIVariant.SECONDARY}
          onClick={() => void add()}
          data-qa-native=""
        >
          Fotoğraf ekle
        </Button>
      }
    >
      {list.length === 0 ? (
        <EmptyState title="Fotoğraf yok." description={emptyText} />
      ) : (
        <FormGrid>
          {list.map((photo) => (
            <FormGridItem span={3} key={photo.id}>
              {images[photo.id] === undefined ? (
                <ReadOnlyValue
                  label="Fotoğraf"
                  value={photo.title ?? photo.fileName ?? "Fotoğraf"}
                />
              ) : (
                <img
                  src={images[photo.id]}
                  alt={photo.title ?? photo.fileName ?? "Fotoğraf"}
                  style={{ width: "100%", borderRadius: "var(--hd-radius-md)" }}
                />
              )}
            </FormGridItem>
          ))}
        </FormGrid>
      )}
    </ContentCard>
  );
};

export { PhotosTab, WorkOrderPage };
