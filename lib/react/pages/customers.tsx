import {
  AccountState,
  ContentCard,
  formatBalance,
  ListPage,
  RecordPage,
  StatementTable,
  TableCard,
  useAccountStatus,
  useNavigation,
} from "@handijitcom/app-kit/react";
import type { StatementRange, StatementRow } from "@handijitcom/app-kit/react";
import {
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
  UIVariant,
} from "@handijitcom/ui";
import type { DataTableColumn, MenuItem } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import {
  Reference,
  sayError,
  sentenceOf,
  todayIso,
  useLoad,
  useOpen,
  useService,
} from "../kit";
import type { Page } from "../kit";
import { ServiceRecordDialog } from "../record-dialog";
import type { ServiceRoute } from "../routes";
import { ObjectDeferredWork, useObjectDeferred } from "./deferred-work";
import { SupportPeriodValue } from "./support-period";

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
import type { AccountStateRow } from "./account";
import { usePrintCard, VehicleMaintenance } from "./maintenance";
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
  readonly title: string;
  readonly due_on: string | null;
  readonly status: string;
  readonly phone: string | null;
};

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
        const status = workOrderStatus(row.status);
        return <StatusBadge tone={status.tone}>{status.label}</StatusBadge>;
      },
    },
    {
      key: "total",
      label: "Tutar",
      isMoney: true,
      render: (row) => formatMoney(row.total),
    },
  ];
};

/**
 * Müşteriler ve araçlar (ListPage): the customers, their objects and the follow-ups (recalls), one
 * search each; a customer's row opens the customer, an object's the object.
 */
