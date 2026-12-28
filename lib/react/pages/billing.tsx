import { EVERY_DAY } from "@handijitcom/app-kit";
import type { Period } from "@handijitcom/app-kit";
import { ProgramRefusalError } from "@handijitcom/app-kit";
import {
  ContentCard,
  ListPage,
  RecordPage,
  useLanding,
  useNavigation,
  WriteButton,
  WriteFormDialog,
  PeriodPicker,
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
  StatusBadge,
  toast,
  TotalsList,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import {
  DayField,
  Reference,
  sayError,
  todayIso,
  useLoad,
  useOpen,
  useRows,
  useService,
  isNarrowed,
  periodDays,
} from "../kit";
import type { ServiceRoute } from "../routes";
import { useBrandClaims } from "./brand-claims";
import { CancelPaymentDialog, CollectFor } from "./account";
import type { AccountStateRow } from "./account";
import { useEInvoice } from "./e-invoice";
import { invoiceBadge } from "./invoice-badge";

type Invoice = {
  readonly id: string;
  readonly version: number;
  readonly number: string | null;
  readonly date: string;
  readonly account: string | null;
  readonly party_name: string;
  readonly status: string;
  readonly payable: number;
  readonly open_amount: number;
  readonly note: string | null;
  readonly work_order: string | null;
  /** Whose debt it is of; another than `account` when it was made out to somebody else. */
  readonly payer: string | null;
  readonly subtotal?: number;
  readonly vat_total?: number;
  /** The e-document recorded for it (ORTAK §13). */
  readonly e_document_number?: string | null;
  /** The job's plate or device, as people read it; empty for a job of none. */
  readonly object?: string;
  readonly objectId?: string | null;
};

/** What is owed of a job that is over: its invoice, or the job itself while it has none. */
type Unpaid = Invoice & {
  /** The job's number, on a job without an invoice. */
  readonly code?: string;
};

type Collection = {
  readonly id: string;
  readonly date: string;
  readonly amount: number;
  readonly method: string | null;
  readonly customerId: string | null;
  readonly customer: string;
  readonly description: string | null;
  /** `collection` or `down_payment`. */
  readonly kind: string;
  readonly isCancelled: number;
  /** What was given back of it. */
  readonly returned: number;
};

/** A movement of the till or the bank (`billing.movements`). */
type Money = {
  readonly id: string;
  readonly date: string;
  readonly account: string;
  readonly kind: string;
  readonly amount: number;
  readonly method: string | null;
  readonly party: string;
  readonly description: string;
  readonly isReversal: boolean;
  /** A payment taken back after its till day closed. */
  readonly isPaymentCancel: boolean;
  /** What a deleted customer or vehicle took out of it since, signed like the amount. */
  readonly removed: number;
  /** Written by hand here (Para girişi, Para çıkışı), and whether it was taken back. */
  readonly isTillEntry: boolean;
  readonly isReversed: boolean;
};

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

/** A movement's kind in words; the engine's `expense` is the staff's money (Personel). */
const MONEY_KINDS: Readonly<Record<string, string>> = {
  collection: "Tahsilat",
  down_payment: "Kapora",
  refund: "Para iadesi",
  expense: "Personel",
  payment: "Ödeme",
  income: "Gelir",
  opening: "Açılış",
  transfer: "Virman",
  adjustment: "Düzeltme",
};

/** The same taken back. */
const TAKEN_BACK: Readonly<Record<string, string>> = {
  collection: "Tahsilat iptali",
  down_payment: "Tahsilat iptali",
  refund: "Para iadesi geri alındı",
  transfer: "Virman iptali",
};

/** What a movement of the till is called. */
const moneyKind = ({
  kind,
  isReversal,
  isPaymentCancel,
  isTillEntry,
  amount,
}: Money): string =>
  isTillEntry
    ? isReversal
      ? "Geri alındı"
      : amount > 0
        ? "Para girişi"
        : "Para çıkışı"
    : isPaymentCancel
      ? "Tahsilat iptali"
      : isReversal
        ? (TAKEN_BACK[kind] ?? "Ödeme iptali")
        : (MONEY_KINDS[kind] ?? "Diğer");

const METHODS: Readonly<Record<string, string>> = {
  cash: "Nakit",
  card: "Kredi kartı",
  wire_transfer: "Havale",
  eft: "EFT",
  cheque: "Çek",
  promissory_note: "Senet",
  other: "Diğer",
};

const TABS = [
  { id: "invoices", label: "Faturalar" },
  { id: "unpaid", label: "Ödenmemiş" },
  { id: "collections", label: "Tahsilatlar" },
  { id: "money", label: "Kasa ve banka" },
] as const;

/**
 * Kasa ve faturalar (ListPage): the invoices (all, unpaid), the collections, every movement of
 * the till and the bank (the staff's payments and the business's staff costs among them); the
 * page's action is the day's cash close (a wizard).
 */
const BillingPage = ({
  tab: initial,
  isToday = false,
}: {
  readonly tab?: string;
  /** Tahsilatlar opens on today's. */
  readonly isToday?: boolean;
}): ReactElement => {
  const { call, print, has, lower, term, profile } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const open = useOpen();
  // The route holds the tab: what heads the page stays while its lists change.
  const tab = initial ?? "invoices";
  const [isListingClosed, setListingClosed] = useState(false);
  const [cancelling, setCancelling] = useState<Collection | null>(null);
  const [entering, setEntering] = useState<"in" | "out" | null>(null);
  const [removing, setRemoving] = useState<Money | null>(null);
  const [search, setSearch] = useState("");
  const [round, setRound] = useState(0);
  const asked = { search };
  // Every day until the user narrows it.
  const [period, setPeriod] = useState<Period>(
    isToday ? { from: todayIso(), to: todayIso() } : EVERY_DAY
  );
  const takenOn = periodDays(period);
  const invoices = useRows<Invoice>("billing.invoice:list", asked, [round]);
  const unpaid = useRows<Unpaid>("billing.unpaid", asked, [round]);
  const collections = useRows<Collection>(
    "workorder.view.collections",
    { ...asked, ...takenOn },
    [round]
  );
  const taken = useLoad(
    () =>
      call<{ count: number; amount: number }>(
        "workorder.view.collectionTotals",
        { ...(search === "" ? {} : { search }), ...takenOn }
      ),
    [round, search, period.from, period.to]
  );
  const money = useRows<Money>("billing.movements", asked, [round]);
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
                  : [`Kart cihazında ${formatMoney(held.data.pos)}`]),
              ].join(" · ")
        }
        primaryAction={{
          label: "Gün sonu",
          // A route of its own: the menu's "Kasa ve faturalar" leads back to the list.
          onClick: () =>
            navigation.replace({ view: "billing", tab: "cash", from: tab }),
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
            navigation.replace({ view: "billing", tab: id });
          },
        }}
        search={{
          value: search,
          onChange: setSearch,
          placeholder: `Fatura no, müşteri ya da ${lower("object")}`,
        }}
        isLoading={current.isLoading && current.data === null}
        {...("foot" in current ? current.foot : {})}
        {...(tab === "collections" &&
        collections.rows.length > 0 &&
        taken.data !== null
          ? {
              footer: {
                ...collections.foot.footer,
                count: `${String(taken.data.count)} tahsilat · ${formatMoney(taken.data.amount)}`,
              },
            }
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
          search !== "" || (tab === "collections" && isNarrowed(period))
        }
        onClearFilter={() => {
          setSearch("");
          setPeriod(EVERY_DAY);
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
                </>
              ),
              moreActions: [
                {
                  id: "closed-days",
                  label: "Kasa kapanışları",
                  onSelect: () => setListingClosed(true),
                },
              ],
            }
          : {})}
        // Marka hakedişi's month and brand stand at the title's right.
        {...(tab === "claims" ? { actions: claims.actions } : {})}
        testId="billing"
      >
        {tab === "collections" ? (
          <div className="hd-service-filter">
            <PeriodPicker value={period} onChange={setPeriod} />
          </div>
        ) : null}
        {tab === "claims" ? (
          claims.view
        ) : tab === "money" ? (
          <DataTable<Money>
            label="Kasa ve banka"
            rows={money.rows}
            getRowKey={(row) => row.id}
            columns={[
              {
                key: "date",
                label: "Gün",
                render: (row) => formatDate(row.date),
              },
              {
                key: "account",
                label: "Kasa / banka",
                render: (row) => row.account,
              },
              {
                key: "kind",
                label: "Hareket",
                isAlwaysVisible: true,
                render: moneyKind,
              },
              {
                key: "description",
                label: "Açıklama",
                render: (row) =>
                  [
                    row.description || row.party || "–",
                    ...(row.removed === 0
                      ? []
                      : [
                          `${formatMoney(Math.abs(row.removed))} silinen kayda aitti`,
                        ]),
                  ].join(" · "),
              },
              {
                key: "amount",
                label: "Tutar",
                isMoney: true,
                readOnly: "final" as const,
                isAlwaysVisible: true,
                // In is plus, out is minus: one amount, never an empty money cell.
                render: (row) => formatMoney(row.amount),
              },
              {
                key: "actions",
                srLabel: "İşlemler",
                isPrintHidden: true,
                render: (row) =>
                  !row.isTillEntry || row.isReversal ? (
                    "–"
                  ) : row.isReversed ? (
                    <StatusBadge tone="neutral">Geri alındı</StatusBadge>
                  ) : (
                    <WriteButton
                      type="button"
                      variant={UIVariant.SECONDARY}
                      size={UISize.SMALL}
                      onClick={() => setRemoving(row)}
                    >
                      Sil
                    </WriteButton>
                  ),
              },
            ]}
          />
        ) : tab === "collections" ? (
          <DataTable<Collection>
            label="Tahsilatlar"
            rows={collections.rows}
            getRowKey={(row) => row.id}
            onRowActivate={(row) =>
              print({ output: "receipt", record: row.id })
            }
            columns={[
              {
                key: "date",
                label: "Tarih",
                render: (row) => formatDate(row.date),
              },
              {
                key: "customer",
                label: "Müşteri",
                isAlwaysVisible: true,
                render: (row) => (
                  <Reference
                    text={row.customer}
                    onOpen={open("customer", row.customerId)}
                  />
                ),
              },
              {
                key: "method",
                label: "Ödeme yolu",
                render: (row) => METHODS[row.method ?? ""] ?? "–",
              },
              {
                key: "kind",
                label: "Tür",
                render: (row) => MONEY_KINDS[row.kind],
              },
              {
                key: "status",
                className: "hd-service-nowrap",
                label: "Durum",
                render: (row) =>
                  row.isCancelled === 1 ? (
                    <StatusBadge tone="neutral">İptal</StatusBadge>
                  ) : row.returned > 0 ? (
                    <StatusBadge tone="warning">
                      {`${formatMoney(row.returned)} geri verildi`}
                    </StatusBadge>
                  ) : (
                    <StatusBadge tone="success">Alındı</StatusBadge>
                  ),
              },
              {
                key: "amount",
                label: "Tutar",
                isMoney: true,
                readOnly: "final" as const,
                isAlwaysVisible: true,
                render: (row) => formatMoney(row.amount),
              },
              {
                key: "actions",
                srLabel: "İşlemler",
                isPrintHidden: true,
                render: (row) =>
                  row.isCancelled === 1 ? (
                    "–"
                  ) : (
                    <Button
                      type="button"
                      variant={UIVariant.SECONDARY}
                      size={UISize.SMALL}
                      onClick={() => setCancelling(row)}
                    >
                      Tahsilatı iptal et
                    </Button>
                  ),
              },
            ]}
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
            columns={[
              {
                key: "number",
                label: tab === "unpaid" ? "Fatura ya da iş" : "Fatura no",
                isAlwaysVisible: true,
                render: (row) => row.code ?? row.number ?? "Taslak",
              },
              // A business without e-documents has no column of them.
              ...(rows.some((row) => (row.e_document_number ?? null) !== null)
                ? [
                    {
                      key: "e_document",
                      label: "e-Belge no",
                      render: (row: Unpaid) => row.e_document_number ?? "–",
                    },
                  ]
                : []),
              {
                key: "date",
                label: "Tarih",
                render: (row) => formatDate(row.date),
              },
              {
                key: "customer",
                label: "Müşteri",
                render: (row) => (
                  <Reference
                    text={row.party_name}
                    onOpen={open("customer", row.account)}
                  />
                ),
              },
              {
                key: "object",
                label: term("object"),
                className: "hd-service-nowrap",
                render: (row) => (
                  <Reference
                    text={row.object ?? ""}
                    onOpen={open("object", row.objectId ?? null)}
                  />
                ),
              },
              {
                key: "status",
                label: "Durum",
                render: (row) => {
                  const status =
                    row.code === undefined
                      ? invoiceBadge(row)
                      : ({
                          label: "Fatura kesilmedi",
                          tone: "neutral",
                        } as const);
                  return (
                    <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
                  );
                },
              },
              {
                key: "payable",
                label: "Tutar",
                isMoney: true,
                readOnly: "final" as const,
                render: (row) => formatMoney(row.payable),
              },
              {
                key: "open",
                label: "Kalan",
                isMoney: true,
                readOnly: "computed" as const,
                isAlwaysVisible: true,
                render: (row) => formatMoney(row.open_amount),
              },
            ]}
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
              ) : (
                "–"
              ),
          },
        ]}
      />
    </Modal>
  );
};

