import { EVERY_DAY } from "@handijitcom/app-kit";
import type { Period } from "@handijitcom/app-kit";
import {
  formatPrice,
  formatQuantity,
  ProgramRefusalError,
} from "@handijitcom/app-kit";
import {
  ContentCard,
  ListPage,
  RecordPage,
  TableCard,
  useLanding,
  useNavigation,
  WriteButton,
  WriteFormDialog,
  PeriodPicker,
  useTabState,
} from "@handijitcom/app-kit/react";
import type { Kurus } from "@handijitcom/decimal";
import { formatCashDifference } from "@handijitcom/domain-treasury";
import type { SessionSummary } from "@handijitcom/domain-treasury";
import { CashCloseWizard } from "@handijitcom/domain-treasury/react";
import type { CashClosePort } from "@handijitcom/domain-treasury/react";

import {
  Button,
  ChipGroup,
  ConfirmDialog,
  DataTable,
  Field,
  FormGrid,
  FormGridItem,
  formatDate,
  formatMoney,
  Input,
  Modal,
  MoneyInput,
  ReadOnlyValue,
  toast,
  TotalsList,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { DataTableColumn } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useEffect, useRef, useState } from "react";

import {
  DayField,
  sayError,
  todayIso,
  useLoad,
  useOpen,
  useRows,
  useService,
  isNarrowed,
  periodDays,
} from "../kit";
import { ListFilter } from "../list-filter";
import type { ServiceRoute } from "../routes";
import { useBrandClaims } from "./brand-claims";
import { CancelPaymentDialog, CollectFor } from "./account";
import type { AccountStateRow } from "./account";
import { useEInvoice } from "./e-invoice";
import { invoiceBadge } from "./invoice-badge";
import {
  useCollectionColumns,
  useInvoiceColumns,
  useMoneyColumns,
} from "./money-columns";
import type { Collection, Invoice, Money, Unpaid } from "./money-columns";

/** A closed day of a till (`billing.cashSession.closed`). */
type ClosedDay = {
  readonly id: string;
  readonly date: string;
  readonly account: string;
  readonly counted: number;
  readonly difference: number;
  /** What deleted customers and vehicles took out of the day after it closed. */
  readonly removed: number;
  /** Its till's last closed day: the one that may be opened again. */
  readonly isLast: number;
};

/** What an invoice is of, and the sums before its subtotal (`billing.invoice.lines`). */
type InvoiceLines = {
  readonly lines: readonly {
    readonly id: string;
    readonly description: string;
    readonly quantity: number;
    readonly unit: string | null;
    readonly unit_price: number;
    readonly amount: number;
  }[];
  readonly before: readonly {
    readonly label: string;
    readonly amount: number;
  }[];
};

const TABS = [
  { id: "invoices", label: "Faturalar" },
  { id: "unpaid", label: "Ödenmemiş" },
  { id: "collections", label: "Tahsilatlar" },
  { id: "money", label: "Kasa ve banka" },
] as const;

/** What says the sum of a tab's list. */
const TOTALS: Readonly<Record<string, string>> = {
  invoices: "billing.invoiceTotals",
  unpaid: "billing.unpaidTotals",
  collections: "workorder.view.collectionTotals",
  money: "billing.movementTotals",
};
type Totals = {
  readonly count: number;
  readonly amount: number;
  readonly open: number;
  /** Of the invoices alone: how many rows of the list are cancelled ones. */
  readonly cancelled?: number;
  readonly in: number;
  readonly out: number;
};
/** "40 fatura · 142.300,00 TL · kalan 21.480,00 TL · 1 iptal". */
const totalsText = (tab: string, sums: Totals): string => {
  const count = sums.count.toLocaleString("tr-TR");
  if (tab === "money")
    return `${count} hareket · giren ${formatMoney(sums.in)} · çıkan ${formatMoney(sums.out)}`;
  if (tab === "collections")
    return `${count} tahsilat · ${formatMoney(sums.amount)}`;
  return `${count} ${tab === "unpaid" ? "kayıt" : "fatura"} · ${formatMoney(sums.amount)}${
    sums.open === 0 ? "" : ` · kalan ${formatMoney(sums.open)}`
  }${(sums.cancelled ?? 0) === 0 ? "" : ` · ${String(sums.cancelled)} iptal`}`;
};

