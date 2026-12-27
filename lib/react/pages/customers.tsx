import {
  AccountState,
  ContentCard,
  formatBalance,
  ListPage,
  RecordPage,
  StatementTable,
  TableCard,
  useAccountStatus,
  useLanding,
  useNavigation,
  WriteButton,
} from "@handijitcom/app-kit/react";
import type {
  ListMoreAction,
  StatementRange,
  StatementRow,
} from "@handijitcom/app-kit/react";
import {
  inSentence,
  intakeOf,
  objectIdentity,
  recallStatus,
  safekeepingStatus,
  searchHintOf,
  workOrderStatus,
} from "@handijitcom/engine-service-and-work-order";
import {
  Button,
  DataTable,
  EmptyState,
  formatDate,
  formatMoney,
  formatPhone,
  FormGrid,
  FormGridItem,
  ReadOnlyValue,
  StatusBadge,
  toast,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { DataTableColumn } from "@handijitcom/ui";
import { dateCell, textCell } from "@handijitcom/ui/table-cells";
import type { ReactElement } from "react";
import { useEffect, useState } from "react";

import {
  Reference,
  sayError,
  sentenceOf,
  todayIso,
  useCellSave,
  useLoad,
  useOpen,
  usePhoneSave,
  useRows,
  useService,
} from "../kit";
import type { Page } from "../kit";
import { MergeDialog, useMergeBack, useDuplicateWarning } from "./duplicates";
import { RemovalDialog } from "./removal";
import { MessageButton, MessageDialog, objectValues } from "../messages";
import { ServiceRecordDialog } from "../record-dialog";
import { panelOf, panelTabs } from "../panels";
import type { PagePanel } from "../panels";
import { FaultCodesSection } from "./faults";
import type { ServiceRoute } from "../routes";
import { SupportPeriodFields } from "./support-period";

/** An object's support period in a list (`warranty.supportPeriod.list`). */
type SupportState = {
  readonly until: string;
  readonly daysLeft: number;
  readonly isActive: boolean;
};
import { listWorkOrders, objectText } from "../views";
import type { ObjectRow, WorkOrderRow } from "../views";
import { CollectFor } from "./account";
import { ContractsTab } from "./contracts";
import { QuotesTab } from "./quotes";
import { DeviceDialog, DeviceFields, useDevice } from "./devices";
import { ObjectMeasurementsTab } from "./measurements";
import type { AccountStateRow } from "./account";
import { BookingDialog, usePrintCard, VehicleMaintenance } from "./maintenance";
import { ReleaseDialog } from "./storage-dialogs";

type Account = {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly phone: string | null;
  readonly email: string | null;
  readonly tax_number: string | null;
  readonly tax_office?: string | null;
  readonly address?: string | null;
  readonly district?: string | null;
  readonly city?: string | null;
  readonly e_invoice?: boolean;
  readonly balance: number | null;
  readonly opening_balance?: number;
};

type Recall = {
  readonly id: string;
  readonly version: number;
  readonly account: string | null;
  readonly object: string | null;
  /** The customer's name, the object's shown code (a plate spaced) and its name. */
  readonly customer: string;
  readonly plate: string;
  readonly object_name: string;
  /** Why it is on the list: `maintenance`, `season` or an earlier version's `deferred` work. */
  readonly reason: string;
  readonly title: string;
  readonly due_on: string | null;
  readonly status: string;
  readonly phone: string | null;
};

/** A device's name typed in a list of objects; a vehicle's belongs to its card. */
const deviceNameCell = (save: ReturnType<typeof useCellSave>) =>
  textCell<ObjectRow>({
    placeholder: "Ad yazın",
    value: (row) => row.name,
    onSave: (row, name) => save(row, { name: name || null }),
  });

/** A row of the statement (`billing.statement`): its document and amounts. */
type StatementLine = {
  readonly id: string;
  readonly date: string;
  readonly document:
    "workOrder" | "invoice" | "collection" | "opening" | "contract";
  readonly documentId: string;
  readonly number: string;
  readonly label: string;
  readonly debit: number;
  readonly credit: number;
  readonly balance: number;
};

/** A row of Borçlular (`billing.debtors`). */
type Debtor = {
  readonly account: string;
  readonly name: string;
  readonly balance: number;
  readonly oldestOpenDate: string | null;
  readonly dueDate: string | null;
  readonly overdueDays: number;
};

const ACCOUNT_FIELDS = ["name", "phone", "email", "tax_number"] as const;
/**
 * Fatura bilgileri (ORTAK §13): what an invoice's e-document needs of the customer, edited in
 * its own dialog (a form of at most seven fields, TASARIM §4).
 */
const INVOICE_FIELDS = [
  "tax_number",
  "tax_office",
  "address",
  "district",
  "city",
  "e_invoice",
] as const;
/** A new customer: "Önceki borcu" too, the account's devir (ORTAK §17). */
const NEW_ACCOUNT_FIELDS = [...ACCOUNT_FIELDS, "opening_balance"] as const;

/**
 * A customer's work orders and a vehicle's: the same columns; on the customer's page the object is
 * a link (TASARIM §6), on the object's own page it is not shown.
 */
const useOrderColumns = (
  of: "customer" | "object"
): DataTableColumn<WorkOrderRow>[] => {
  const { term } = useService();
  const open = useOpen();
  return [
    {
      key: "code",
      label: "No",
      isAlwaysVisible: true,
      render: (row) => row.code,
    },
    ...(of === "customer"
      ? [
          {
            key: "object",
            label: term("object"),
            render: (row: WorkOrderRow) => (
              <Reference
                text={objectText(row)}
                onOpen={open("object", row.objectId)}
              />
            ),
          },
        ]
      : []),
    { key: "date", label: "Tarih", render: (row) => formatDate(row.openedOn) },
    {
      key: "status",
      label: "Durum",
      render: (row) => {
        const status = workOrderStatus(row.status, term);
        return <StatusBadge tone={status.tone}>{status.label}</StatusBadge>;
      },
    },
    {
      key: "total",
      label: "Tutar",
      isMoney: true,
      readOnly: "computed",
      render: (row) => formatMoney(row.total),
    },
  ];
};

/**
 * Müşteriler ve araçlar (ListPage): the customers, their objects and the follow-ups (recalls), one
 * search each; a customer's row opens the customer, an object's the object, a follow-up's its
 * object (else its customer). A follow-up still to call is marked "Aradım" on its row.
 */
const CustomersPage = ({
  tab: initial,
}: {
  readonly tab?: string;
}): ReactElement => {
  const { call, term, lower, profile, print, has } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const land = useLanding<ServiceRoute>();
  const open = useOpen();
  // Every customer is a cari (ORTAK §17): the list has its debtors beside it.
  const ownTabs = profile.customerTabs
    .filter((each) =>
      ["customers", "objects", "recalls", "quotes", "contracts"].includes(each)
    )
    .flatMap((each) => (each === "customers" ? [each, "debtors"] : [each]));
  // The brands of the devices, their warranty and fault codes (TASARIM section 2).
  const panels: readonly PagePanel[] =
    has("faults") || has("warranty")
      ? [{ id: "brands", label: "Markalar", content: <FaultCodesSection /> }]
      : [];
  // The route holds the tab: the page is drawn anew for it once unsaved rules are asked about.
  const tab: string = initial ?? ownTabs[0] ?? "customers";
  // A program without reminders lists the works an earlier version deferred, while there are any.
  const isDeferredOnly = !profile.customerTabs.includes("recalls");
  const panel = panels.find((each) => each.id === tab);
  const [search, setSearch] = useState("");
  const [isAdding, setAdding] = useState(false);
  const warnDuplicate = useDuplicateWarning();
  const [isAddingObject, setAddingObject] = useState(false);
  // A maintenance reminder's "Bakım zamanı" message (WhatsApp'ı metinle aç, ORTAK §13).
  const [writing, setWriting] = useState<Recall | null>(null);
  const [booking, setBooking] = useState<Recall | null>(null);
  const identity = objectIdentity(profile);
  // A program without an intake adds its objects on their own (Yeni cihaz).
  const addsObjects = profile.intake === undefined;
  const [round, setRound] = useState(0);
  const counts = useLoad(async () => {
    const hasContracts = profile.customerTabs.includes("contracts");
    const hasQuotes = profile.customerTabs.includes("quotes");
    const [accounts, objects, recalls, debtors, contracts, quotes] =
      await Promise.all([
        call<Page<unknown>>("party.account:list", { limit: 1 }),
        call<Page<unknown>>("workorder.view.objects", { limit: 1 }),
        (isDeferredOnly
          ? call<Page<unknown>>("workorder.deferred.list", {})
          : call<Page<unknown>>("recall.recall:list", {
              filters: { status: ["listed", "invited"] },
              limit: 1,
            })
        ).catch(() => ({ rows: [], total: 0 })),
        call<Page<unknown>>("billing.debtors", { limit: 1 }).catch(() => ({
          rows: [],
          total: 0,
        })),
        hasContracts
          ? call<{ all: number }>("contract.counts", {}).catch(() => ({
              all: 0,
            }))
          : Promise.resolve({ all: 0 }),
        // Teklifler counts the quotes still open (a draft, given, thought over).
        hasQuotes
          ? call<{ open: number }>("sales.quote.counts", {}).catch(() => ({
              open: 0,
            }))
          : Promise.resolve({ open: 0 }),
      ]);
    return {
      customers: accounts.total,
      debtors: debtors.total,
      objects: objects.total,
      recalls: recalls.total,
      contracts: contracts.all,
      quotes: quotes.open,
    };
  }, [round]);
  const tabs =
    isDeferredOnly && (counts.data?.recalls ?? 0) > 0
      ? [...ownTabs, "recalls"]
      : ownTabs;
  // The last one is closed: its tab goes, the customers are shown.
  const isTabGone =
    isDeferredOnly && tab === "recalls" && counts.data?.recalls === 0;
  useEffect(() => {
    if (isTabGone) land({ view: "customers" }, "replace");
  }, [isTabGone, land]);
  const asked = { search };
  const accounts = useRows<Account>(
    "party.account:list",
    tab === "customers" ? asked : null,
    [round]
  );
  const objects = useRows<ObjectRow>(
    "workorder.view.objects",
    tab === "objects" ? asked : null,
    [round]
  );
  const saveCustomer = useCellSave("party.account", accounts.reload);
  const saveOwner = useCellSave("party.account", objects.reload);
  const saveObject = useCellSave("asset.object", objects.reload);
  // Each object's support period (a phone repair's Cihazlar: "destek süresi").
  const supports = useLoad(
    () =>
      tab === "objects" &&
      profile.qualityClasses === true &&
      (objects.data?.rows.length ?? 0) > 0
        ? call<Readonly<Record<string, SupportState>>>(
            "warranty.supportPeriod.list",
            { objects: (objects.data?.rows ?? []).map((row) => row.id) }
          ).catch(() => ({}) as Readonly<Record<string, SupportState>>)
        : Promise.resolve({} as Readonly<Record<string, SupportState>>),
    [tab, objects.data, profile.qualityClasses]
  );
  const debtors = useRows<Debtor>(
    "billing.debtors",
    tab === "debtors" ? asked : null,
    [round]
  );
  const reminders = useRows<Recall>(
    "recall.recall:list",
    tab === "recalls" && !isDeferredOnly
      ? { filters: { status: ["listed", "invited"] }, ...asked }
      : null,
    [round]
  );
  const deferred = useRows<Recall>(
    "workorder.deferred.list",
    tab === "recalls" && isDeferredOnly ? asked : null,
    [round]
  );
  const recalls = isDeferredOnly ? deferred : reminders;
  const saveRecallPhone = usePhoneSave(recalls.reload);
  const current =
    tab === "customers"
      ? accounts
      : tab === "debtors"
        ? debtors
        : tab === "objects"
          ? objects
          : recalls;
  const rowsCount = current.rows.length;
  const label = (id: string): string =>
    id === "customers"
      ? "Müşteriler"
      : id === "debtors"
        ? "Borçlular"
        : id === "objects"
          ? term("object.plural")
          : id === "contracts"
            ? "Sözleşmeler"
            : id === "quotes"
              ? "Teklifler"
              : term("recall.plural");
  const answerDeferred = (
    { id, version }: Recall,
    answer: "called" | "booked" | "dismissed",
    appointment?: string
  ): Promise<unknown> =>
    call("workorder.deferred.answer", { id, version, answer, appointment });
  const markInvited = async (row: Recall): Promise<void> => {
    try {
      await (isDeferredOnly
        ? answerDeferred(row, "called")
        : call("recall.markInvited", { id: row.id, version: row.version }));
      toast.success("Arandı olarak işaretlendi.");
      setRound((value) => value + 1);
    } catch (error) {
      toast.error(sayError(error));
    }
  };
  const dismiss = async (row: Recall): Promise<void> => {
    try {
      await (isDeferredOnly
        ? answerDeferred(row, "dismissed")
        : call("recall.recall:save", {
            id: row.id,
            version: row.version,
            status: "dismissed",
          }));
      toast.success(`${row.title} listeden kaldırıldı.`);
      setRound((value) => value + 1);
    } catch (error) {
      toast.error(sayError(error));
    }
  };
  const moreActions: ListMoreAction[] =
    tab === "recalls" && !isDeferredOnly
      ? [
          {
            id: "call-list",
            label: "Arama listesini yazdır",
            onSelect: () =>
              print({ output: "call-list", record: "all", params: {} }),
          },
          {
            id: "scan",
            label: "Listeyi yenile",
            onSelect: () =>
              call<{ added: number }>("recall.scan", {}).then(
                (done) => {
                  toast.success(
                    `${String(done.added)} yeni ${lower("recall")} listelendi.`
                  );
                  setRound((value) => value + 1);
                },
                (error: unknown) => {
                  toast.error(sayError(error));
                }
              ),
          },
        ]
      : [];
  const title =
    profile.labels?.customers ?? `Müşteriler ve ${lower("object.plural")}`;
  const tabsProp = {
    items: [
      ...tabs.map((id) => ({
        id,
        label: label(id),
        count: (counts.data as Record<string, number> | null)?.[id] ?? null,
      })),
      ...panelTabs(panels),
    ],
    activeId: tab,
    onChange: (id: string) => {
      setSearch("");
      navigation.replace({ view: "customers", tab: id });
    },
  };
  // Teklifler is the sales module's own list under the same title and tabs.
  if (tab === "quotes")
    return (
      <QuotesTab
        title={title}
        tabs={tabsProp}
        onCounted={() => setRound((value) => value + 1)}
      />
    );
  // Sözleşmeler is the contract module's own list under the same title and tabs.
  if (tab === "contracts")
    return (
      <ContractsTab
        title={title}
        tabs={tabsProp}
        onCounted={() => setRound((value) => value + 1)}
      />
    );
  return (
    <>
      <ListPage
        title={title}
        {...(panel === undefined
          ? {
              primaryAction:
                tab === "objects" && addsObjects
                  ? {
                      label: `Yeni ${lower("object")}`,
                      onClick: () => setAddingObject(true),
                    }
                  : { label: "Yeni müşteri", onClick: () => setAdding(true) },
            }
          : {})}
        // A strip of one tab is no choice (TASARIM §3: 2–7 tabs): a profile of customers only
        // shows the list without one.
        {...(tabsProp.items.length < 2 ? {} : { tabs: tabsProp })}
        {...panelOf(panel)}
        search={{
          value: search,
          onChange: setSearch,
          placeholder:
            tab === "objects"
              ? `${sentenceOf(
                  profile.intake === undefined
                    ? inSentence(identity.codeLabel)
                    : searchHintOf(profile.intake)
                )}, müşteri ya da telefon`
              : "Ad ya da telefon",
        }}
        moreActions={moreActions}
        isLoading={current.isLoading}
        {...current.foot}
        error={current.error}
        onRetry={current.reload}
        isEmpty={rowsCount === 0}
        isFiltered={search !== ""}
        onClearFilter={() => setSearch("")}
        empty={
          tab === "debtors"
            ? {
                title: "Borçlu müşteri yok.",
                description: `${sentenceOf(lower("workOrder.dat"))} yazılan tutar müşterinin borcudur; ödenmeyen borçlar burada listelenir.`,
              }
            : tab === "recalls"
              ? {
                  title: "Aranacak kimse yok.",
                  description: `Bakımı yaklaşan ${lower("object.plural")} burada listelenir.`,
                }
              : tab === "objects"
                ? profile.intake === undefined
                  ? {
                      title: `Henüz ${lower("object")} yok.`,
                      description: `Yeni ${lower("object")} ile ilk ${lower("object.acc")} kaydedin.`,
                      action: {
                        label: `Yeni ${lower("object")}`,
                        onClick: () => setAddingObject(true),
                      },
                    }
                  : {
                      title: `Henüz ${lower("object")} yok.`,
                      description: `${profile.intake.title} ile ilk ${lower("object.acc")} kaydedin.`,
                      action: {
                        label: profile.intake.title,
                        onClick: () => navigation.navigate({ view: "intake" }),
                      },
                    }
                : {
                    title: "Henüz müşteri yok.",
                    description:
                      "Yeni müşteri ile ekleyin; kabulde de kaydedilir.",
                    action: {
                      label: "Yeni müşteri",
                      onClick: () => setAdding(true),
                    },
                  }
        }
        testId="customers"
      >
        {tab === "customers" ? (
          <DataTable<Account>
            label="Müşteriler"
            rows={accounts.data?.rows ?? []}
            getRowKey={(row) => row.id}
            onRowActivate={(row) =>
              navigation.navigate({ view: "customer", id: row.id })
            }
            columns={[
              {
                key: "name",
                label: "Ad",
                isAlwaysVisible: true,
                render: (row) => row.name,
              },
              {
                key: "phone",
                label: "Telefon",
                render: (row) =>
                  row.phone === null ? null : formatPhone(row.phone),
                edit: textCell({
                  type: "tel",
                  placeholder: "Telefon ekleyin",
                  value: (row) => row.phone ?? "",
                  onSave: (row, phone) =>
                    saveCustomer(row, { phone: phone || null }),
                }),
              },
              {
                key: "email",
                label: "E-posta",
                render: (row) => row.email,
                edit: textCell({
                  type: "email",
                  placeholder: "E-posta ekleyin",
                  value: (row) => row.email ?? "",
                  onSave: (row, email) =>
                    saveCustomer(row, { email: email || null }),
                }),
              },
              {
                key: "balance",
                label: "Borç",
                // "X TL borçlu", "X TL alacaklı" or "—": the state in words, not a bare amount.
                isNumeric: true,
                readOnly: "computed",
                render: (row) => formatBalance(row.balance ?? 0),
              },
            ]}
          />
        ) : tab === "debtors" ? (
          <DataTable<Debtor>
            label="Borçlular"
            rows={debtors.data?.rows ?? []}
            getRowKey={(row) => row.account}
            onRowActivate={(row) =>
              navigation.navigate({
                view: "customer",
                id: row.account,
                tab: "account",
              })
            }
            columns={[
              {
                key: "name",
                label: "Müşteri",
                isAlwaysVisible: true,
                render: (row) => (
                  <Reference
                    text={row.name}
                    onOpen={open("customer", row.account)}
                  />
                ),
              },
              {
                key: "balance",
                label: "Borç",
                isNumeric: true,
                readOnly: "computed",
                // An overdue debt in the problem colour (ORTAK §17), the rest as words.
                render: (row) =>
                  row.overdueDays > 0 ? (
                    <StatusBadge tone="danger">
                      {formatBalance(row.balance)}
                    </StatusBadge>
                  ) : (
                    formatBalance(row.balance)
                  ),
              },
              {
                key: "oldest",
                label: "En eski açık borç",
                render: (row) =>
                  row.oldestOpenDate === null
                    ? "–"
                    : formatDate(row.oldestOpenDate),
              },
              {
                key: "due",
                label: "Vade",
                render: (row) =>
                  row.dueDate === null ? "–" : formatDate(row.dueDate),
              },
              {
                key: "late",
                label: "Gecikme (gün)",
                isNumeric: true,
                readOnly: "computed",
                render: (row) =>
                  row.overdueDays > 0 ? (
                    <StatusBadge tone="danger">
                      {`${String(row.overdueDays)} gün`}
                    </StatusBadge>
                  ) : (
                    "–"
                  ),
              },
            ]}
          />
        ) : tab === "objects" ? (
          <DataTable<ObjectRow>
            label={term("object.plural")}
            rows={objects.data?.rows ?? []}
            getRowKey={(row) => row.id}
            onRowActivate={(row) =>
              navigation.navigate({ view: "object", id: row.id })
            }
            columns={[
              {
                key: "code",
                label: identity.codeLabel,
                isAlwaysVisible: true,
                render: (row) => row.code,
              },
              {
                key: "name",
                label: intakeNameLabel(identity.isVehicle),
                // A vehicle's make and model are its card's fields, changed on its page.
                ...(identity.isVehicle
                  ? { readOnly: "page" as const }
                  : { edit: deviceNameCell(saveObject) }),
                render: (row) => row.name,
              },
              ...(addsObjects
                ? [
                    {
                      key: "type",
                      label: "Tür",
                      render: (row: ObjectRow) => row.type,
                    },
                    {
                      key: "warranty",
                      label: "Garanti bitişi",
                      render: (row: ObjectRow) =>
                        row.warrantyEndsOn === null
                          ? null
                          : formatDate(row.warrantyEndsOn),
                      edit: dateCell<ObjectRow>({
                        value: (row) => row.warrantyEndsOn,
                        onSave: (row, day) =>
                          saveObject(row, { warranty_ends_on: day }),
                      }),
                    },
                  ]
                : []),
              {
                key: "owner",
                label: "Müşteri",
                render: (row) => (
                  <Reference
                    text={row.owner}
                    onOpen={open("customer", row.ownerId)}
                  />
                ),
              },
              {
                key: "phone",
                label: "Telefon",
                render: (row) =>
                  row.phone === "" ? null : formatPhone(row.phone),
                // The customer's own phone, wherever it is written.
                edit: textCell({
                  type: "tel",
                  placeholder: "Telefon ekleyin",
                  value: (row) => row.phone,
                  canEdit: (row) => row.ownerId !== null,
                  onSave: (row, phone) =>
                    saveOwner(
                      { id: row.ownerId as string, version: row.ownerVersion },
                      { phone: phone || null }
                    ),
                }),
              },
              {
                key: "last",
                label: lastVisitLabel(profile.intake === undefined),
                render: (row) =>
                  row.lastVisit === null ? "–" : formatDate(row.lastVisit),
              },
              ...(profile.qualityClasses === true
                ? [
                    {
                      key: "support",
                      label: "Destek süresi",
                      render: (row: ObjectRow) => {
                        const state = supports.data?.[row.id];
                        return state === undefined ? (
                          "–"
                        ) : (
                          <StatusBadge
                            tone={state.isActive ? "info" : "neutral"}
                          >
                            {state.isActive
                              ? `${String(state.daysLeft)} gün kaldı`
                              : "Bitti"}
                          </StatusBadge>
                        );
                      },
                    },
                  ]
                : []),
            ]}
          />
        ) : (
          <DataTable<Recall>
            label={term("recall.plural")}
            rows={recalls.data?.rows ?? []}
            getRowKey={(row) => row.id}
            onRowActivate={(row) =>
              row.object === null
                ? row.account === null
                  ? undefined
                  : navigation.navigate({ view: "customer", id: row.account })
                : navigation.navigate({ view: "object", id: row.object })
            }
            columns={[
              {
                key: "title",
                label: "Konu",
                isAlwaysVisible: true,
                render: (row) => row.title,
              },
              {
                key: "phone",
                label: "Telefon",
                render: (row) =>
                  row.phone === null ? null : formatPhone(row.phone),
                edit: textCell({
                  type: "tel",
                  placeholder: "Telefon ekleyin",
                  value: (row) => row.phone ?? "",
                  canEdit: (row) => row.account !== null,
                  onSave: (row, phone) =>
                    saveRecallPhone(row.account as string, row.phone, phone),
                }),
              },
              // The ready text is the maintenance's.
              ...(isDeferredOnly
                ? []
                : [
                    {
                      key: "message",
                      label: "Mesaj",
                      isPrintHidden: true,
                      render: (row: Recall) =>
                        row.phone === null || row.reason !== "maintenance" ? (
                          "–"
                        ) : (
                          <MessageButton onClick={() => setWriting(row)} />
                        ),
                    },
                  ]),
              {
                key: "due",
                label: "Zamanı",
                render: (row) =>
                  row.due_on === null ? "–" : formatDate(row.due_on),
              },
              {
                key: "status",
                label: "Durum",
                render: (row) => {
                  // A row of this call list is invited by phone: "Arandı", as its button says.
                  const status =
                    row.status === "invited"
                      ? { label: "Arandı", tone: recallStatus(row.status).tone }
                      : recallStatus(row.status);
                  return (
                    <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
                  );
                },
              },
              {
                key: "actions",
                srLabel: "İşlemler",
                isPrintHidden: true,
                render: (row) =>
                  row.status !== "listed" && row.reason !== "deferred" ? (
                    "–"
                  ) : (
                    <div className="hd-service-actions hd-service-nowrap">
                      {row.status === "listed" ? (
                        <WriteButton
                          type="button"
                          variant={UIVariant.SECONDARY}
                          size={UISize.SMALL}
                          onClick={() => markInvited(row)}
                        >
                          Aradım
                        </WriteButton>
                      ) : null}
                      {isDeferredOnly ? (
                        <Button
                          type="button"
                          variant={UIVariant.SECONDARY}
                          size={UISize.SMALL}
                          onClick={() => setBooking(row)}
                        >
                          Randevu ver
                        </Button>
                      ) : null}
                      {row.reason === "deferred" ? (
                        <WriteButton
                          type="button"
                          variant={UIVariant.SECONDARY}
                          size={UISize.SMALL}
                          onClick={() => dismiss(row)}
                        >
                          Listeden kaldır
                        </WriteButton>
                      ) : null}
                    </div>
                  ),
              },
            ]}
          />
        )}
      </ListPage>
      {booking === null ? null : (
        <BookingDialog
          account={booking.account as string}
          object={booking.object}
          title={booking.title}
          label={booking.customer}
          onClose={() => setBooking(null)}
          onBooked={(appointment) => {
            const row = booking;
            setBooking(null);
            void answerDeferred(row, "booked", appointment).then(
              () => setRound((value) => value + 1),
              (error: unknown) => toast.error(sayError(error))
            );
          }}
        />
      )}
      {writing === null ? null : (
        <MessageDialog
          recipient={{ name: writing.customer, phone: writing.phone }}
          asks={[
            {
              kind: "maintenance",
              values: {
                tarih:
                  writing.due_on === null ? "" : formatDate(writing.due_on),
                ...objectValues(writing.plate, writing.object_name),
              },
            },
          ]}
          onClose={() => setWriting(null)}
        />
      )}
      {isAddingObject ? (
        <DeviceDialog
          onClose={() => setAddingObject(false)}
          onSaved={(id) => {
            setAddingObject(false);
            land({ view: "object", id });
          }}
        />
      ) : null}
      {isAdding ? (
        <ServiceRecordDialog
          record="account"
          fields={NEW_ACCOUNT_FIELDS}
          title="Yeni müşteri"
          initial={{ kind: "individual" }}
          onClose={() => setAdding(false)}
          onSaved={(row) => {
            setAdding(false);
            warnDuplicate(row);
            land({ view: "customer", id: row.id });
          }}
        />
      ) : null}
    </>
  );
};

/**
 * An object's last job: its last visit to the shop, or, in a program without an intake (the
 * technician goes to the device), its last service.
 */
const lastVisitLabel = (isField: boolean): string =>
  isField ? "Son servis" : "Son gelişi";

const intakeNameLabel = (isVehicle: boolean): string =>
  isVehicle ? "Marka ve model" : "Model";

/** This month up to today: a period report's days. */
const monthOf = (): { from: string; to: string } => {
  const today = todayIso();
  return { from: `${today.slice(0, 8)}01`, to: today };
};

/** The statement's first range: from the first day of last month up to today (two months). */
const statementRange = (): StatementRange => {
  const today = todayIso();
  const [year, month] = today.split("-").map(Number) as [number, number];
  const first = new Date(Date.UTC(year, month - 2, 1))
    .toISOString()
    .slice(0, 10);
  return { from: first, to: today };
};

/**
 * A customer (RecordPage): the cari kart (UX.md item 8, ux/oto-servis.md §1.2). Its state in the
 * header (borçlu, red when overdue; alacaklı; Hesabı kapalı), "Tahsil et" while it owes, else the
 * intake; Özet (Güncel borç and its split, the card), its objects, its work orders and Hesap (the
 * statement, each row its document, with Yazdır and Excel).
 */
const CustomerPage = ({
  id,
  tab: initialTab,
}: {
  readonly id: string;
  readonly tab?: string;
}): ReactElement => {
  const { call, term, profile, print, excel } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const land = useLanding<ServiceRoute>();
  const [tab, setTab] = useState(initialTab ?? "summary");
  const [dialog, setDialog] = useState<
    "edit" | "invoice" | "collect" | "object" | "merge" | "remove" | null
  >(null);
  const [round, setRound] = useState(0);
  const mergeBack = useMergeBack(id, round, () =>
    setRound((value) => value + 1)
  );
  const [range, setRange] = useState<StatementRange>(statementRange);
  const orderColumns = useOrderColumns("customer");
  const identity = objectIdentity(profile);
  const load = useLoad(async () => {
    const [account, objects, orders, state] = await Promise.all([
      call<Account>("party.account:get", id),
      call<Page<ObjectRow>>("workorder.view.objects", {
        owner: id,
        limit: 1000,
      }),
      listWorkOrders(call, { account: id, limit: 1000 }),
      call<AccountStateRow>("billing.account.state", { account: id }),
    ]);
    return { account, objects: objects.rows, orders: orders.rows, state };
  }, [id, round]);
  const saveObject = useCellSave("asset.object", load.reload);
  const statement = useLoad(
    () =>
      tab === "account"
        ? call<{ opening: number; rows: StatementLine[] }>(
            "billing.statement",
            {
              account: id,
              from: range.from,
              to: range.to,
            }
          )
        : Promise.resolve({ opening: 0, rows: [] as StatementLine[] }),
    [id, round, tab, range.from, range.to]
  );
  const account = load.data?.account ?? null;
  const state = load.data?.state ?? null;
  const balance = {
    balance: state?.balance ?? account?.balance ?? 0,
    dueDate: state?.dueDate ?? null,
    today: todayIso(),
    parts: [
      {
        label:
          profile.intake === undefined
            ? "Devam eden işler"
            : "Atölyede devam eden işler",
        amount: state?.workshop ?? 0,
      },
      { label: "Teslim edilmiş", amount: state?.delivered ?? 0 },
      // A contract's fee charged and still open (ORTAK §17).
      ...((state?.contracts ?? 0) > 0
        ? [{ label: "Sözleşme bedelleri", amount: state?.contracts ?? 0 }]
        : []),
      ...((state?.opening ?? 0) > 0
        ? [{ label: "Devir", amount: state?.opening ?? 0 }]
        : []),
    ],
  };
  const status = useAccountStatus(balance);
  const owes = balance.balance > 0;
  const intake = (): void => navigation.navigate({ view: "intake" });
  // The next step when nothing is owed: the intake, else (a program without one) a new object.
  const start =
    profile.intake === undefined
      ? {
          label: `Yeni ${term("object").toLocaleLowerCase("tr-TR")}`,
          onClick: () => setDialog("object"),
        }
      : { label: profile.intake.title, onClick: intake };
  const reload = (): void => {
    setDialog(null);
    setRound((value) => value + 1);
  };
  /**
   * A statement row opens its document (TASARIM §6): the work order, the invoice, the receipt,
   * the devir.
   */
  const rowOf = (line: StatementLine): StatementRow => ({
    id: line.id,
    date: line.date,
    // The link reads as the page it opens names it (TASARIM §6): the document's own number.
    document: {
      label: line.number,
      onOpen:
        line.document === "workOrder"
          ? () =>
              navigation.navigate({ view: "work-order", id: line.documentId })
          : line.document === "invoice"
            ? () =>
                navigation.navigate({ view: "invoice", id: line.documentId })
            : line.document === "collection"
              ? () => print({ output: "receipt", record: line.documentId })
              : line.document === "contract"
                ? () =>
                    navigation.navigate({
                      view: "contract",
                      id: line.documentId,
                    })
                : () => setDialog("edit"),
    },
    debit: line.debit,
    credit: line.credit,
    balance: line.balance,
  });
  return (
    <>
      <RecordPage
        title={account?.name ?? "Müşteri"}
        {...(account === null ? {} : { status })}
        {...(account === null
          ? {}
          : {
              meta: [
                account.phone === null ? null : formatPhone(account.phone),
                account.email,
              ]
                .filter(Boolean)
                .join(" · "),
            })}
        back={{
          label: "Müşteriler",
          onClick: () =>
            navigation.navigate({ view: "customers", tab: "customers" }),
        }}
        nextStep={
          owes
            ? { label: "Tahsil et", onClick: () => setDialog("collect") }
            : start
        }
        actions={[
          ...(owes
            ? [{ id: "intake", label: start.label, onSelect: start.onClick }]
            : []),
          { id: "edit", label: "Düzenle", onSelect: () => setDialog("edit") },
          {
            id: "invoice",
            label: "Fatura bilgileri",
            onSelect: () => setDialog("invoice"),
          },
          {
            id: "period",
            label: "Bu ayın servis dökümünü yazdır",
            onSelect: () =>
              print({
                output: "period-report",
                record: id,
                params: monthOf(),
              }),
          },
          {
            id: "period-excel",
            label: "Bu ayın servis dökümünü Excel'e aktar",
            onSelect: () =>
              excel({
                output: "period-report",
                record: id,
                params: monthOf(),
              }),
          },
          {
            id: "merge",
            label: "Başka bir müşteriyle birleştir",
            isWrite: true,
            onSelect: () => setDialog("merge"),
          },
          ...mergeBack.actions,
          {
            id: "remove",
            label: "Müşteriyi sil",
            isDanger: true,
            isWrite: true,
            onSelect: () => setDialog("remove"),
          },
        ]}
        activeTabId={tab}
        onTabChange={setTab}
        isLoading={load.isLoading && load.data === null}
        error={load.error}
        onRetry={load.reload}
        testId="customer"
        tabs={[
          {
            id: "summary",
            label: "Özet",
            frame: "cards",
            content:
              account === null ? null : (
                <>
                  <ContentCard title="Güncel borç" testId="customer-account">
                    <AccountState balance={balance} />
                  </ContentCard>
                  <ContentCard title="Bilgiler">
                    <FormGrid>
                      <FormGridItem span={4}>
                        <ReadOnlyValue label="Ad" value={account.name} />
                      </FormGridItem>
                      <FormGridItem span={4}>
                        <ReadOnlyValue
                          label="Telefon"
                          value={
                            account.phone === null
                              ? "–"
                              : formatPhone(account.phone)
                          }
                        />
                      </FormGridItem>
                      <FormGridItem span={4}>
                        <ReadOnlyValue
                          label="E-posta"
                          value={account.email ?? "–"}
                        />
                      </FormGridItem>
                      <FormGridItem span={4}>
                        <ReadOnlyValue
                          label="Vergi ya da kimlik no"
                          value={account.tax_number ?? "–"}
                        />
                      </FormGridItem>
                      <FormGridItem span={4}>
                        <ReadOnlyValue
                          label="Vergi dairesi"
                          value={account.tax_office ?? "–"}
                        />
                      </FormGridItem>
                      <FormGridItem span={4}>
                        <ReadOnlyValue
                          label="Adres"
                          value={
                            [account.address, account.district, account.city]
                              .filter(
                                (part): part is string =>
                                  typeof part === "string" && part !== ""
                              )
                              .join(", ") || "–"
                          }
                        />
                      </FormGridItem>
                      <FormGridItem span={4}>
                        <ReadOnlyValue
                          label="e-Fatura"
                          value={
                            account.e_invoice === true
                              ? "e-Fatura mükellefi"
                              : "e-Arşiv (mükellef değil)"
                          }
                        />
                      </FormGridItem>
                      <FormGridItem span={4}>
                        <ReadOnlyValue
                          label="Borç"
                          value={formatBalance(balance.balance)}
                        />
                      </FormGridItem>
                    </FormGrid>
                  </ContentCard>
                </>
              ),
          },
          {
            id: "objects",
            label: term("object.plural"),
            count: load.data?.objects.length ?? 0,
            content: (
              <DataTable<ObjectRow>
                label={term("object.plural")}
                rows={load.data?.objects ?? []}
                getRowKey={(row) => row.id}
                onRowActivate={(row) =>
                  navigation.navigate({ view: "object", id: row.id })
                }
                emptyMessage={`Kayıtlı ${term("object").toLocaleLowerCase("tr-TR")} yok.`}
                columns={[
                  {
                    key: "code",
                    label: identity.codeLabel,
                    isAlwaysVisible: true,
                    render: (row) => row.code,
                  },
                  {
                    key: "name",
                    label: intakeNameLabel(identity.isVehicle),
                    // A vehicle's make and model are its card's fields, changed on its page.
                    ...(identity.isVehicle
                      ? { readOnly: "page" as const }
                      : { edit: deviceNameCell(saveObject) }),
                    render: (row) => row.name,
                  },
                  {
                    key: "last",
                    label: lastVisitLabel(profile.intake === undefined),
                    render: (row) =>
                      row.lastVisit === null ? "–" : formatDate(row.lastVisit),
                  },
                ]}
              />
            ),
          },
          {
            id: "orders",
            label: "İşler",
            count: load.data?.orders.length ?? 0,
            content: (
              <DataTable<WorkOrderRow>
                label="İşler"
                rows={load.data?.orders ?? []}
                getRowKey={(row) => row.id}
                onRowActivate={(row) =>
                  navigation.navigate({ view: "work-order", id: row.id })
                }
                emptyMessage="Henüz iş yok."
                columns={orderColumns}
              />
            ),
          },
          {
            id: "account",
            label: "Hesap",
            frame: "cards",
            content: (
              <StatementTable
                title="Hesap dökümü"
                rows={(statement.data?.rows ?? []).map(rowOf)}
                opening={statement.data?.opening ?? 0}
                range={range}
                onRangeChange={setRange}
                onPrint={(chosen) =>
                  print({
                    output: "account-statement",
                    record: id,
                    params: { from: chosen.from, to: chosen.to },
                  })
                }
                onExport={(chosen) =>
                  excel({
                    output: "account-statement",
                    record: id,
                    params: { from: chosen.from, to: chosen.to },
                  })
                }
                isLoading={statement.isLoading}
                error={statement.error}
                onRetry={statement.reload}
                emptyText="Bu tarihler arasında hareket yok."
                testId="customer-statement"
              />
            ),
          },
        ]}
      />
      {dialog === "edit" && account !== null ? (
        <ServiceRecordDialog
          record="account"
          fields={NEW_ACCOUNT_FIELDS}
          row={account}
          title="Müşteriyi düzenle"
          onClose={() => setDialog(null)}
          onSaved={reload}
        />
      ) : null}
      {mergeBack.dialog}
      {dialog === "merge" && account !== null ? (
        <MergeDialog
          keep={account}
          onClose={() => setDialog(null)}
          onMerged={() => {
            setDialog(null);
            reload();
          }}
        />
      ) : null}
      {dialog === "remove" ? (
        <RemovalDialog type="account" id={id} onClose={() => setDialog(null)} />
      ) : null}
      {dialog === "invoice" && account !== null ? (
        <ServiceRecordDialog
          record="account"
          fields={INVOICE_FIELDS}
          row={account}
          title="Fatura bilgileri"
          onClose={() => setDialog(null)}
          onSaved={reload}
        />
      ) : null}
      {dialog === "object" ? (
        <DeviceDialog
          account={id}
          onClose={() => setDialog(null)}
          onSaved={(objectId) => {
            setDialog(null);
            land({ view: "object", id: objectId });
          }}
        />
      ) : null}
      {dialog === "collect" && account !== null ? (
        <CollectFor
          target={{ account: id }}
          suggested={balance.balance}
          title={`Tahsil et · ${account.name}`}
          onClose={() => setDialog(null)}
          onCollected={reload}
        />
      ) : null}
    </>
  );
};

type KeptItem = {
  readonly id: string;
  readonly version: number;
  readonly label: string | null;
  readonly description: string | null;
  readonly status: string;
  readonly season: string | null;
  readonly bin_code?: string | null;
};

/** A vehicle's own words, and the days its inspection and insurances end (section 4.2 Nesne). */
type VehicleCard = {
  readonly id: string;
  readonly version: number;
  readonly vin: string | null;
  readonly model_year: number | null;
  readonly color: string | null;
  readonly inspection_due_on: string | null;
  readonly traffic_insurance_ends_on: string | null;
  readonly casco_ends_on: string | null;
};
const VEHICLE_FIELDS = [
  "plate",
  "make",
  "model",
  "model_year",
  "color",
  "vin",
  "owner",
] as const;
const VEHICLE_DAY_FIELDS = [
  "inspection_due_on",
  "traffic_insurance_ends_on",
  "casco_ends_on",
] as const;
/** A device's card in a program with an intake: what the intake wrote, and its second number. */
const DEVICE_FIELDS = ["code", "name", "second_code", "owner"] as const;

const dayText = (day: string | null): string =>
  day === null ? "–" : formatDate(day);

/**
 * An object (RecordPage): Özet, its history (the work orders) and, with the tyre hotel on, its
 * tyre sets kept on the shelf (received, handed back).
 */
const ObjectPage = ({
  id,
  tab: initialTab,
}: {
  readonly id: string;
  readonly tab?: string;
}): ReactElement => {
  const { call, term, has, profile, print } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const open = useOpen();
  const printCard = usePrintCard();
  const [tab, setTab] = useState(initialTab ?? "summary");
  const [releasing, setReleasing] = useState<KeptItem | null>(null);
  const [isEditing, setEditing] = useState(false);
  const [isRemoving, setRemoving] = useState(false);
  const [card, setCard] = useState<"card" | "days" | null>(null);
  const [round, setRound] = useState(0);
  const orderColumns = useOrderColumns("object");
  const hasStorage = has("safekeeping");
  const identity = objectIdentity(profile);
  // A vehicle's maintenance (its interval, its card) is a workshop's with Bakımı gelenler.
  const hasMaintenance =
    identity.isVehicle && profile.menu.includes("maintenance");
  // A tyre hotel takes a set in with its wizard (Takım kabul), the vehicle's plate filled in.
  const store = (code: string): void =>
    navigation.navigate({ view: "intake", code });
  // A program without an intake keeps its devices' cards here: their type and own fields.
  const isDevice = profile.intake === undefined;
  const device = useDevice(isDevice ? id : null, round);
  const { isVehicle } = identity;
  const load = useLoad(async () => {
    const [objects, orders, kept, own] = await Promise.all([
      call<Page<ObjectRow>>("workorder.view.objects", { id }),
      listWorkOrders(call, { object: id, limit: 1000 }),
      hasStorage
        ? call<Page<KeptItem>>("safekeeping.item:list", {
            filters: { object: [id] },
            limit: 50,
          }).catch(() => ({ rows: [] as KeptItem[], total: 0 }))
        : Promise.resolve({ rows: [] as KeptItem[], total: 0 }),
      isDevice
        ? null
        : call<VehicleCard>(
            isVehicle ? "vehicle.profile:get" : "asset.object:get",
            id
            // An object without its card still opens; it is only not edited here.
          ).catch(() => null),
    ]);
    return {
      own,
      object: objects.rows[0] ?? null,
      orders: orders.rows,
      kept: kept.rows,
    };
  }, [id, round, hasStorage, isDevice, isVehicle]);
  const object = load.data?.object ?? null;
  const own = load.data?.own ?? null;
  return (
    <>
      <RecordPage
        title={
          object === null
            ? term("object")
            : [object.code, object.name].filter(Boolean).join(" · ")
        }
        {...(object === null
          ? {}
          : {
              meta: [
                object.owner,
                object.phone === "" ? null : formatPhone(object.phone),
              ]
                .filter(Boolean)
                .join(" · "),
            })}
        back={{
          label: term("object.plural"),
          onClick: () =>
            navigation.navigate({ view: "customers", tab: "objects" }),
        }}
        {...(object === null
          ? {}
          : profile.intake === undefined
            ? {
                nextStep: {
                  label: "Düzenle",
                  onClick: () => setEditing(true),
                },
              }
            : {
                nextStep: {
                  label: profile.intake.title,
                  onClick: () =>
                    navigation.navigate({ view: "intake", code: object.code }),
                },
              })}
        actions={[
          // ux/oto-servis.md 1.10: the maintenance card, a visible print beside the next step
          // (TASARIM §6).
          ...(hasMaintenance && object !== null
            ? [
                {
                  id: "maintenance-card",
                  label: "Bakım kartı yazdır",
                  onSelect: async () => {
                    await printCard(object.id);
                  },
                },
              ]
            : []),
          ...(hasStorage &&
          profile.intake?.receives === "tyre-set" &&
          object !== null
            ? [
                {
                  id: "store",
                  label: `${term("custody")} al`,
                  onSelect: () => store(object.code),
                },
              ]
            : []),
          ...(own === null
            ? []
            : [
                {
                  id: "edit",
                  label: "Düzenle",
                  onSelect: () => setCard("card"),
                },
                ...(isVehicle
                  ? [
                      {
                        id: "days",
                        label: "Muayene ve sigorta",
                        onSelect: () => setCard("days"),
                      },
                    ]
                  : []),
              ]),
          ...(object === null
            ? []
            : [
                {
                  id: "remove",
                  label: `${term("object")} kaydını sil`,
                  isDanger: true,
                  isWrite: true,
                  onSelect: () => setRemoving(true),
                },
              ]),
        ]}
        activeTabId={tab}
        onTabChange={setTab}
        isLoading={load.isLoading && load.data === null}
        error={load.error}
        onRetry={load.reload}
        testId="object"
        tabs={[
          {
            id: "summary",
            label: "Özet",
            content:
              object === null ? null : (
                <FormGrid>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label={
                        device.data?.type.identityLabel ?? identity.codeLabel
                      }
                      value={object.code}
                    />
                  </FormGridItem>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label={intakeNameLabel(identity.isVehicle)}
                      value={object.name || "–"}
                    />
                  </FormGridItem>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label="Müşteri"
                      value={object.owner || "–"}
                      onOpen={open("customer", object.ownerId)}
                    />
                  </FormGridItem>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label={lastVisitLabel(profile.intake === undefined)}
                      value={
                        object.lastVisit === null
                          ? "–"
                          : formatDate(object.lastVisit)
                      }
                    />
                  </FormGridItem>
                  {isVehicle && own !== null
                    ? (
                        [
                          ["Model yılı", own.model_year?.toString() ?? "–"],
                          ["Renk", own.color ?? "–"],
                          ["Şasi no", own.vin ?? "–"],
                          ["Muayene bitişi", dayText(own.inspection_due_on)],
                          [
                            "Trafik sigortası bitişi",
                            dayText(own.traffic_insurance_ends_on),
                          ],
                          ["Kasko bitişi", dayText(own.casco_ends_on)],
                        ] as const
                      ).map(([label, value]) => (
                        <FormGridItem key={label} span={4}>
                          <ReadOnlyValue label={label} value={value} />
                        </FormGridItem>
                      ))
                    : null}
                  {profile.qualityClasses === true ? (
                    <SupportPeriodFields object={object.id} />
                  ) : null}
                  {device.data === null ? null : (
                    <>
                      <FormGridItem span={4}>
                        <ReadOnlyValue
                          label="Tür"
                          value={device.data.type.name}
                        />
                      </FormGridItem>
                      <FormGridItem span={4}>
                        <ReadOnlyValue
                          label="Kurulum tarihi"
                          value={
                            device.data.inServiceOn === null
                              ? "–"
                              : formatDate(device.data.inServiceOn)
                          }
                        />
                      </FormGridItem>
                      <FormGridItem span={4}>
                        <ReadOnlyValue
                          label="Garanti bitişi"
                          value={
                            device.data.warrantyEndsOn === null
                              ? "–"
                              : formatDate(device.data.warrantyEndsOn)
                          }
                        />
                      </FormGridItem>
                      <DeviceFields device={device.data} />
                    </>
                  )}
                  {hasMaintenance ? (
                    <FormGridItem span={12}>
                      <VehicleMaintenance object={object.id} />
                    </FormGridItem>
                  ) : null}
                </FormGrid>
              ),
          },
          {
            id: "history",
            label: "Geçmiş",
            count: load.data?.orders.length ?? 0,
            content: (
              <DataTable<WorkOrderRow>
                label="Geçmiş"
                rows={load.data?.orders ?? []}
                getRowKey={(row) => row.id}
                onRowActivate={(row) =>
                  navigation.navigate({ view: "work-order", id: row.id })
                }
                emptyMessage="Henüz iş yok."
                columns={orderColumns}
              />
            ),
          },
          // A device's measurements over its visits (its type's forms).
          ...(isDevice
            ? [
                {
                  id: "measurements",
                  label: "Ölçümler",
                  frame: "cards" as const,
                  content: <ObjectMeasurementsTab object={id} />,
                },
              ]
            : []),
          ...(hasStorage
            ? [
                {
                  id: "storage",
                  label: term("custody.plural"),
                  count: (load.data?.kept ?? []).filter(
                    (item) => item.status !== "released"
                  ).length,
                  content: (
                    <TableCard
                      {...(profile.intake?.receives === "tyre-set" &&
                      object !== null
                        ? {
                            toolbar: (
                              <Button
                                type="button"
                                variant={UIVariant.SECONDARY}
                                onClick={() => store(object.code)}
                              >
                                {profile.intake.title}
                              </Button>
                            ),
                          }
                        : {})}
                    >
                      {(load.data?.kept ?? []).length === 0 ? (
                        <EmptyState
                          title={`Rafta ${term("custody").toLocaleLowerCase("tr-TR")} yok.`}
                          description={`${intakeOf(profile).title} ile rafa koyun; etiketi yazıcıya gider.`}
                        />
                      ) : (
                        <DataTable<KeptItem>
                          label={term("custody.plural")}
                          rows={load.data?.kept ?? []}
                          getRowKey={(row) => row.id}
                          onRowActivate={(row) =>
                            profile.intake?.receives === "tyre-set"
                              ? navigation.navigate({
                                  view: "storage-item",
                                  id: row.id,
                                })
                              : row.status === "stored" ||
                                  row.status === "received" ||
                                  row.status === "out"
                                ? setReleasing(row)
                                : // A set handed back: its delivery slip again.
                                  print({
                                    output: "safekeeping-receipt",
                                    record: row.id,
                                    layout: "A5:release",
                                  })
                          }
                          columns={[
                            {
                              key: "label",
                              label: "Etiket",
                              isAlwaysVisible: true,
                              render: (row) => row.label ?? "–",
                            },
                            {
                              key: "description",
                              label: "Açıklama",
                              render: (row) => row.description ?? "–",
                            },
                            {
                              key: "status",
                              label: "Durum",
                              render: (row) => {
                                const status = safekeepingStatus(row.status);
                                return (
                                  <StatusBadge tone={status.tone}>
                                    {status.label}
                                  </StatusBadge>
                                );
                              },
                            },
                          ]}
                        />
                      )}
                    </TableCard>
                  ),
                },
              ]
            : []),
        ]}
      />
      {card === null || own === null ? null : (
        <ServiceRecordDialog
          record={isVehicle ? "vehicle" : "asset_object"}
          fields={
            card === "days"
              ? VEHICLE_DAY_FIELDS
              : isVehicle
                ? VEHICLE_FIELDS
                : DEVICE_FIELDS
          }
          row={own}
          title={card === "days" ? "Muayene ve sigorta" : "Düzenle"}
          onClose={() => setCard(null)}
          onSaved={() => {
            setCard(null);
            setRound((value) => value + 1);
          }}
        />
      )}
      {isRemoving ? (
        <RemovalDialog
          type="object"
          id={id}
          onClose={() => setRemoving(false)}
        />
      ) : null}
      {isEditing && device.data !== null ? (
        <DeviceDialog
          device={device.data}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            setRound((value) => value + 1);
          }}
        />
      ) : null}
      {releasing === null ? null : (
        <ReleaseDialog
          item={releasing.id}
          label={releasing.label ?? ""}
          onClose={() => setReleasing(null)}
          onReleased={() => {
            setReleasing(null);
            setRound((value) => value + 1);
          }}
        />
      )}
    </>
  );
};

export { CustomerPage, CustomersPage, ObjectPage };
