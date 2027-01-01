import {
  AccountState,
  ChargeDialog,
  ContentCard,
  Fact,
  Facts as FactList,
  formatBalance,
  ListPage,
  RecordPage,
  StatementTable,
  TableCard,
  useAccountStatus,
  useLanding,
  useNavigation,
  WriteButton,
  useTabState,
} from "@handijitcom/app-kit/react";
import type {
  Charge,
  ListMoreAction,
  StatementRow,
} from "@handijitcom/app-kit/react";
import { EVERY_DAY } from "@handijitcom/app-kit";
import type { Period } from "@handijitcom/app-kit";
import {
  NO_OBJECT_CODE,
  inSentence,
  intakeOf,
  objectIdentity,
  recallStatus,
  searchHintOf,
} from "@handijitcom/engine-service-and-work-order";
import {
  Button,
  DataTable,
  EmptyState,
  formatDate,
  formatMoney,
  formatPhone,
  Modal,
  StatusBadge,
  toast,
  UIVariant,
} from "@handijitcom/ui";
import type { DataTableColumn } from "@handijitcom/ui";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import { Fragment, useEffect, useMemo, useState } from "react";

import {
  Reference,
  useListReset,
  usePageTab,
  sayError,
  sentenceOf,
  todayIso,
  useCellSave,
  useLoad,
  useOpen,
  usePhoneSave,
  useRows,
  useService,
  periodDays,
} from "../kit";
import { PeriodFilter } from "../list-filter";
import type { Page } from "../kit";
import { closeUndo, sayWithUndo } from "../undo-notice";
import { MergeDialog, useMergeBack, useDuplicateWarning } from "./duplicates";
import { RemovalDialog } from "./removal";
import { MessageDialog, objectValues } from "../messages";
import { ServiceRecordDialog } from "../record-dialog";
import { customerPhoneColumn, RowActions } from "../row-parts";
import type { RowAction } from "../row-parts";
import { panelOf, panelTabs } from "../panels";
import type { PagePanel } from "../panels";
import { FaultCodesSection } from "./faults";
import type { ServiceRoute } from "../routes";
import { SupportPeriodFacts } from "./support-period";

/** An object's support period in a list (`warranty.supportPeriod.list`). */
type SupportState = {
  readonly until: string;
  readonly daysLeft: number;
  readonly isActive: boolean;
};
import { listWorkOrders, objectLead, objectText } from "../views";
import type { ObjectRow, WorkOrderRow } from "../views";
import { useDiscountSave, useJobColumns } from "./job-columns";
import {
  lastVisitLabel,
  objectNameLabel,
  paymentText,
  useAccountColumns,
  useDebtorColumns,
  useObjectColumns,
} from "./party-columns";
import type { AccountRow, Debtor } from "./party-columns";
import { CollectFor } from "./account";
import { ContractsTab } from "./contracts";
import { QuotesTab } from "./quotes";
import { DeviceDialog, DeviceFacts, useDevice } from "./devices";
import { ObjectMeasurementsTab } from "./measurements";
import type { AccountStateRow } from "./account";
import { BookingDialog, usePrintCard, VehicleMaintenance } from "./maintenance";
import { useSetColumns } from "./storage-columns";
import { ReleaseDialog } from "./storage-dialogs";
import type { StoredItem } from "./storage-kit";
import { VehicleHistory } from "./vehicle-history";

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

/** A row of the statement (`billing.statement`): its document, its words and its amounts. */
type StatementLine = {
  readonly id: string;
  readonly date: string;
  readonly document:
    | "workOrder"
    | "collection"
    | "opening"
    | "contract"
    | "charge"
    | "goods"
    | "bought"
    | "part";
  readonly documentId: string;
  readonly type: string;
  readonly no: string;
  readonly about: { readonly id: string; readonly label: string } | null;
  readonly description: string;
  readonly debit: number;
  readonly credit: number;
  readonly balance: number;
};

