import {
  Button,
  formatDate,
  formatMoney,
  StatusBadge,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { DataTableColumn } from "@handijitcom/ui";
import { Fragment } from "react";
import type { ReactNode } from "react";
import { WriteButton } from "@handijitcom/app-kit/react";

import { Reference, useOpen, useService } from "../kit";
import { invoiceBadge } from "./invoice-badge";
import { amountText, filledColumns } from "./job-columns";

/** A piece of a description that is read at once: a plate, a paper's number. */
const WHOLE_LENGTH = 24;

/** "İş emri IE000034 · 34 ABC 123": broken between its pieces only, never within a plate. */
const pieces = (text: string): ReactNode =>
  text.split(" · ").map((piece, index) => (
    <Fragment key={String(index)}>
      {index === 0 ? null : " · "}
      <span
        {...(piece.length > WHOLE_LENGTH
          ? {}
          : { className: "hd-service-nowrap" })}
      >
        {piece}
      </span>
    </Fragment>
  ));

type Invoice = {
  readonly id: string;
  readonly version: number;
  readonly number: string | null;
  readonly date: string;
  readonly due_date?: string | null;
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
  /** Whose page the name opens; null for nobody's. */
  readonly customerId: string | null;
  /** What its till or bank held after it. */
  readonly balance: number;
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

/** A movement's kind in words; the engine's `expense` is the staff's money (Personel). */
const MONEY_KINDS: Readonly<Record<string, string>> = {
  collection: "Tahsilat",
  down_payment: "Kapora",
  refund: "Para iadesi",
  expense: "Personel",
  payment: "Tedarikçi ödemesi",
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

/**
 * The columns of Faturalar and Ödenmemiş: whose it is and of what, the paper and its days, its
 * money and its state. A draft has nothing paid and nothing left yet.
 */
const useInvoiceColumns = (
  rows: readonly Unpaid[],
  isUnpaid: boolean
): DataTableColumn<Unpaid>[] => {
  const { term } = useService();
  const open = useOpen();
  return filledColumns(rows, [
    {
      key: "customer",
      label: "Müşteri",
      isAlwaysVisible: true,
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
      isFilled: (row) => (row.object ?? "") !== "",
      render: (row) => (
        <Reference
          text={row.object ?? ""}
          onOpen={open("object", row.objectId ?? null)}
        />
      ),
    },
    {
      key: "number",
      className: "hd-service-nowrap",
      label: isUnpaid ? "Fatura ya da iş" : "Fatura no",
      render: (row) => (
        <Reference
          text={row.code ?? row.number ?? "Taslak"}
          onOpen={open(
            row.code === undefined ? "invoice" : "work-order",
            row.id
          )}
        />
      ),
    },
    {
      key: "payable",
      label: "Tutar",
      isMoney: true,
      readOnly: "final" as const,
      render: (row) => formatMoney(row.payable),
    },
    {
      key: "paid",
      label: "Ödenen",
      isMoney: true,
      readOnly: "computed" as const,
      render: (row) =>
        amountText(
          row.status === "draft" || row.open_amount === null
            ? null
            : row.payable - row.open_amount
        ),
    },
    {
      key: "open",
      label: "Kalan",
      isMoney: true,
      readOnly: "computed" as const,
      isAlwaysVisible: true,
      render: (row) => amountText(row.open_amount),
    },
    {
      key: "status",
      label: "Durum",
      className: "hd-service-nowrap",
      render: (row) => {
        const status =
          row.code === undefined
            ? invoiceBadge(row)
            : ({ label: "Fatura kesilmedi", tone: "neutral" } as const);
        return <StatusBadge tone={status.tone}>{status.label}</StatusBadge>;
      },
    },
    { key: "date", label: "Tarih", render: (row) => formatDate(row.date) },
    {
      key: "due",
      label: "Vade",
      isFilled: (row) => (row.due_date ?? null) !== null,
      render: (row) => (row.due_date == null ? "–" : formatDate(row.due_date)),
    },
    // A business without e-documents has no column of them.
    {
      key: "e_document",
      label: "e-Belge no",
      isFilled: (row) => (row.e_document_number ?? null) !== null,
      render: (row) => row.e_document_number ?? "–",
    },
  ]);
};

/** The columns of Tahsilatlar: whose money it was, what for, how it was paid and what became of it. */
const useCollectionColumns = (
  rows: readonly Collection[],
  onCancel: (row: Collection) => void
): DataTableColumn<Collection>[] => {
  const open = useOpen();
  return filledColumns(rows, [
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
    { key: "date", label: "Tarih", render: (row) => formatDate(row.date) },
    {
      key: "amount",
      label: "Tutar",
      isMoney: true,
      readOnly: "final" as const,
      isAlwaysVisible: true,
      render: (row) => formatMoney(row.amount),
    },
    {
      key: "method",
      label: "Ödeme yolu",
      className: "hd-service-nowrap",
      render: (row) => METHODS[row.method ?? ""] ?? "–",
    },
    {
      key: "description",
      isWrapped: true,
      className: "hd-service-words",
      label: "Açıklama",
      isFilled: (row) => (row.description ?? "") !== "",
      render: (row) => pieces(row.description || "–"),
    },
    { key: "kind", label: "Tür", render: (row) => MONEY_KINDS[row.kind] },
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
      key: "actions",
      srLabel: "İşlemler",
      isPrintHidden: true,
      render: (row) =>
        row.isCancelled === 1 ? null : (
          <Button
            type="button"
            variant={UIVariant.SECONDARY}
            size={UISize.SMALL}
            onClick={() => onCancel(row)}
          >
            Tahsilatı iptal et
          </Button>
        ),
    },
  ]);
};

/**
 * The columns of Kasa ve banka: what it was, whose, for which paper; what came in, what went out and
 * what its till or bank held after it.
 */
const useMoneyColumns = (
  rows: readonly Money[],
  onRemove: (row: Money) => void
): DataTableColumn<Money>[] => {
  const open = useOpen();
  return filledColumns(rows, [
    {
      key: "kind",
      label: "Tür",
      className: "hd-service-nowrap",
      isAlwaysVisible: true,
      render: moneyKind,
    },
    { key: "date", label: "Tarih", render: (row) => formatDate(row.date) },
    {
      // A long name takes a second line: the amounts after it stay in sight at 1280 pixels.
      key: "party",
      isWrapped: true,
      className: "hd-service-name",
      label: "Müşteri ya da kişi",
      isFilled: (row) => row.party !== "",
      render: (row) => (
        <Reference
          text={row.party}
          onOpen={open(
            row.kind === "payment" ? "supplier" : "customer",
            row.customerId
          )}
        />
      ),
    },
    {
      key: "description",
      isWrapped: true,
      className: "hd-service-note",
      label: "Açıklama",
      isFilled: (row) => row.description !== "" || row.removed !== 0,
      render: (row) =>
        pieces(
          [
            // The person has a column of their own.
            row.description.replace(` · ${row.party}`, ""),
            row.removed === 0
              ? ""
              : `${formatMoney(Math.abs(row.removed))} silinen kayda aitti`,
          ]
            .filter((text) => text !== "")
            .join(" · ") || "–"
        ),
    },
    {
      key: "in",
      label: "Giren",
      isMoney: true,
      readOnly: "final" as const,
      isAlwaysVisible: true,
      render: (row) => amountText(Math.max(0, row.amount)),
    },
    {
      key: "out",
      label: "Çıkan",
      isMoney: true,
      readOnly: "final" as const,
      isAlwaysVisible: true,
      render: (row) => amountText(Math.max(0, -row.amount)),
    },
    {
      key: "balance",
      label: "Hesapta kalan",
      isMoney: true,
      readOnly: "computed" as const,
      render: (row) => formatMoney(row.balance),
    },
    // Beside the balance, which is this one's own; the amounts come first, whole at 1280 pixels.
    {
      key: "account",
      label: "Kasa / banka",
      className: "hd-service-nowrap",
      isAlwaysVisible: true,
      render: (row) => row.account,
    },
    {
      key: "actions",
      srLabel: "İşlemler",
      isPrintHidden: true,
      // Only what was written here by hand can be taken back here.
      isFilled: (row) => row.isTillEntry && !row.isReversal,
      render: (row) =>
        !row.isTillEntry || row.isReversal ? null : row.isReversed ? (
          <StatusBadge tone="neutral">Geri alındı</StatusBadge>
        ) : (
          <WriteButton
            type="button"
            variant={UIVariant.SECONDARY}
            size={UISize.SMALL}
            onClick={() => onRemove(row)}
          >
            Sil
          </WriteButton>
        ),
    },
  ]);
};

export type { Collection, Invoice, Money, Unpaid };
export { METHODS, useCollectionColumns, useInvoiceColumns, useMoneyColumns };
