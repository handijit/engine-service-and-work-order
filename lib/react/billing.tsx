import {
  Alert,
  Badge,
  Button,
  Card,
  MoneyInput,
  SegmentedControl,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useCallback, useEffect, useState } from "react";

import type { ServiceBridge } from "./bridge";
import { operationInvoke, recordOf, rowsOf, valueOf } from "./bridge";
import { money } from "./format";
import { lower, useTerm } from "./terms";

/** An invoice as its record answers it (`billing.invoice`). */
type Invoice = {
  readonly id: string;
  readonly version: number;
  readonly number: string | null;
  readonly party_name: string;
  readonly status: string;
  readonly payable: number;
  readonly open_amount: number;
};

/** How a collection is paid (`billing.payment.collect`'s methods). */
type Method = "cash" | "card" | "wire_transfer";

const METHODS: { value: Method; label: string }[] = [
  { value: "cash", label: "Nakit" },
  { value: "card", label: "Kart" },
  { value: "wire_transfer", label: "Havale" },
];

/** The invoice's state in the user's words (`INVOICE_STATUS_OPTIONS`' main ones). */
const STATUS: Readonly<Record<string, string>> = {
  draft: "Taslak",
  final: "Kesildi",
  closed: "Kapandı",
  cancelled: "İptal",
};

/** Prints a printout on the default printer: its sentence. */
const printed = async (
  bridge: ServiceBridge,
  item: { output: string; record: string; layout?: string }
): Promise<string> => {
  const done = (await bridge.invoke("outputs:print", item)) as {
    printed: boolean;
    error: string | null;
  };
  return done.printed ? "Yazıcıya gönderildi." : (done.error ?? "");
};

/**
 * One invoice's billing (section 6.1 `invoices`, section 5.2 `billing`): a draft is issued
 * (`billing.invoice.issue`), an issued one collected into the till (`billing.payment.collect`:
 * the amount, cash, card or transfer) and its receipt printed on the 80 mm roll.
 */
const InvoicePanel = ({
  bridge,
  id,
}: {
  readonly bridge: ServiceBridge;
  readonly id: string;
}): ReactElement => {
  const term = useTerm();
  const invoke = operationInvoke(bridge);
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [amount, setAmount] = useState<number | null>(null);
  const [method, setMethod] = useState<Method>("cash");
  const [receipt, setReceipt] = useState<{ id: string; number: string } | null>(
    null
  );
  const [notice, setNotice] = useState<string | null>(null);
  const load = useCallback(() => {
    void recordOf<Invoice>(
      operationInvoke(bridge)("billing.invoice:get", id)
    ).then(
      (row) => {
        setInvoice(row);
        setAmount(row.open_amount > 0 ? row.open_amount : null);
      },
      (error: Error) => setNotice(error.message)
    );
  }, [bridge, id]);
  useEffect(load, [load]);
  const act = (work: () => Promise<string>): void => {
    void work().then(
      (text) => {
        setNotice(text);
        load();
      },
      (error: Error) => setNotice(error.message)
    );
  };
  const notes =
    notice === null ? null : (
      <Alert data-testid={`invoice-notice-${id}`}>{notice}</Alert>
    );
  if (invoice === null) return <>{notes}</>;
  const name = invoice.number ?? `${term("invoice")} taslağı`;
  return (
    <Card>
      <section aria-label={name}>
        <h3>
          {name} · {invoice.party_name}{" "}
          <Badge>{STATUS[invoice.status] ?? invoice.status}</Badge>
        </h3>
        <dl>
          <dt>Ödenecek</dt>
          <dd>{money(invoice.payable)}</dd>
          <dt>Kalan</dt>
          <dd data-testid={`invoice-open-${id}`}>
            {money(invoice.open_amount)}
          </dd>
        </dl>
        {invoice.status === "draft" ? (
          <Button
            onClick={() =>
              act(async () => {
                const [issued] = await valueOf<{ number: string }[]>(
                  invoke("billing.invoice.issue", {
                    invoices: [{ id: invoice.id, version: invoice.version }],
                  })
                );
                return `${term("invoice")} kesildi: ${(issued as { number: string }).number}.`;
              })
            }
          >
            {term("invoice")} kes
          </Button>
        ) : null}
        {invoice.status !== "draft" && invoice.open_amount > 0 ? (
          <>
            <MoneyInput
              aria-label="Tahsilat tutarı"
              minorDigits={2}
              currency="TL"
              value={amount}
              onChange={setAmount}
            />
            <SegmentedControl
              label="Ödeme şekli"
              value={method}
              onChange={setMethod}
              options={METHODS}
            />
            <Button
              disabled={amount === null}
              onClick={() =>
                act(async () => {
                  const taken = await valueOf<{ id: string; number: string }>(
                    invoke("billing.payment.collect", {
                      invoice: invoice.id,
                      amount,
                      method,
                    })
                  );
                  setReceipt(taken);
                  return `Tahsil edildi, makbuz ${taken.number}.`;
                })
              }
            >
              Tahsil et
            </Button>
          </>
        ) : null}
        {receipt === null ? null : (
          <Button
            onClick={() =>
              void printed(bridge, {
                output: "receipt",
                record: receipt.id,
                layout: "receipt-80",
              }).then(setNotice)
            }
          >
            Makbuzu yazdır
          </Button>
        )}
        {notes}
      </section>
    </Card>
  );
};

/**
 * A completed work order's invoices (section 5.2 `billing.invoice.fromWorkOrder`): one draft per
 * payer (the payer split of its coverage: the customer, an insurer, a fleet), each issued and
 * collected on its own.
 */
const WorkOrderInvoices = ({
  bridge,
  workOrder,
}: {
  readonly bridge: ServiceBridge;
  readonly workOrder: string;
}): ReactElement => {
  const term = useTerm();
  const invoke = operationInvoke(bridge);
  const [ids, setIds] = useState<readonly string[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const load = useCallback(() => {
    void rowsOf<{ id: string }>(
      operationInvoke(bridge)("billing.invoice:list", {
        filters: { "work-order": [workOrder] },
        limit: 20,
      })
    ).then(
      (rows) => setIds(rows.map((row) => row.id)),
      (error: Error) => setNotice(error.message)
    );
  }, [bridge, workOrder]);
  useEffect(load, [load]);
  const prepare = (): void => {
    void valueOf<string[]>(
      invoke("billing.invoice.fromWorkOrder", { workOrder })
    ).then(
      (drafts) => {
        setNotice(
          drafts.length > 1
            ? `${String(drafts.length)} ödeyen için ${lower(term("invoice"))} taslağı hazırlandı.`
            : `${term("invoice")} taslağı hazırlandı.`
        );
        load();
      },
      (error: Error) => setNotice(error.message)
    );
  };
  return (
    <section aria-label={term("invoice.plural")}>
      <h3>{term("invoice.plural")}</h3>
      {ids !== null && ids.length === 0 ? (
        <Button onClick={prepare}>{term("invoice")} hazırla</Button>
      ) : null}
      {(ids ?? []).map((invoice) => (
        <InvoicePanel key={invoice} bridge={bridge} id={invoice} />
      ))}
      {notice === null ? null : (
        <Alert data-testid="work-order-invoices-notice">{notice}</Alert>
      )}
    </section>
  );
};

export { InvoicePanel, WorkOrderInvoices };