/** What an invoice and its e-document need of the customer (ORTAK §13). */
const INVOICE_FIELDS = [
  "tax_number",
  "tax_office",
  "address",
  "district",
  "city",
  "e_invoice",
] as const;
/** A customer's form: "Önceki borcu" too, the account's devir (ORTAK §17), and what an invoice asks. */
const ACCOUNT_FIELDS = [
  "name",
  "phone",
  "opening_balance",
  "email",
  ...INVOICE_FIELDS,
] as const;
/** Asked under "Diğer bilgiler". */
const MORE_ACCOUNT_FIELDS = ["email", ...INVOICE_FIELDS] as const;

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
  const open = useOpen();
  const land = useLanding<ServiceRoute>();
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
  // The route holds the tab: it changes once unsaved rules are asked about.
  const tab: string = initial ?? ownTabs[0] ?? "customers";
  // A program without reminders lists the works an earlier version deferred, while there are any.
  const isDeferredOnly = !profile.customerTabs.includes("recalls");
  const panel = panels.find((each) => each.id === tab);
  const [search, setSearch] = useTabState("search", "");
  useListReset(tab, () => setSearch(""));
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
        call<Page<unknown>>("party.accounts.view", { limit: 1 }),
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
  const accounts = useRows<AccountRow>(
    "party.accounts.view",
    tab === "customers" ? asked : null,
    [round]
  );
  const objects = useRows<ObjectRow>(
    "workorder.view.objects",
    tab === "objects" ? asked : null,
    [round]
  );
  const saveCustomer = useCellSave("party.account", accounts.reload);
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
  const accountColumns = useAccountColumns(accounts.rows, saveCustomer);
  const debtorColumns = useDebtorColumns(debtors.rows);
  const objectColumns = useObjectColumns({
    rows: objects.rows,
    save: saveObject,
  });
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
  /** A reminder's buttons: a deferred work is booked from its row, a maintenance has its message. */
  const recallActions = (row: Recall): Parameters<typeof RowActions>[0] => {
    const call: RowAction[] =
      row.status === "listed"
        ? [{ label: "Aradım", onPress: () => markInvited(row) }]
        : [];
    const letGo: RowAction = {
      label: "Listeden kaldır",
      onPress: () => dismiss(row),
    };
    if (isDeferredOnly) {
      const book: RowAction = {
        label: "Randevu ver",
        isReading: true,
        onPress: () => setBooking(row),
      };
      return { of: row.title, actions: [...call, book], more: [letGo] };
    }
    const write: RowAction[] =
      row.reason === "maintenance" && row.phone !== null
        ? [
            {
              label: "Mesaj yaz",
              isReading: true,
              onPress: () => setWriting(row),
            },
          ]
        : [];
    return {
      of: row.title,
      actions: [...call, ...(row.reason === "deferred" ? [letGo] : write)],
    };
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
      navigation.replace({ view: "customers", tab: id });
    },
  };
  // Teklifler is the sales module's own list under the same title and tabs.
  if (tab === "quotes")
    return (
      <QuotesTab
        title={title}
        tabs={tabsProp}
        search={search}
        onSearch={setSearch}
        onCounted={() => setRound((value) => value + 1)}
      />
    );
  // Sözleşmeler is the contract module's own list under the same title and tabs.
  if (tab === "contracts")
    return (
      <ContractsTab
        title={title}
        tabs={tabsProp}
        search={search}
        onSearch={setSearch}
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
          <DataTable<AccountRow>
            key="customers"
            label="Müşteriler"
            rows={accounts.rows}
            getRowKey={(row) => row.id}
            onRowActivate={(row) =>
              navigation.navigate({ view: "customer", id: row.id })
            }
            columns={accountColumns}
          />
        ) : tab === "debtors" ? (
          <DataTable<Debtor>
            key="debtors"
            label="Borçlular"
            rows={debtors.rows}
            getRowKey={(row) => row.account}
            onRowActivate={(row) =>
              navigation.navigate({
                view: "customer",
                id: row.account,
                tab: "account",
              })
            }
            columns={debtorColumns}
          />
        ) : tab === "objects" ? (
          <DataTable<ObjectRow>
            key="objects"
            label={term("object.plural")}
            rows={objects.rows}
            getRowKey={(row) => row.id}
            onRowActivate={(row) =>
              navigation.navigate({ view: "object", id: row.id })
            }
            columns={[
              ...objectColumns,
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
            key="recalls"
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
              customerPhoneColumn<Recall>({
                name: (row) => (
                  <Reference
                    text={row.customer}
                    onOpen={open("customer", row.account)}
                  />
                ),
                phone: (row) => row.phone,
                canEdit: (row) => row.account !== null,
                onSave: (row, phone) =>
                  saveRecallPhone(row.account as string, row.phone, phone),
              }),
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
                render: (row) => <RowActions {...recallActions(row)} />,
              },
            ]}
          />
        )}
      </ListPage>
      {booking === null ? null : (
        <BookingDialog
          account={booking.account as string}
          object={booking.object}
          // The appointments' list has no column of its customer: one without an object names it.
          title={
            booking.plate === ""
              ? `${booking.title} (${booking.customer})`
              : booking.title
          }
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
          fields={ACCOUNT_FIELDS}
          more={MORE_ACCOUNT_FIELDS}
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
 * Servis dökümü: the customer's jobs of the days chosen, every one unless said, printed or written
 * to Excel.
 */
const ServiceStatementDialog = ({
  isOpen,
  account,
  onClose,
}: {
  readonly isOpen: boolean;
  readonly account: string;
  readonly onClose: () => void;
}): ReactElement => {
  const { open, excel } = useService();
  const [period, setPeriod] = useTabState<Period>("period", EVERY_DAY);
  const output = {
    output: "period-report",
    record: account,
    params: periodDays(period),
  } as const;
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Servis dökümü"
      description="Seçtiğiniz günlerde biten işler, tutarlarıyla."
      size="compact"
      testId="service-statement"
      footer={
        <>
          <WriteButton
            type="button"
            isWrite={false}
            variant={UIVariant.SECONDARY}
            onClick={async () => {
              await excel(output);
              onClose();
            }}
          >
            Excel’e aktar
          </WriteButton>
          <WriteButton
            type="button"
            isWrite={false}
            onClick={async () => {
              if (await open([output])) onClose();
            }}
          >
            Yazdır
          </WriteButton>
        </>
      }
    >
      <PeriodFilter value={period} onChange={setPeriod} />
    </Modal>
  );
};

type Known = readonly [
  label: string,
  value: ReactNode,
  onOpen?: (() => void) | undefined,
];
const isKnown = ([, value]: Known): boolean => value !== null && value !== "";
const factsOf = (of: readonly Known[]): ReactElement[] =>
  of.map(([label, value, onOpen]) => (
    <Fact key={label} label={label} onOpen={onOpen} isOptional>
      {value}
    </Fact>
  ));
/** What is known of a record, fact by fact: nothing is drawn for what is not written. */
const Facts = ({ of }: { readonly of: readonly Known[] }): ReactElement => (
  <FactList>{factsOf(of)}</FactList>
);

type Movement = StatementRow & { readonly onOpen: (() => void) | undefined };
/** The last movements, as Hesap says them; what was paid is below zero. */
const MOVEMENT_COLUMNS: DataTableColumn<Movement>[] = [
  {
    key: "date",
    label: "Tarih",
    render: (row) => formatDate(row.date),
  },
  {
    key: "type",
    label: "Tür",
    render: (row) => row.type,
  },
  {
    key: "document",
    label: "No",
    className: "hd-service-nowrap",
    render: (row) => (
      <Reference text={row.document.label} onOpen={row.onOpen} />
    ),
  },
  {
    key: "description",
    label: "Açıklama",
    className: "hd-service-wrap",
    render: ({ description = "" }) => description || "–",
  },
  {
    key: "amount",
    label: "Tutar",
    isMoney: true,
    readOnly: "log",
    render: ({ debit, credit }) => formatMoney(debit - credit),
  },
  {
    // Headed as on Hesap: the running debt in words, beside collections written with their sign.
    key: "balance",
    label: "Bakiye",
    isNumeric: true,
    readOnly: "computed",
    render: (row) => formatBalance(row.balance),
  },
];
/** The jobs and movements a customer's summary shows. */
const LAST = 5;

const isSameCharge = (one: Charge | null, other: Charge | null): boolean =>
  one?.amount === other?.amount &&
  one?.date === other?.date &&
  one?.description === other?.description;

/**
 * Says what was done to a debt written by hand. "Geri al" is of the debt as this left it: changed
 * again since (on another computer), it writes nothing and says so.
 */
const useChargeNotice = (
  onDone: () => void
): ((
  charge: string,
  said: string,
  back: () => Promise<unknown>
) => Promise<void>) => {
  const { call } = useService();
  const read = (charge: string): Promise<Charge | null> =>
    call<Charge | null>("party.charge.get", { charge });
  return async (charge, said, back) => {
    const left = await read(charge);
    const undo = async (): Promise<void> => {
      closeUndo(charge);
      if (isSameCharge(await read(charge), left)) {
        await back();
        toast.success("Geri alındı.");
      } else toast.warning("Bu borç sonradan değişti; geri alınmadı.");
      onDone();
    };
    sayWithUndo(charge, said, () => {
      undo().catch((cause: unknown) => toast.error(sayError(cause)));
    });
    onDone();
  };
};

/**
 * A debt written by hand, opened from any of its statement rows: shown as it stands now, corrected,
 * or taken off the account; each has the way back in its message.
 */
const ChargeCard = ({
  charge,
  party,
  onClose,
  onDone,
}: {
  readonly charge: string;
  readonly party: string;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): ReactElement => {
  const { ask, call } = useService();
  const [isCorrecting, setCorrecting] = useState(false);
  const say = useChargeNotice(onDone);
  const load = useLoad(
    () => call<Charge | null>("party.charge.get", { charge }),
    [charge]
  );
  const now = load.data;
  /** Writes what stood before a change or a removal. */
  const again =
    ({ amount, date, description }: Charge) =>
    (): Promise<unknown> =>
      call("party.charge.change", {
        charge,
        amount,
        date,
        description,
        accept: ["collected"],
      });
  if (isCorrecting && now !== null)
    return (
      <ChargeDialog
        party={party}
        today={todayIso()}
        value={now}
        onClose={onClose}
        onSave={async (written) => {
          const before = await ask<Charge>("party.charge.change", {
            charge,
            ...written,
          });
          if (before !== undefined)
            await say(charge, "Borç düzeltildi.", again(before));
        }}
      />
    );
  const remove = async (): Promise<void> => {
    try {
      const before = await ask<Charge>("party.charge.reverse", { charge });
      if (before !== undefined)
        await say(
          charge,
          `${formatMoney(before.amount)} borç silindi.`,
          again(before)
        );
    } catch (cause) {
      toast.error(sayError(cause));
    }
  };
  return (
    <Modal
      isOpen
      onClose={onClose}
      title={`Borç · ${party}`}
      testId="charge-card"
      footer={
        now === null ? undefined : (
          <>
            <WriteButton
              type="button"
              variant={UIVariant.SECONDARY}
              onClick={remove}
            >
              Sil
            </WriteButton>
            <WriteButton type="button" onClick={() => setCorrecting(true)}>
              Düzelt
            </WriteButton>
          </>
        )
      }
    >
      {now === null ? (
        <p>
          {load.error ??
            (load.isLoading
              ? "Açılıyor"
              : "Bu borç silinmiş; dökümde iki satırı durur.")}
        </p>
      ) : (
        <Facts
          of={[
            ["Tutar", formatMoney(now.amount)],
            ["Tarih", formatDate(now.date)],
            ["Açıklama", now.description],
          ]}
        />
      )}
    </Modal>
  );
};

/**
 * A customer (RecordPage): the cari kart (UX.md item 8, ux/oto-servis.md §1.2). Its state in the
 * header (borçlu, red when overdue; alacaklı; Borç yok), "Tahsil et" while it owes, else the
 * intake; Özet (what an open account is made of, the card, the last jobs and movements), its
 * objects, its work orders and Hesap (the statement, each row its document, with Yazdır and Excel).
 */
const CustomerPage = ({
  id,
  tab: initialTab,
}: {
  readonly id: string;
  readonly tab?: string;
}): ReactElement => {
  const { call, term, has, profile, print, excel } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const hasStorage = has("safekeeping");
  const open = useOpen();
  const land = useLanding<ServiceRoute>();
  const [tab, setTab] = usePageTab(
    { view: "customer", id },
    initialTab,
    "summary"
  );
  const [dialog, setDialog] = useState<
    | "edit"
    | "collect"
    | "charge"
    | "object"
    | "merge"
    | "period"
    | "remove"
    | null
  >(null);
  const [round, setRound] = useState(0);
  const mergeBack = useMergeBack(id, round, () =>
    setRound((value) => value + 1)
  );
  // Every movement until the user narrows it.
  const [range, setRange] = useTabState<Period>("range", EVERY_DAY);
  /** The debt written by hand the statement's row was opened with. */
  const [charge, setCharge] = useState<string | null>(null);
  const identity = objectIdentity(profile);
  const load = useLoad(async () => {
    const [account, seen, objects, orders, state, kept] = await Promise.all([
      call<Account>("party.account:get", id),
      call<Page<AccountRow>>("party.accounts.view", { id }),
      call<Page<ObjectRow>>("workorder.view.objects", {
        owner: id,
        limit: 1000,
      }),
      listWorkOrders(call, { account: id, limit: 1000 }),
      call<AccountStateRow>("billing.account.state", { account: id }),
      hasStorage
        ? call<Page<StoredItem>>("safekeeping.view.list", {
            account: id,
            withReleased: true,
            limit: 1000,
          })
        : { rows: [] as StoredItem[], total: 0 },
    ]);
    return {
      account,
      figures: seen.rows[0] ?? null,
      objects: objects.rows,
      orders: orders.rows,
      state,
      kept: kept.rows,
    };
  }, [id, round]);
  const setColumns = useSetColumns(load.data?.kept ?? [], ["account"]);
  const saveObject = useCellSave("asset.object", load.reload);
  const saveDiscount = useDiscountSave(() => setRound((value) => value + 1));
  const orderColumns = useJobColumns({
    rows: load.data?.orders ?? [],
    without: ["customer"],
    onDiscount: saveDiscount,
  });
  const objectColumns = useObjectColumns({
    rows: load.data?.objects ?? [],
    save: saveObject,
    isOfOwner: true,
  });
  // The summary's are the last of all days.
  const days = periodDays(tab === "account" ? range : EVERY_DAY);
  const statement = useLoad(
    () =>
      tab === "account" || tab === "summary"
        ? call<{ opening: number; rows: StatementLine[] }>(
            "billing.statement",
            {
              account: id,
              ...days,
            }
          )
        : Promise.resolve({ opening: 0, rows: [] as StatementLine[] }),
    [id, round, tab, range.from, range.to]
  );
  const account = load.data?.account ?? null;
  const figures = load.data?.figures ?? null;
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
      { label: "Teslim edilen işlerden kalan", amount: state?.delivered ?? 0 },
      // A contract's fee charged and still open (ORTAK §17).
      { label: "Sözleşme bedelleri", amount: state?.contracts ?? 0 },
      { label: "Devir", amount: state?.opening ?? 0 },
      { label: "Elle yazılan borç", amount: state?.charges ?? 0 },
      // Only what it is made of is said.
    ].filter(({ amount }) => amount !== 0),
  };
  const status = useAccountStatus(balance);
  const owes = balance.balance > 0;
  const lastOrders = (load.data?.orders ?? []).slice(0, LAST);
  const objects = load.data?.objects ?? [];
  const known: readonly Known[] = [
    [
      term(objects.length === 1 ? "object" : "object.plural"),
      objects.length === 0
        ? null
        : objects.map((object, at) => (
            <Fragment key={object.id}>
              {at === 0 ? null : ", "}
              <Reference
                text={objectLead(object.code, object.name)}
                onOpen={open("object", object.id)}
              />
            </Fragment>
          )),
    ],
    [
      "Son ödeme",
      figures?.lastPayment == null ? null : paymentText(figures.lastPayment),
    ],
    [
      "Toplam ciro",
      (figures?.turnover ?? 0) === 0
        ? null
        : formatMoney(figures?.turnover ?? 0),
    ],
    ["Vergi ya da kimlik no", account?.tax_number ?? null],
    ["Vergi dairesi", account?.tax_office ?? null],
    [
      "Adres",
      [account?.address, account?.district, account?.city]
        .filter(Boolean)
        .join(", "),
    ],
    ["e-Fatura", account?.e_invoice === true ? "e-Fatura mükellefi" : null],
  ];
  const intake = (): void =>
    navigation.navigate({ view: "intake", customer: id });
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
    setCharge(null);
    setRound((value) => value + 1);
  };
  const sayCharge = useChargeNotice(reload);
  /**
   * A statement row opens its document (TASARIM §6): the work order, the invoice, the receipt,
   * the devir.
   */
  const rowOf = (line: StatementLine): StatementRow => ({
    id: line.id,
    date: line.date,
    type: line.type,
    document: {
      // One without a number leaves the cell empty; its row opens it.
      label: line.no,
      onOpen:
        line.document === "workOrder"
          ? () =>
              navigation.navigate({ view: "work-order", id: line.documentId })
          : line.document === "collection"
            ? () => print({ output: "receipt", record: line.documentId })
            : line.document === "contract"
              ? () =>
                  navigation.navigate({
                    view: "contract",
                    id: line.documentId,
                  })
              : line.document === "charge"
                ? () => setCharge(line.documentId)
                : () => setDialog("edit"),
    },
    about:
      line.about === null
        ? null
        : {
            label: line.about.label,
            ...(open("object", line.about.id) === undefined ||
            line.about.label === NO_OBJECT_CODE
              ? {}
              : { onOpen: open("object", line.about.id) as () => void }),
          },
    description: line.description,
    debit: line.debit,
    credit: line.credit,
    balance: line.balance,
  });
  // The newest first, as Hesap has them.
  const lastLines = (statement.data?.rows ?? [])
    .slice(-LAST)
    .toReversed()
    .map((line) => ({
      ...rowOf(line),
      onOpen:
        line.document === "workOrder"
          ? open("work-order", line.documentId)
          : undefined,
    }));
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
          {
            id: "charge",
            label: "Borç yaz",
            isWrite: true,
            onSelect: () => setDialog("charge"),
          },
          { id: "edit", label: "Düzenle", onSelect: () => setDialog("edit") },
          {
            id: "period",
            label: "Servis dökümü yazdır",
            onSelect: () => setDialog("period"),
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
                  {/* A closed account is said in the header alone. */}
                  {balance.balance === 0 &&
                  balance.parts.length === 0 ? null : (
                    <ContentCard title="Güncel borç" testId="customer-account">
                      <AccountState balance={balance} />
                    </ContentCard>
                  )}
                  {known.some(isKnown) ? (
                    <ContentCard title="Bilgiler">
                      <Facts of={known} />
                    </ContentCard>
                  ) : null}
                  {lastOrders.length === 0 ? null : (
                    <TableCard title="Son işler" testId="customer-last-jobs">
                      <DataTable<WorkOrderRow>
                        label="Son işler"
                        rows={lastOrders}
                        getRowKey={(row) => row.id}
                        onRowActivate={(row) =>
                          navigation.navigate({
                            view: "work-order",
                            id: row.id,
                          })
                        }
                        columns={orderColumns}
                      />
                    </TableCard>
                  )}
                  {lastLines.length === 0 ? null : (
                    <TableCard
                      title="Son hareketler"
                      testId="customer-last-movements"
                    >
                      <DataTable<Movement>
                        label="Son hareketler"
                        rows={lastLines}
                        getRowKey={(row) => row.id}
                        onRowActivate={(row) => row.document.onOpen?.()}
                        columns={MOVEMENT_COLUMNS}
                      />
                    </TableCard>
                  )}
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
                columns={objectColumns}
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
          ...(hasStorage
            ? [
                {
                  id: "storage",
                  label: term("custody.plural"),
                  count: (load.data?.kept ?? []).filter(
                    ({ closedOn }) => closedOn === null
                  ).length,
                  content: (
                    <DataTable<StoredItem>
                      label={term("custody.plural")}
                      rows={load.data?.kept ?? []}
                      getRowKey={(row) => row.id}
                      onRowActivate={(row) =>
                        profile.intake?.receives === "tyre-set"
                          ? navigation.navigate({
                              view: "storage-item",
                              id: row.id,
                            })
                          : row.objectId === null
                            ? undefined
                            : navigation.navigate({
                                view: "object",
                                id: row.objectId,
                                tab: "storage",
                              })
                      }
                      emptyMessage={`Rafta ${term("custody").toLocaleLowerCase("tr-TR")} yok.`}
                      columns={setColumns}
                    />
                  ),
                },
              ]
            : []),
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
                aboutLabel={identity.codeLabel}
                onRangeChange={setRange}
                onPrint={(chosen) =>
                  print({
                    output: "account-statement",
                    record: id,
                    params: periodDays(chosen),
                  })
                }
                onExport={(chosen) =>
                  excel({
                    output: "account-statement",
                    record: id,
                    params: periodDays(chosen),
                  })
                }
                isLoading={statement.isLoading}
                error={statement.error}
                onRetry={statement.reload}
                testId="customer-statement"
              />
            ),
          },
        ]}
      />
      {dialog === "edit" && account !== null ? (
        <ServiceRecordDialog
          record="account"
          fields={ACCOUNT_FIELDS}
          more={MORE_ACCOUNT_FIELDS}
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
      <ServiceStatementDialog
        isOpen={dialog === "period"}
        account={id}
        onClose={() => setDialog(null)}
      />
      {dialog === "remove" ? (
        <RemovalDialog type="account" id={id} onClose={() => setDialog(null)} />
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
      {dialog === "charge" && account !== null ? (
        <ChargeDialog
          party={account.name}
          today={todayIso()}
          onClose={() => setDialog(null)}
          onSave={async (written) => {
            const added = await call<string>("party.charge", {
              account: id,
              ...written,
            });
            await sayCharge(
              added,
              `${formatMoney(written.amount)} borç yazıldı.`,
              () =>
                call("party.charge.reverse", {
                  charge: added,
                  accept: ["collected"],
                })
            );
          }}
        />
      ) : null}
      {charge === null || account === null ? null : (
        <ChargeCard
          charge={charge}
          party={account.name}
          onClose={() => setCharge(null)}
          onDone={reload}
        />
      )}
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
/** Its card in the program's words, as the page and the intake say them: "Seri no", "IMEI". */
const deviceShape =
  (
    codeLabel: string
  ): NonNullable<ComponentProps<typeof ServiceRecordDialog>["shape"]> =>
  (definition) => {
    const words: Readonly<Record<string, string>> = {
      code: codeLabel,
      name: objectNameLabel(false),
      second_code: `İkinci ${inSentence(codeLabel)}`,
    };
    return {
      ...definition,
      fields: Object.fromEntries(
        Object.entries(definition.fields).map(([key, field]) => [
          key,
          { ...field, label: words[key] ?? field.label },
        ])
      ),
    };
  };

const dayOf = (day: string | null): string =>
  day === null ? "" : formatDate(day);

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
  const [tab, setTab] = usePageTab(
    { view: "object", id },
    initialTab,
    "history"
  );
  const [releasing, setReleasing] = useState<StoredItem | null>(null);
  const [isEditing, setEditing] = useState(false);
  const [isRemoving, setRemoving] = useState(false);
  const [card, setCard] = useState<"card" | "days" | null>(null);
  const [round, setRound] = useState(0);
  const hasStorage = has("safekeeping");
  const identity = objectIdentity(profile);
  // A vehicle's maintenance (its interval, its card) is a workshop's with Bakımı gelenler.
  const hasMaintenance =
    identity.isVehicle && profile.menu.includes("maintenance");
  // A tyre hotel takes a set in with its wizard (Takım kabul), the vehicle's plate filled in.
  const store = (code: string): void =>
    navigation.navigate({ view: "intake", code, object: id });
  // A program without an intake keeps its devices' cards here: their type and own fields.
  const isDevice = profile.intake === undefined;
  const device = useDevice(isDevice ? id : null, round);
  const { isVehicle } = identity;
  // A phone back from the customer: whether its last repair is still free, said above its history.
  const support = useLoad(
    () =>
      profile.qualityClasses === true
        ? call<Readonly<Record<string, SupportState>>>(
            "warranty.supportPeriod.list",
            { objects: [id] }
          ).catch(() => ({}) as Readonly<Record<string, SupportState>>)
        : Promise.resolve({} as Readonly<Record<string, SupportState>>),
    [id, round, profile.qualityClasses]
  ).data?.[id];
  const shape = useMemo(
    () => (isVehicle ? undefined : deviceShape(identity.codeLabel)),
    [isVehicle, identity.codeLabel]
  );
  const load = useLoad(async () => {
    const [objects, orders, kept, own] = await Promise.all([
      call<Page<ObjectRow>>("workorder.view.objects", { id }),
      listWorkOrders(call, { object: id, limit: 1000 }),
      hasStorage
        ? call<Page<StoredItem>>("safekeeping.view.list", {
            object: id,
            withReleased: true,
            limit: 1000,
          })
        : Promise.resolve({ rows: [] as StoredItem[], total: 0 }),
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
  const setColumns = useSetColumns(load.data?.kept ?? [], ["object"]);
  const object = load.data?.object ?? null;
  const own = load.data?.own ?? null;
  return (
    <>
      <RecordPage
        title={
          object === null
            ? term("object")
            : objectText({ objectCode: object.code, objectName: object.name })
        }
        {...(object === null
          ? {}
          : {
              ...(object.remaining === 0
                ? {}
                : {
                    status: {
                      label: `Kalan ${formatMoney(object.remaining)}`,
                      tone: "danger" as const,
                    },
                  }),
              meta: (
                <>
                  <Reference
                    text={object.owner}
                    onOpen={open("customer", object.ownerId)}
                  />
                  {[
                    object.code === NO_OBJECT_CODE ? object.code : null,
                    object.phone === "" ? null : formatPhone(object.phone),
                    object.meter === null
                      ? null
                      : `${object.meter.toLocaleString("tr-TR")} km`,
                    // No line of the head ends between the amount and its currency.
                    object.spent === 0
                      ? null
                      : `Toplam ${formatMoney(object.spent).replaceAll(" ", "\u00a0")}`,
                    support?.isActive === true
                      ? `Destek süresi: ${String(support.daysLeft)} gün kaldı`
                      : null,
                  ]
                    .filter((part) => part !== null)
                    .map((part) => ` · ${part}`)
                    .join("")}
                </>
              ),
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
                  onClick: () => store(object.code),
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
          // What was done to it is what its page is opened for.
          {
            id: "history",
            label: "Geçmiş",
            count: load.data?.orders.length ?? 0,
            frame: "cards" as const,
            content: (
              <TableCard>
                <VehicleHistory object={id} />
              </TableCard>
            ),
          },
          {
            id: "summary",
            label: "Özet",
            content:
              object === null ? null : (
                <>
                  <FactList>
                    {/* Its code, its name and its owner are the header's. */}
                    <Fact label={lastVisitLabel(profile.intake === undefined)}>
                      {dayOf(object.lastVisit)}
                    </Fact>
                    {factsOf([
                      ...(isVehicle && own !== null
                        ? ([
                            ["Model yılı", own.model_year?.toString() ?? ""],
                            ["Renk", own.color ?? ""],
                            ["Şasi no", own.vin ?? ""],
                            ["Muayene bitişi", dayOf(own.inspection_due_on)],
                            [
                              "Trafik sigortası bitişi",
                              dayOf(own.traffic_insurance_ends_on),
                            ],
                            ["Kasko bitişi", dayOf(own.casco_ends_on)],
                          ] as const)
                        : []),
                      ...(device.data === null
                        ? []
                        : ([
                            ["Tür", device.data.type.name],
                            ["Kurulum tarihi", dayOf(device.data.inServiceOn)],
                            [
                              "Garanti bitişi",
                              dayOf(device.data.warrantyEndsOn),
                            ],
                          ] as const)),
                    ])}
                    {profile.qualityClasses === true ? (
                      <SupportPeriodFacts object={object.id} />
                    ) : null}
                    {device.data === null ? null : (
                      <DeviceFacts device={device.data} />
                    )}
                  </FactList>
                  {hasMaintenance ? (
                    <VehicleMaintenance object={object.id} />
                  ) : null}
                </>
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
                        <DataTable<StoredItem>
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
                          columns={setColumns}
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
          {...(shape === undefined ? {} : { shape })}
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
          label={releasing.label}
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

export type { Account, StatementLine };
export { CustomerPage, CustomersPage, Facts, INVOICE_FIELDS, ObjectPage };