/** An invoice (RecordPage): its amounts, what is left, the collection and the printout. */
const InvoicePage = ({ id }: { readonly id: string }): ReactElement => {
  const { call, term, print } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const open = useOpen();
  const [isPaying, setPaying] = useState(false);
  const [isCancelling, setCancelling] = useState(false);
  const [round, setRound] = useState(0);
  const load = useLoad(async () => {
    const invoice = await call<Invoice>("billing.invoice:get", id);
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
                      <FormGridItem span={6}>
                        <TotalsList
                          items={[
                            {
                              term: "Ara toplam",
                              description: formatMoney(invoice.subtotal ?? 0),
                            },
                            {
                              term: "KDV",
                              description: formatMoney(invoice.vat_total ?? 0),
                            },
                            {
                              term: "Toplam",
                              description: formatMoney(invoice.payable),
                            },
                            {
                              term: "Kalan",
                              description: formatMoney(invoice.open_amount),
                            },
                          ]}
                        />
                      </FormGridItem>
                    </FormGrid>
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
  const { call, print } = useService();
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
          void print({ output: "cash-close", record: sessionId });
        }
      },
    };
  });
  return (
    <CashCloseWizard
      port={port}
      onDone={() =>
        land(
          { view: "billing", ...(from === undefined ? {} : { tab: from }) },
          "replace"
        )
      }
    />
  );
};

export { BillingPage, CashCloseScreen, InvoicePage };
