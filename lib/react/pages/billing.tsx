import { parsePrice } from "@handijitcom/app-kit";
import {
  ContentCard,
  ListPage,
  RecordPage,
  useNavigation,
  Wizard,
} from "@handijitcom/app-kit/react";
import { formatCashDifference } from "@handijitcom/domain-treasury";
import { invoiceStatus } from "@handijitcom/engine-service-and-work-order";
import {
  Button,
  ConfirmDialog,
  DataTable,
  Field,
  FormGrid,
  FormGridItem,
  formatDate,
  formatDateTime,
  formatMoney,
  Input,
  Modal,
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
  Reference,
  sayError,
  useLoad,
  useOpen,
  useRows,
  useService,
} from "../kit";
import type { ServiceRoute } from "../routes";
import { useBrandClaims } from "./brand-claims";
import { CollectFor } from "./account";
import type { AccountStateRow } from "./account";
import { useEInvoice } from "./e-invoice";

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
};

type Session = {
  readonly session: {
    readonly id: string;
    readonly openedAt: string;
    readonly openingCount: number;
  };
  readonly account: { readonly name: string };
  readonly expected: number;
  readonly totalIn: number;
  readonly totalOut: number;
  /** What deleted records took out of the money the day began with. */
  readonly removedBefore?: number;
  /** In and out per movement kind: `expense` is the staff's money (Personel). */
  readonly byKind?: readonly { kind: string; in: number; out: number }[];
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
  /** What a deleted customer or vehicle took out of it since, signed like the amount. */
  readonly removed: number;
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
};

/** A movement's kind in words; the engine's `expense` is the staff's money (Personel). */
const MONEY_KINDS: Readonly<Record<string, string>> = {
  collection: "Tahsilat",
  down_payment: "Kapora",
  refund: "Tahsilat iptali",
  expense: "Personel",
  payment: "Ödeme",
  income: "Gelir",
  opening: "Açılış",
  transfer: "Virman",
  adjustment: "Düzeltme",
};

/** What a customer pays: taken back, it is "Tahsilat iptali". */
const COLLECTED_KINDS: ReadonlySet<string> = new Set([
  "collection",
  "down_payment",
]);

const METHODS: Readonly<Record<string, string>> = {
  cash: "Nakit",
  card: "Kredi kartı",
  wire_transfer: "Havale",
  eft: "EFT",
  cheque: "Çek",
  promissory_note: "Senet",
  other: "Diğer",
};