const CustomersPage = ({
  tab: initial,
}: {
  readonly tab?: string;
}): ReactElement => {
  const { call, term, lower, profile, print } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const open = useOpen();
  // Every customer is a cari (ORTAK §17): the list has its debtors beside it.
  const tabs = profile.customerTabs
    .filter((each) =>
      ["customers", "objects", "recalls", "quotes", "contracts"].includes(each)
    )
    .flatMap((each) => (each === "customers" ? [each, "debtors"] : [each]));
  const [tab, setTab] = useState(initial ?? tabs[0] ?? "customers");
  const [search, setSearch] = useState("");
  const [isAdding, setAdding] = useState(false);
  const [round, setRound] = useState(0);
  const counts = useLoad(async () => {
    const hasContracts = profile.customerTabs.includes("contracts");
    const hasQuotes = profile.customerTabs.includes("quotes");
    const [accounts, objects, recalls, debtors, contracts, quotes] =
      await Promise.all([
        call<Page<unknown>>("party.account:list", { limit: 1 }),
        call<Page<unknown>>("workorder.view.objects", { limit: 1 }),
        call<Page<unknown>>("recall.recall:list", {
          filters: { status: ["listed", "invited"] },
          limit: 1,
        }).catch(() => ({ rows: [], total: 0 })),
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
  const accounts = useLoad(
    () =>
      tab === "customers"
        ? call<Page<Account>>("party.account:list", {
            ...(search === "" ? {} : { search }),
            limit: 200,
          })
        : Promise.resolve({ rows: [] as Account[], total: 0 }),
    [tab, search, round]
  );
  const objects = useLoad(
    () =>
      tab === "objects"
        ? call<Page<ObjectRow>>("workorder.view.objects", {
            ...(search === "" ? {} : { search }),
            limit: 200,
          })
        : Promise.resolve({ rows: [] as ObjectRow[], total: 0 }),
    [tab, search, round]
  );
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
  const debtors = useLoad(
    () =>
      tab === "debtors"
        ? call<Page<Debtor>>("billing.debtors", {
            ...(search === "" ? {} : { search }),
            limit: 200,
          })
        : Promise.resolve({ rows: [] as Debtor[], total: 0 }),
    [tab, search, round]
  );
  const recalls = useLoad(
    () =>
      tab === "recalls"
        ? call<Page<Recall>>("recall.recall:list", {
            filters: { status: ["listed", "invited"] },
            ...(search === "" ? {} : { search }),
            limit: 200,
          })
        : Promise.resolve({ rows: [] as Recall[], total: 0 }),
    [tab, search, round]
  );
  const current =
    tab === "customers"
      ? accounts
      : tab === "debtors"
        ? debtors
        : tab === "objects"
          ? objects
          : recalls;
  const rowsCount = current.data?.rows.length ?? 0;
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
  const markInvited = async (row: Recall): Promise<void> => {
    try {
      await call("recall.markInvited", { id: row.id, version: row.version });
      toast.success("Arandı olarak işaretlendi.");
      setRound((value) => value + 1);
    } catch (error) {
      toast.error(sayError(error));
    }
  };
  const moreActions: MenuItem[] =
    tab === "recalls"
      ? [
          {
            id: "call-list",
            label: "Arama listesini yazdır",
            onSelect: () =>
              void print({ output: "call-list", record: "all", params: {} }),
          },
          {
            id: "scan",
            label: "Listeyi yenile",
            onSelect: () =>
              void call<{ added: number }>("recall.scan", {}).then(
                (done) => {
                  toast.success(
                    `${String(done.added)} yeni ${lower("recall")} listelendi.`
                  );
                  setRound((value) => value + 1);
                },
                (error: unknown) => toast.error(sayError(error))
              ),
          },
        ]
      : [];
  const title =
    profile.labels?.customers ?? `Müşteriler ve ${lower("object.plural")}`;
  const tabsProp = {
    items: tabs.map((id) => ({
      id,
      label: label(id),
      count: (counts.data as Record<string, number> | null)?.[id] ?? 0,
    })),
    activeId: tab,
    onChange: (id: string) => {
      setTab(id);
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
        primaryAction={{
          label: "Yeni müşteri",
          onClick: () => setAdding(true),
        }}
        // A strip of one tab is no choice (TASARIM §3: 2–7 tabs): a profile of customers only
        // shows the list without one.
        {...(tabs.length < 2 ? {} : { tabs: tabsProp })}
        search={{
          value: search,
          onChange: setSearch,
          placeholder:
            tab === "objects"
              ? `${sentenceOf(searchHintOf(profile.intake))}, müşteri ya da telefon`
              : "Ad ya da telefon",
        }}
        moreActions={moreActions}
        isLoading={current.isLoading}
        error={current.error}
        onRetry={current.reload}
        isEmpty={rowsCount === 0}
        isFiltered={search !== ""}
        onClearFilter={() => setSearch("")}
        empty={
          tab === "debtors"
            ? {
                title: "Borçlu müşteri yok.",
                description: `${sentenceOf(lower("workOrder.dat"))} eklenen her kalem müşterinin borcudur; ödenmeyen borçlar burada listelenir.`,
              }
            : tab === "recalls"
              ? {
                  title: "Aranacak kimse yok.",
                  description: `Bakımı yaklaşan ${lower("object.plural")} ve ertelenen işler burada listelenir.`,
                }
              : tab === "objects"
                ? {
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
                  row.phone === null ? "–" : formatPhone(row.phone),
              },
              {
                key: "email",
                label: "E-posta",
                render: (row) => row.email ?? "–",
              },
              {
                key: "balance",
                label: "Borç",
                // "X TL borçlu", "X TL alacaklı" or "—": the state in words, not a bare amount.
                isNumeric: true,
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
                label: profile.intake.codeLabel,
                isAlwaysVisible: true,
                render: (row) => row.code,
              },
              {
                key: "name",
                label: intakeNameLabel(profile.intake.isVehicle),
                render: (row) => row.name || "–",
              },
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
                  row.phone === "" ? "–" : formatPhone(row.phone),
              },
              {
                key: "last",
                label: "Son gelişi",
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
            onRowActivate={(row) => void markInvited(row)}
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
                  row.phone === null ? "–" : formatPhone(row.phone),
              },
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
                  const status = recallStatus(row.status);
                  return (
                    <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
                  );
                },
              },
            ]}
          />
        )}
      </ListPage>
      {isAdding ? (
        <ServiceRecordDialog
          record="account"
          fields={NEW_ACCOUNT_FIELDS}
          title="Yeni müşteri"
          initial={{ kind: "individual" }}
          onClose={() => setAdding(false)}
          onSaved={(row) => {
            setAdding(false);
            navigation.navigate({ view: "customer", id: row.id });
          }}
        />
      ) : null}
    </>
  );
};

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
  const [tab, setTab] = useState(initialTab ?? "summary");
  const [dialog, setDialog] = useState<"edit" | "invoice" | "collect" | null>(
    null
  );
  const [round, setRound] = useState(0);
  const [range, setRange] = useState<StatementRange>(statementRange);
  const orderColumns = useOrderColumns("customer");
  const load = useLoad(async () => {
    const [account, objects, orders, state] = await Promise.all([
      call<Account>("party.account:get", id),
      call<Page<ObjectRow>>("workorder.view.objects", {
        owner: id,
        limit: 100,
      }),
      listWorkOrders(call, { account: id, limit: 200 }),
      call<AccountStateRow>("billing.account.state", { account: id }),
    ]);
    return { account, objects: objects.rows, orders: orders.rows, state };
  }, [id, round]);
  const statement = useLoad(
    () =>
      tab === "account"
        ? call<{ rows: StatementLine[] }>("billing.statement", {
            account: id,
            from: range.from,
            to: range.to,
          })
        : Promise.resolve({ rows: [] as StatementLine[] }),
    [id, round, tab, range.from, range.to]
  );
  const account = load.data?.account ?? null;
  const state = load.data?.state ?? null;
  const balance = {
    balance: state?.balance ?? account?.balance ?? 0,
    dueDate: state?.dueDate ?? null,
    today: todayIso(),
    parts: [
      { label: "Atölyede devam eden işler", amount: state?.workshop ?? 0 },
      { label: "Teslim edilmiş", amount: state?.delivered ?? 0 },
      ...((state?.opening ?? 0) > 0
        ? [{ label: "Devir", amount: state?.opening ?? 0 }]
        : []),
    ],
  };
  const status = useAccountStatus(balance);
  const owes = balance.balance > 0;
  const intake = (): void => navigation.navigate({ view: "intake" });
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
              ? () => void print({ output: "receipt", record: line.documentId })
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
            : { label: profile.intake.title, onClick: intake }
        }
        actions={[
          ...(owes
            ? [{ id: "intake", label: profile.intake.title, onSelect: intake }]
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
              void print({
                output: "period-report",
                record: id,
                params: monthOf(),
              }),
          },
          {
            id: "period-excel",
            label: "Bu ayın servis dökümünü Excel'e aktar",
            onSelect: () =>
              void excel({
                output: "period-report",
                record: id,
                params: monthOf(),
              }),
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
                    label: profile.intake.codeLabel,
                    isAlwaysVisible: true,
                    render: (row) => row.code,
                  },
                  {
                    key: "name",
                    label: intakeNameLabel(profile.intake.isVehicle),
                    render: (row) => row.name || "–",
                  },
                  {
                    key: "last",
                    label: "Son gelişi",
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
                range={range}
                onRangeChange={setRange}
                onPrint={(chosen) =>
                  void print({
                    output: "account-statement",
                    record: id,
                    params: { from: chosen.from, to: chosen.to },
                  })
                }
                onExport={(chosen) =>
                  void excel({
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
  const [round, setRound] = useState(0);
  const orderColumns = useOrderColumns("object");
  const hasStorage = has("safekeeping");
  // A vehicle's maintenance (its interval, its card) is a workshop's with Bakımı gelenler.
  const hasMaintenance =
    profile.intake.isVehicle && profile.menu.includes("maintenance");
  // A tyre hotel takes a set in with its wizard (Takım kabul), the vehicle's plate filled in.
  const store = (code: string): void =>
    navigation.navigate({ view: "intake", code });
  // The work its customer put off (ux/oto-servis.md 1.2: "Ertelenen işler" on its page).
  const deferred = useObjectDeferred(id);
  const load = useLoad(async () => {
    const [objects, orders, kept] = await Promise.all([
      call<Page<ObjectRow>>("workorder.view.objects", { limit: 500 }),
      listWorkOrders(call, { object: id, limit: 200 }),
      hasStorage
        ? call<Page<KeptItem>>("safekeeping.item:list", {
            filters: { object: [id] },
            limit: 50,
          }).catch(() => ({ rows: [] as KeptItem[], total: 0 }))
        : Promise.resolve({ rows: [] as KeptItem[], total: 0 }),
    ]);
    return {
      object: objects.rows.find((row) => row.id === id) ?? null,
      orders: orders.rows,
      kept: kept.rows,
    };
  }, [id, round, hasStorage]);
  const object = load.data?.object ?? null;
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
                  onSelect: () => void printCard(object.id),
                },
              ]
            : []),
          ...(hasStorage &&
          profile.intake.receives === "tyre-set" &&
          object !== null
            ? [
                {
                  id: "store",
                  label: `${term("custody")} al`,
                  onSelect: () => store(object.code),
                },
              ]
            : []),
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
                      label={profile.intake.codeLabel}
                      value={object.code}
                    />
                  </FormGridItem>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label={intakeNameLabel(profile.intake.isVehicle)}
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
                      label="Son gelişi"
                      value={
                        object.lastVisit === null
                          ? "–"
                          : formatDate(object.lastVisit)
                      }
                    />
                  </FormGridItem>
                  {profile.qualityClasses === true ? (
                    <FormGridItem span={12}>
                      <SupportPeriodValue object={object.id} />
                    </FormGridItem>
                  ) : null}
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
          {
            id: "deferred",
            label: "Ertelenen işler",
            count: deferred.rows.length,
            content: <ObjectDeferredWork rows={deferred.rows} />,
          },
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
                      {...(profile.intake.receives === "tyre-set" &&
                      object !== null
                        ? {
                            toolbar: (
                              <Button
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
                          description={`${profile.intake.title} ile rafa koyun; etiketi yazıcıya gider.`}
                        />
                      ) : (
                        <DataTable<KeptItem>
                          label={term("custody.plural")}
                          rows={load.data?.kept ?? []}
                          getRowKey={(row) => row.id}
                          onRowActivate={(row) =>
                            profile.intake.receives === "tyre-set"
                              ? navigation.navigate({
                                  view: "storage-item",
                                  id: row.id,
                                })
                              : row.status === "stored" ||
                                  row.status === "received" ||
                                  row.status === "out"
                                ? setReleasing(row)
                                : // A set handed back: its delivery slip again.
                                  void print({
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