/**
 * Kasa ve faturalar (ListPage): the invoices (all, unpaid), the collections, every movement of
 * the till and the bank (the staff's payments and the business's staff costs among them); the
 * page's action is the day's cash close (a wizard).
 */
const BillingPage = ({
  tab: initial,
  isToday = false,
  till,
  report,
}: {
  readonly tab?: string;
  /** The till's day closed just now, whose report is shown once. */
  readonly report?: string;
  /** Kasa ve banka with the till's or the bank's movements only. */
  readonly till?: "cash" | "bank";
  /** Tahsilatlar opens on today's. */
  readonly isToday?: boolean;
}): ReactElement => {
  const { call, print, has, lower, profile } = useService();
  const navigation = useNavigation<ServiceRoute>();
  // The route holds the tab: what heads the page stays while its lists change.
  const tab = initial ?? "invoices";
  const shownReport = useRef<string | null>(null);
  useEffect(() => {
    if (report === undefined || shownReport.current === report) return;
    shownReport.current = report;
    void print({ output: "cash-close", record: report });
    navigation.replace({ view: "billing", tab });
  }, [report, print, navigation, tab]);
  const [isListingClosed, setListingClosed] = useState(false);
  const [cancelling, setCancelling] = useState<Collection | null>(null);
  const [entering, setEntering] = useState<"in" | "out" | null>(null);
  const [removing, setRemoving] = useState<Money | null>(null);
  const [search, setSearch] = useTabState("search", "");
  const [round, setRound] = useState(0);
  const asked = { search };
  // Every day until the user narrows it; today's only while the route asks for them.
  const [chosen, setChosen] = useTabState<Period>("period", EVERY_DAY);
  const period = isToday ? { from: todayIso(), to: todayIso() } : chosen;
  const setPeriod = (next: Period): void => {
    setChosen(next);
    // Asked for today's again (Bugün's figure), it opens on today's again.
    if (isToday) navigation.replace({ view: "billing", tab });
  };
  const takenOn = periodDays(period);
  const days = { ...asked, ...takenOn };
  const ofTill: { readonly till?: "cash" | "bank" } =
    tab === "money" && till !== undefined ? { till } : {};
  /** The till's and the bank's movements together again. */
  const showAll = (): void =>
    navigation.replace({ view: "billing", tab: "money" });
  const invoices = useRows<Invoice>(
    "billing.invoice:list",
    { ...asked, ...(isNarrowed(period) ? { filters: { date: takenOn } } : {}) },
    [round]
  );
  const unpaid = useRows<Unpaid>("billing.unpaid", days, [round]);
  const collections = useRows<Collection>("workorder.view.collections", days, [
    round,
  ]);
  const money = useRows<Money>("billing.movements", { ...days, ...ofTill }, [
    round,
    till,
  ]);
  const sums = useLoad(
    () =>
      TOTALS[tab] === undefined
        ? Promise.resolve(null)
        : call<Totals>(TOTALS[tab], {
            ...(search === "" ? {} : { search }),
            ...takenOn,
            ...ofTill,
          }).then((read) => ({ of: tab, text: totalsText(tab, read) })),
    [tab, round, search, period.from, period.to, till]
  );
  const held = useLoad(
    () =>
      call<{ cash: number; bank: number; pos: number }>(
        "billing.cash.balances",
        {}
      ),
    [round]
  );
  const takeBack = async (row: Money): Promise<void> => {
    try {
      await call("billing.cash.takeBack", { movement: row.id });
      toast.success("Silindi; bakiye düzeldi.");
    } catch (cause) {
      toast.error(sayError(cause));
    }
    setRemoving(null);
    setRound((value) => value + 1);
  };
  // Marka hakedişi (the warranty module's): a month's claims by brand.
  const claims = useBrandClaims({
    isRead: has("warranty"),
    search,
    round,
    onChanged: () => setRound((value) => value + 1),
  });
  const tabs = [
    ...TABS,
    ...(has("warranty") ? [{ id: "claims", label: "Marka hakedişi" }] : []),
  ];
  // None until read: a tab never shows a false 0.
  const counts: Readonly<Record<string, number | null | undefined>> = {
    invoices: invoices.data?.total,
    unpaid: unpaid.data?.total,
    collections: collections.data?.total,
    money: money.data?.total,
    claims: claims.load.data?.rows.length,
  };
  const rows: readonly Unpaid[] = (tab === "unpaid" ? unpaid : invoices).rows;
  const invoiceColumns = useInvoiceColumns(rows, tab === "unpaid");
  const collectionColumns = useCollectionColumns(
    collections.rows,
    setCancelling
  );
  const moneyColumns = useMoneyColumns(money.rows, setRemoving);
  const current =
    tab === "claims"
      ? claims.load
      : tab === "collections"
        ? collections
        : tab === "money"
          ? money
          : tab === "unpaid"
            ? unpaid
            : invoices;
  return (
    <>
      <ListPage
        title="Kasa ve faturalar"
        // The line is there before its figures: the tabs under it never move.
        subtitle={
          held.data === null
            ? "\u00a0"
            : [
                `Kasada ${formatMoney(held.data.cash)}`,
                `Bankada ${formatMoney(held.data.bank)}`,
                ...(held.data.pos === 0
                  ? []
                  : [`Karttan gelecek ${formatMoney(held.data.pos)}`]),
              ].join(" · ")
        }
        primaryAction={{
          label: "Gün sonu",
          // A tab of its own: the menu's "Kasa ve faturalar" leads back to the list.
          onClick: () =>
            navigation.navigate({ view: "billing", tab: "cash", from: tab }),
        }}
        tabs={{
          items: tabs.map((each) => ({
            id: each.id,
            label: each.label,
            count: counts[each.id] ?? null,
          })),
          activeId: tab,
          onChange: (id) => {
            setSearch("");
            setPeriod(EVERY_DAY);
            navigation.replace({ view: "billing", tab: id });
          },
        }}
        search={{
          value: search,
          onChange: setSearch,
          placeholder:
            tab === "money"
              ? "Müşteri, kişi ya da açıklama"
              : tab === "collections"
                ? `Müşteri, ${lower("workOrder")} no ya da ${lower("object")}`
                : tab === "claims"
                  ? `Müşteri ya da ${lower("workOrder")} no`
                  : tab === "unpaid"
                    ? `Fatura ya da iş no, müşteri ya da ${lower("object")}`
                    : `Fatura no, müşteri ya da ${lower("object")}`,
        }}
        isLoading={current.isLoading && current.data === null}
        {...("foot" in current
          ? current.rows.length > 0 && sums.data?.of === tab
            ? {
                footer: { ...current.foot.footer, count: sums.data.text },
              }
            : current.foot
          : {})}
        error={current.error}
        onRetry={current.reload}
        isEmpty={
          tab === "claims"
            ? claims.rows.length === 0
            : tab === "collections"
              ? collections.rows.length === 0
              : tab === "money"
                ? money.rows.length === 0
                : rows.length === 0
        }
        isFiltered={
          search !== "" || isNarrowed(period) || ofTill.till !== undefined
        }
        onClearFilter={() => {
          setSearch("");
          setPeriod(EVERY_DAY);
          if (ofTill.till !== undefined) showAll();
        }}
        empty={
          tab === "claims"
            ? {
                title: "Bu ay garantili iş yok.",
                description: `Garantili ${lower("workOrder")} bitince markanın hakediş satırı burada listelenir.`,
              }
            : tab === "money"
              ? {
                  title: "Kasa ve banka hareketi yok.",
                  description:
                    "Tahsilatlar, ödemeler, kira ve elektrik gibi giderler burada listelenir.",
                }
              : tab === "collections"
                ? {
                    title: "Tahsilat yok.",
                    description:
                      "Faturadan tahsil edilen ödemeler burada listelenir.",
                  }
                : tab === "unpaid"
                  ? {
                      title: "Ödenmemiş iş yok.",
                      description: "Biten işlerin hepsi tahsil edildi.",
                    }
                  : {
                      title: "Henüz fatura yok.",
                      description: `${profile.intake === undefined ? "İşi bitir" : "Teslim et"} penceresinde Fatura kes işaretlenince kesilir.`,
                    }
        }
        // A closed day's report is printed again from here.
        {...(tab === "money"
          ? {
              actions: (
                <>
                  {(["in", "out"] as const).map((direction) => (
                    <WriteButton
                      key={direction}
                      type="button"
                      variant={UIVariant.SECONDARY}
                      onClick={() => setEntering(direction)}
                    >
                      {direction === "in" ? "Para girişi" : "Para çıkışı"}
                    </WriteButton>
                  ))}
                  <Button
                    type="button"
                    variant={UIVariant.SECONDARY}
                    onClick={() => setListingClosed(true)}
                  >
                    Kasa kapanışları
                  </Button>
                </>
              ),
            }
          : {})}
        // Marka hakedişi's month and brand stand at the title's right.
        {...(tab === "claims" ? { actions: claims.actions } : {})}
        testId="billing"
      >
        {tab !== "claims" ? (
          <div className="hd-service-filter">
            <PeriodPicker value={period} onChange={setPeriod} />
            {tab === "money" && till !== undefined ? (
              <ListFilter
                group="Kasa / banka"
                label={till === "cash" ? "Kasa" : "Banka"}
                onRemove={showAll}
              />
            ) : null}
          </div>
        ) : null}
        {tab === "claims" ? (
          claims.view
        ) : tab === "money" ? (
          <DataTable<Money>
            label="Kasa ve banka"
            rows={money.rows}
            getRowKey={(row) => row.id}
            columns={moneyColumns}
          />
        ) : tab === "collections" ? (
          <DataTable<Collection>
            label="Tahsilatlar"
            rows={collections.rows}
            getRowKey={(row) => row.id}
            onRowActivate={(row) =>
              print({ output: "receipt", record: row.id })
            }
            columns={collectionColumns}
          />
        ) : (
          <DataTable<Unpaid>
            label={tab === "unpaid" ? "Ödenmemiş" : "Faturalar"}
            rows={rows}
            // A job of two payers owes once for each.
            getRowKey={(row) =>
              row.code === undefined ? row.id : `${row.id} ${row.payer}`
            }
            onRowActivate={(row) =>
              navigation.navigate({
                view: row.code === undefined ? "invoice" : "work-order",
                id: row.id,
              })
            }
            columns={invoiceColumns}
          />
        )}
      </ListPage>
      {entering === null ? null : (
        <TillEntryDialog
          direction={entering}
          onClose={() => setEntering(null)}
          onSaved={() => {
            setEntering(null);
            setRound((value) => value + 1);
          }}
        />
      )}
      {removing === null ? null : (
        <ConfirmDialog
          isOpen
          variant="destructive"
          title="Bu hareket silinsin mi?"
          description={`${removing.description} · ${formatMoney(Math.abs(removing.amount))}. Kapanmış bir günün hareketi bugünün tarihiyle geri alınır.`}
          confirmLabel="Sil"
          onConfirm={() => takeBack(removing)}
          onClose={() => setRemoving(null)}
        />
      )}
      {isListingClosed ? (
        <ClosedDaysDialog onClose={() => setListingClosed(false)} />
      ) : null}
      {cancelling === null ? null : (
        <CancelPaymentDialog
          payment={cancelling}
          customer={cancelling.customer}
          onClose={() => setCancelling(null)}
          onDone={() => setRound((value) => value + 1)}
        />
      )}
    </>
  );
};