/** An invoice's state as its money says it: paid, partly paid, open. */
const invoiceBadge = (row: Invoice) => {
  if (row.status === "draft" || row.status === "cancelled")
    return invoiceStatus(row.status);
  if (row.open_amount === 0)
    return { label: "Ödendi", tone: "success" as const };
  if (row.open_amount < row.payable)
    return { label: "Kısmen ödendi", tone: "warning" as const };
  return { label: "Kesildi", tone: "info" as const };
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
}: {
  readonly tab?: string;
}): ReactElement => {
  const { call, print, has, lower, profile } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const open = useOpen();
  const [tab, setTab] = useState(initial ?? "invoices");
  const [isListingClosed, setListingClosed] = useState(false);
  const [cancelling, setCancelling] = useState<Collection | null>(null);
  const [search, setSearch] = useState("");
  const [round, setRound] = useState(0);
  const asked = { search };
  const invoices = useRows<Invoice>("billing.invoice:list", asked, [round]);
  const unpaid = useRows<Invoice>("billing.invoice.unpaid", asked, [round]);
  const collections = useRows<Collection>("workorder.view.collections", asked, [
    round,
  ]);
  const money = useRows<Money>("billing.movements", asked, [round]);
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
  const { rows } = tab === "unpaid" ? unpaid : invoices;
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
  const cancelPayment = async (payment: Collection): Promise<void> => {
    try {
      await call("billing.payment.cancel", { payment: payment.id });
      toast.success(`${formatMoney(payment.amount)} tahsilat iptal edildi.`);
    } catch (cause) {
      toast.error(sayError(cause));
    }
    setCancelling(null);
    setRound((value) => value + 1);
  };
  return (
    <>
      <ListPage
        title="Kasa ve faturalar"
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
            setTab(id);
            navigation.replace({ view: "billing", tab: id });
          },
        }}
        search={{
          value: search,
          onChange: setSearch,
          placeholder: "Fatura no ya da müşteri",
        }}
        isLoading={current.isLoading && current.data === null}
        {...("foot" in current ? current.foot : {})}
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
        isFiltered={search !== ""}
        onClearFilter={() => setSearch("")}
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
                    "Tahsilatlar, kaporalar ve personele yapılan ödemeler burada listelenir.",
                }
              : tab === "collections"
                ? {
                    title: "Tahsilat yok.",
                    description:
                      "Faturadan tahsil edilen ödemeler burada listelenir.",
                  }
                : tab === "unpaid"
                  ? {
                      title: "Ödenmemiş fatura yok.",
                      description: "Bütün faturalar tahsil edildi.",
                    }
                  : {
                      title: "Henüz fatura yok.",
                      description: `${profile.intake === undefined ? "İşi bitir" : "Teslim et"} penceresinde Fatura kes işaretlenince kesilir.`,
                    }
        }
        // A closed day's report is printed again from here.
        {...(tab === "money"
          ? {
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
                render: (row) =>
                  row.isReversal
                    ? COLLECTED_KINDS.has(row.kind)
                      ? MONEY_KINDS.refund
                      : "Ters kayıt"
                    : (MONEY_KINDS[row.kind] ?? "Diğer"),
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
            ]}
          />
        ) : tab === "collections" ? (
          <DataTable<Collection>
            label="Tahsilatlar"
            rows={collections.rows}
            getRowKey={(row) => row.id}
            onRowActivate={(row) =>
              void print({ output: "receipt", record: row.id })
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
                label: "Durum",
                render: (row) =>
                  row.isCancelled === 1 ? (
                    <StatusBadge tone="neutral">İptal</StatusBadge>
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
          <DataTable<Invoice>
            label="Faturalar"
            rows={rows}
            getRowKey={(row) => row.id}
            onRowActivate={(row) =>
              navigation.navigate({ view: "invoice", id: row.id })
            }
            columns={[
              {
                key: "number",
                label: "Fatura no",
                isAlwaysVisible: true,
                render: (row) => row.number ?? "Taslak",
              },
              {
                key: "e_document",
                label: "e-Belge no",
                render: (row) => row.e_document_number ?? "–",
              },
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
                key: "status",
                label: "Durum",
                render: (row) => {
                  const status = invoiceBadge(row);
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
      {isListingClosed ? (
        <ClosedDaysDialog onClose={() => setListingClosed(false)} />
      ) : null}
      {cancelling === null ? null : (
        <ConfirmDialog
          isOpen
          title="Tahsilat iptal edilsin mi?"
          description={`${cancelling.customer} · ${formatMoney(cancelling.amount)}. Tutar kasadan ya da bankadan düşer, müşterinin borcuna geri yazılır. Kesilmiş fatura değişmez.`}
          confirmLabel="Tahsilatı iptal et"
          variant="destructive"
          onClose={() => setCancelling(null)}
          onConfirm={() => cancelPayment(cancelling)}
        />
      )}
    </>
  );
};

/** Kasa kapanışları: the closed days, newest first; a row opens its report, ready to print again. */
const ClosedDaysDialog = ({
  onClose,
}: {
  readonly onClose: () => void;
}): ReactElement => {
  const { call, print } = useService();
  const load = useLoad(
    () => call<readonly ClosedDay[]>("billing.cashSession.closed", {}),
    []
  );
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
        onRowActivate={(row) => {
          onClose();
          void print({ output: "cash-close", record: row.id });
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
            onSelect: () => void print({ output: "invoice", record: id }),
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
 * Gün sonu (Wizard, a route of its own; it ends on the list tab it was opened
 * from): the till's day (opening, cash in and out, expected), the count
 * and the difference with its reason, then the close and its report saved as a PDF. A till that
 * is not open is opened first with today's count.
 */
const CashCloseWizard = ({
  from,
}: {
  readonly from?: string;
}): ReactElement => {
  const navigation = useNavigation<ServiceRoute>();
  const onDone = (): void =>
    navigation.replace({
      view: "billing",
      ...(from === undefined ? {} : { tab: from }),
    });
  const { call, print } = useService();
  const [counted, setCounted] = useState("");
  const [note, setNote] = useState("");
  // A till not opened today is opened with the amount on record, so the count can start.
  const load = useLoad(async () => {
    const current = await call<Session | null>(
      "billing.cashSession.current",
      {}
    );
    if (current !== null) return current;
    await call("billing.cashSession.open", {});
    return call<Session | null>("billing.cashSession.current", {});
  }, []);
  const session = load.data;
  const countedKurus = ((): number | null => {
    const price = parsePrice(counted);
    return price === null ? null : Math.round(price / 100);
  })();
  const difference =
    session === null || countedKurus === null
      ? null
      : countedKurus - session.expected;
  return (
    <Wizard
      title="Gün sonu"
      finishLabel="Kasayı kapat"
      isLoading={load.isLoading && load.data === null}
      error={load.error}
      onRetry={load.reload}
      isDirty={counted !== ""}
      onCancel={onDone}
      onFinish={async () => {
        if (session === null || countedKurus === null)
          throw new Error("Sayılan tutarı yazın.");
        if (difference !== null && difference !== 0 && note.trim() === "")
          throw new Error("Farkın nedenini yazın.");
        try {
          await call("billing.cashSession.close", {
            session: session.session.id,
            counted: countedKurus,
            ...(note.trim() === "" ? {} : { note: note.trim() }),
          });
        } catch (error) {
          throw new Error(sayError(error), { cause: error });
        }
        toast.success("Kasa kapandı.");
        onDone();
        // The day's report opens in the preview, ready to print, as a delivery's slip does.
        void print({ output: "cash-close", record: session.session.id });
      }}
      testId="cash-close"
      steps={[
        {
          id: "count",
          label: "Sayım",
          validate: () =>
            countedKurus === null
              ? "Kasadaki parayı sayıp tutarı yazın (ör. 1.250,00)."
              : null,
          render: () =>
            session === null ? null : (
              <FormGrid>
                <FormGridItem span={6}>
                  <TotalsList
                    items={[
                      { term: "Kasa", description: session.account.name },
                      {
                        term: "Açılış",
                        description: `${formatMoney(session.session.openingCount)} · ${formatDateTime(session.session.openedAt)}`,
                      },
                      {
                        term: "Giren",
                        description: formatMoney(session.totalIn),
                      },
                      {
                        term: "Çıkan",
                        description: formatMoney(session.totalOut),
                      },
                      ...(session.removedBefore === undefined
                        ? []
                        : [
                            {
                              term: "Sonradan silinen kayıtlar",
                              description: formatMoney(-session.removedBefore),
                            },
                          ]),
                      // The staff's money out of the till (Personel's payments and the
                      // business's staff costs), part of what went out.
                      {
                        term: "Personele ödenen ve masraflar",
                        description: formatMoney(
                          (session.byKind ?? [])
                            .filter((row) => row.kind === "expense")
                            .reduce((sum, row) => sum + row.out - row.in, 0)
                        ),
                      },
                      {
                        term: "Kasada olması gereken",
                        description: formatMoney(session.expected),
                      },
                    ]}
                  />
                </FormGridItem>
                <FormGridItem span={6}>
                  <Field label="Sayılan tutar (TL)" isRequired>
                    {(props) => (
                      <Input
                        {...props}
                        autoFocus
                        inputMode="decimal"
                        value={counted}
                        onChange={(event) => setCounted(event.target.value)}
                      />
                    )}
                  </Field>
                </FormGridItem>
              </FormGrid>
            ),
        },
        {
          id: "difference",
          label: "Fark ve kapanış",
          render: () => (
            <FormGrid>
              <FormGridItem span={6}>
                <ReadOnlyValue
                  label="Fark"
                  value={
                    difference === null ? "–" : formatCashDifference(difference)
                  }
                />
              </FormGridItem>
              <FormGridItem span={12}>
                <Field
                  label="Fark nedeni"
                  isRequired={difference !== null && difference !== 0}
                >
                  {(props) => (
                    <Input
                      {...props}
                      value={note}
                      onChange={(event) => setNote(event.target.value)}
                    />
                  )}
                </Field>
              </FormGridItem>
            </FormGrid>
          ),
        },
      ]}
    />
  );
};

export { BillingPage, CashCloseWizard, InvoicePage };
