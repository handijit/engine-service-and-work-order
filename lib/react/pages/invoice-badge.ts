import { invoiceStatus } from "@handijitcom/engine-service-and-work-order";

/** What an invoice's badge is read from; `open_amount` is null while there is nothing to pay. */
type InvoiceMoney = {
  readonly status: string;
  readonly payable: number;
  readonly open_amount: number | null;
};

/** An invoice's state as its money says it: paid, partly paid, open. */
const invoiceBadge = (row: InvoiceMoney): ReturnType<typeof invoiceStatus> => {
  if (row.status === "draft" || row.status === "cancelled")
    return invoiceStatus(row.status);
  // An earlier version left the invoice of a cancelled job standing.
  if (row.open_amount === null)
    return { label: "İşi iptal edildi", tone: "neutral" };
  if (row.open_amount === 0) return { label: "Ödendi", tone: "success" };
  if (row.open_amount < row.payable)
    return { label: "Kısmen ödendi", tone: "warning" };
  return { label: "Ödenmedi", tone: "warning" };
};

export { invoiceBadge };