/** Para girişi / Para çıkışı (FormDialog 480): how much, what for, the day and where. */
const TillEntryDialog = ({
  direction,
  onClose,
  onSaved,
}: {
  readonly direction: "in" | "out";
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { ask } = useService();
  const isIn = direction === "in";
  const [amount, setAmount] = useState<number | null>(null);
  const [description, setDescription] = useState("");
  const [date, setDate] = useState(todayIso());
  const [method, setMethod] = useState("cash");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const submit = async (): Promise<void> => {
    if (amount === null || amount <= 0) {
      setError("Tutarı yazın.");
      return;
    }
    if (description.trim() === "") {
      setError("Ne için olduğunu yazın.");
      return;
    }
    setSaving(true);
    try {
      const done = await ask("billing.cash.record", {
        direction,
        amount,
        description,
        date,
        method,
      });
      if (done !== undefined) {
        toast.success(
          `${formatMoney(amount)} ${method === "cash" ? "kasaya" : "bankaya"} ${isIn ? "giriş" : "çıkış"} yazıldı.`
        );
        onSaved();
        return;
      }
    } catch (cause) {
      setError(sayError(cause));
    }
    setSaving(false);
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={isIn ? "Para girişi" : "Para çıkışı"}
      submitLabel="Kaydet"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      size="compact"
      testId="till-entry"
    >
      <FormGrid>
        <FormGridItem span={6}>
          <Field label="Tutar" isRequired>
            {(props) => (
              <MoneyInput
                {...props}
                minorDigits={2}
                value={amount}
                onChange={setAmount}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={6}>
          <DayField label="Gün" isRequired value={date} onChange={setDate} />
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label="Ne için" isRequired>
            {(props) => (
              <Input
                {...props}
                placeholder={
                  isIn ? "Kasaya konan para" : "Kira, elektrik, yemek"
                }
                value={description}
                onChange={(event) => setDescription(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label={isIn ? "Nereye" : "Nereden"}>
            {(props) => (
              <ChipGroup<string>
                id={props.id}
                label={isIn ? "Nereye" : "Nereden"}
                options={[
                  { value: "cash", label: "Kasa" },
                  { value: "wire_transfer", label: "Banka" },
                ]}
                value={method}
                onChange={(next) => {
                  if (next !== null) setMethod(next);
                }}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

/** Kasa kapanışları: the closed days, newest first; a row opens its report, ready to print again. */
const ClosedDaysDialog = ({
  onClose,
}: {
  readonly onClose: () => void;
}): ReactElement => {
  const { call, open } = useService();
  const [round, setRound] = useState(0);
  const load = useLoad(
    () => call<readonly ClosedDay[]>("billing.cashSession.closed", {}),
    [round]
  );
  const reopen = async (row: ClosedDay): Promise<void> => {
    try {
      await call("billing.cashSession.reopen", { session: row.id });
      toast.success(
        `${formatDate(row.date)} gün sonu geri alındı; yeniden sayabilirsiniz.`
      );
    } catch (cause) {
      toast.error(sayError(cause));
    }
    setRound((value) => value + 1);
  };
  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Kasa kapanışları"
      closeLabel="Kapat"
      size="document"
      testId="closed-days"
    >
      <DataTable<ClosedDay>
        label="Kasa kapanışları"
        rows={load.data ?? []}
        isLoading={load.isLoading && load.data === null}
        error={load.error}
        emptyMessage="Kapanmış gün yok."
        getRowKey={(row) => row.id}
        onRowActivate={async (row) => {
          if (await open([{ output: "cash-close", record: row.id }])) onClose();
        }}
        columns={[
          {
            key: "date",
            label: "Gün",
            isAlwaysVisible: true,
            render: (row) => formatDate(row.date),
          },
          { key: "account", label: "Kasa", render: (row) => row.account },
          {
            key: "counted",
            label: "Sayılan",
            isMoney: true,
            readOnly: "final" as const,
            render: (row) => formatMoney(row.counted),
          },
          {
            key: "difference",
            label: "Fark",
            align: "end",
            isAlwaysVisible: true,
            render: (row) => formatCashDifference(row.difference),
          },
          // Only when a deleted customer or vehicle had money in one of the days.
          ...((load.data ?? []).some(({ removed }) => removed !== 0)
            ? [
                {
                  key: "removed",
                  label: "Sonradan silinen kayıtlar",
                  isMoney: true,
                  readOnly: "log" as const,
                  render: (row: ClosedDay) => formatMoney(row.removed),
                },
              ]
            : []),
          {
            key: "actions",
            srLabel: "İşlemler",
            isPrintHidden: true,
            render: (row) =>
              row.isLast === 1 ? (
                <WriteButton
                  type="button"
                  variant={UIVariant.SECONDARY}
                  size={UISize.SMALL}
                  onClick={() => reopen(row)}
                >
                  Geri al
                </WriteButton>
              ) : null,
          },
        ]}
      />
    </Modal>
  );
};

/** The rows of an invoice, as its paper lists them; VAT stands in the totals only. */
const LINE_COLUMNS: DataTableColumn<InvoiceLines["lines"][number]>[] = [
  {
    key: "description",
    isWrapped: true,
    className: "hd-service-words",
    label: "Açıklama",
    isAlwaysVisible: true,
    render: (row) => row.description,
  },
  {
    key: "quantity",
    label: "Miktar",
    align: "end",
    render: (row) =>
      formatQuantity(row.quantity as never, 2, row.unit ?? undefined),
  },
  {
    key: "unitPrice",
    label: "Birim fiyat",
    align: "end",
    render: (row) => formatPrice(row.unit_price as never),
  },
  {
    key: "amount",
    label: "Tutar",
    isMoney: true,
    render: (row) => formatMoney(row.amount),
  },
];

/** An invoice (RecordPage): its lines, its amounts, what is left, the collection and the printout. */
const InvoicePage = ({ id }: { readonly id: string }): ReactElement => {
  const { call, term, print } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const open = useOpen();
  const [isPaying, setPaying] = useState(false);
  const [isCancelling, setCancelling] = useState(false);
  const [round, setRound] = useState(0);
  const load = useLoad(async () => {
    const invoice = await call<Invoice>("billing.invoice:get", id);
    const content = await call<InvoiceLines>("billing.invoice.lines", {
      invoice: id,
    });
    const order =
      invoice.work_order === null
        ? null
        : await call<{ code: string }>(
            "workorder.work-order:get",
            invoice.work_order
          ).catch(() => null);
    // Tahsil et offers the customer's Güncel borç (ORTAK §17).
    const account =
      invoice.payer === null
        ? null
        : await call<AccountStateRow>("billing.account.state", {
            account: invoice.payer,
          }).catch(() => null);
    const payer =
      invoice.payer === null || invoice.payer === invoice.account
        ? null
        : await call<{ name: string }>("party.account:get", invoice.payer);
    return {
      ...invoice,
      ...content,
      workOrderCode: order?.code ?? null,
      payerName: payer?.name ?? null,
      owed: account?.balance ?? invoice.open_amount,
    };
  }, [id, round]);
  const invoice = load.data;
  const isOpen =
    invoice !== null &&
    invoice.open_amount > 0 &&
    invoice.status !== "draft" &&
    invoice.status !== "cancelled";
  const isStanding =
    invoice !== null &&
    invoice.number !== null &&
    !["draft", "cancelled", "rejected"].includes(invoice.status);
  const cancel = async (): Promise<void> => {
    try {
      await call("billing.invoice.cancel", { invoice: id });
      toast.success("Fatura iptal edildi.");
    } catch (cause) {
      toast.error(sayError(cause));
    }
    setCancelling(false);
    setRound((value) => value + 1);
  };
  // ORTAK §13: an issued invoice's e-Belge part (the file, the recorded e-document).
  const eInvoice = useEInvoice(id, isStanding, invoice?.number ?? "");
  return (
    <>
      <RecordPage
        title={
          invoice === null
            ? "Fatura"
            : `${invoice.number ?? "Taslak"} · ${invoice.party_name}`
        }
        {...(invoice === null
          ? {}
          : {
              status: invoiceBadge(invoice),
              meta: `${formatDate(invoice.date)} · ${formatMoney(invoice.payable)}`,
            })}
        back={{
          label: "Faturalar",
          onClick: () =>
            navigation.navigate({ view: "billing", tab: "invoices" }),
        }}
        {...(isOpen
          ? { nextStep: { label: "Tahsil et", onClick: () => setPaying(true) } }
          : {})}
        secondaryActions={eInvoice.actions.filter(
          (action) => action.id === "e-invoice"
        )}
        actions={[
          {
            id: "print",
            label: "Yazdır",
            onSelect: () => print({ output: "invoice", record: id }),
          },
          ...eInvoice.actions.filter((action) => action.id !== "e-invoice"),
          ...(invoice?.work_order === null || invoice?.work_order === undefined
            ? []
            : [
                {
                  id: "order",
                  label: `${term("workOrder")} aç`,
                  onSelect: () =>
                    navigation.navigate({
                      view: "work-order",
                      id: invoice.work_order as string,
                    }),
                },
              ]),
          ...(isStanding
            ? [
                {
                  id: "cancel",
                  label: "Faturayı iptal et",
                  onSelect: () => setCancelling(true),
                },
              ]
            : []),
        ]}
        isLoading={load.isLoading && invoice === null}
        error={load.error}
        onRetry={load.reload}
        testId="invoice"
        tabs={[
          {
            id: "summary",
            label: "Özet",
            // The invoice's card, and an issued one's e-Belge card beside it (ORTAK §13).
            frame: "cards",
            content:
              invoice === null ? null : (
                <>
                  <ContentCard>
                    <FormGrid>
                      <FormGridItem span={4}>
                        <ReadOnlyValue
                          label={
                            invoice.payerName === null
                              ? "Müşteri"
                              : "Fatura alıcısı"
                          }
                          value={invoice.party_name}
                          onOpen={open("customer", invoice.account)}
                        />
                      </FormGridItem>
                      {invoice.payerName === null ? null : (
                        <FormGridItem span={4}>
                          <ReadOnlyValue
                            label="İşin ödeyeni"
                            value={invoice.payerName}
                            onOpen={open("customer", invoice.payer)}
                          />
                        </FormGridItem>
                      )}
                      {invoice.work_order === null ? null : (
                        <FormGridItem span={4}>
                          <ReadOnlyValue
                            label={term("workOrder")}
                            value={invoice.workOrderCode ?? "–"}
                            onOpen={open("work-order", invoice.work_order)}
                          />
                        </FormGridItem>
                      )}
                      <FormGridItem span={4}>
                        <ReadOnlyValue
                          label="Tarih"
                          value={formatDate(invoice.date)}
                        />
                      </FormGridItem>
                      <FormGridItem span={4}>
                        <ReadOnlyValue
                          label="Not"
                          value={invoice.note ?? "–"}
                        />
                      </FormGridItem>
                    </FormGrid>
                  </ContentCard>
                  <TableCard title="Faturada yazanlar">
                    <DataTable
                      label="Faturada yazanlar"
                      rows={invoice.lines}
                      getRowKey={(row) => row.id}
                      columns={LINE_COLUMNS}
                    />
                  </TableCard>
                  <ContentCard title="Tutar">
                    <div className="hd-service-totals">
                      <TotalsList
                        items={[
                          ...invoice.before.map(({ label, amount }) => ({
                            term: label,
                            description: formatMoney(amount),
                          })),
                          {
                            term: "Ara toplam (KDV hariç)",
                            description: formatMoney(invoice.subtotal ?? 0),
                          },
                          {
                            term: "KDV",
                            description: formatMoney(invoice.vat_total ?? 0),
                          },
                          {
                            term: "Toplam",
                            description: formatMoney(invoice.payable),
                            isTotal: true,
                          },
                          // Nothing is paid or left of a draft yet.
                          ...(invoice.status === "draft"
                            ? []
                            : [
                                {
                                  term: "Ödenen",
                                  description: formatMoney(
                                    invoice.payable - invoice.open_amount
                                  ),
                                },
                                {
                                  term: "Kalan",
                                  description: formatMoney(invoice.open_amount),
                                  isTotal: true,
                                },
                              ]),
                        ]}
                      />
                    </div>
                  </ContentCard>
                  {eInvoice.card}
                </>
              ),
          },
        ]}
      />
      {eInvoice.dialog}
      {isCancelling && invoice !== null ? (
        <ConfirmDialog
          isOpen
          title="Fatura iptal edilsin mi?"
          description={`${invoice.number ?? ""} listede "İptal" yazısıyla kalır. İş ve alınan ödeme değişmez; fatura yeniden kesilebilir.${
            (invoice.e_document_number ?? "") === ""
              ? ""
              : ` ${invoice.e_document_number ?? ""} numaralı e-belge burada iptal edilmez, kesildiği yerde ayrıca iptal edin.`
          }`}
          confirmLabel="Faturayı iptal et"
          variant="destructive"
          onClose={() => setCancelling(false)}
          onConfirm={cancel}
        />
      ) : null}
      {isPaying && invoice !== null ? (
        <CollectFor
          target={{ invoice: invoice.id }}
          suggested={invoice.owed}
          title={`Tahsil et · ${invoice.payerName ?? invoice.party_name}`}
          onClose={() => setPaying(false)}
          onCollected={() => {
            setPaying(false);
            setRound((value) => value + 1);
          }}
        />
      ) : null}
    </>
  );
};

/**
 * Gün sonu (domain-treasury's one screen, a route of its own; it ends on the list tab it was
 * opened from): the till's day, the count beside what it should hold, and a reason only for a
 * difference. A till that is not open is opened first with the amount on record; the closed
 * day's report opens in the preview, ready to print, as a delivery's slip does.
 */
const CashCloseScreen = ({
  from,
}: {
  readonly from?: string;
}): ReactElement => {
  const land = useLanding<ServiceRoute>();
  const { call } = useService();
  const closed = useRef<string | null>(null);
  const [port] = useState<CashClosePort>(() => {
    const current = () =>
      call<SessionSummary | null>("billing.cashSession.current", {});
    const opened = async (): Promise<SessionSummary> => {
      await call("billing.cashSession.open", {});
      return (await current()) as SessionSummary;
    };
    return {
      read: async () => {
        const summary = (await current()) ?? (await opened());
        return {
          tills: [
            {
              accountId: summary.account.id,
              summary,
              // The staff's money out of the till (Personel's payments and the business's staff
              // costs), part of what went out.
              lines: [
                {
                  label: "Personel ve giderler",
                  amount: summary.byKind
                    .filter((row) => row.kind === "expense")
                    .reduce((sum, row) => sum + row.out - row.in, 0) as Kurus,
                },
              ],
            },
          ],
        };
      },
      open: opened,
      close: async (counts, yes) => {
        for (const { sessionId, counted, expected, note } of counts) {
          try {
            await call("billing.cashSession.close", {
              session: sessionId,
              counted,
              expected,
              note,
              ...yes,
            });
          } catch (error) {
            // The day end's own screen asks what is only a question.
            if (
              error instanceof ProgramRefusalError &&
              typeof error.details.accept === "string"
            )
              throw error;
            throw new Error(sayError(error), { cause: error });
          }
          closed.current = sessionId;
        }
      },
    };
  });
  return (
    <CashCloseWizard
      port={port}
      onDone={() =>
        land(
          {
            view: "billing",
            ...(from === undefined ? {} : { tab: from }),
            // This tab goes with the day: the list shows its report.
            ...(closed.current === null ? {} : { report: closed.current }),
          },
          "replace"
        )
      }
    />
  );
};

export { BillingPage, CashCloseScreen, InvoicePage };
