import { messageOf } from "@handijitcom/app-kit";
import {
  Alert,
  Badge,
  Button,
  Field,
  Input,
  MoneyInput,
  Panel,
  PanelForm,
  SectionHeader,
  TotalsList,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useCallback, useEffect, useState } from "react";

import type { ServiceBridge } from "./bridge";
import { FieldSegmented } from "./field-select";
import { operationInvoke, recordOf, rowsOf, valueOf } from "./bridge";
import { money } from "./format";
import { OutputActions, runOutput } from "./output-actions";
import type { OutputNotice } from "./output-actions";
import { useTerm } from "./terms";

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

/**
 * One invoice's billing (section 6.1 `invoices`, section 5.2 `billing`): a draft is issued
 * (`billing.invoice.issue`), an issued one printed or saved as a PDF (`invoice`, audit N02) and
 * collected into the till (`billing.payment.collect`: the amount, cash, card or transfer), its
 * receipt printed on the 80 mm roll.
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
  const [notice, setNotice] = useState<OutputNotice | null>(null);
  const failed = (error: unknown): void =>
    setNotice({ tone: "danger", text: messageOf(error) });
  const load = useCallback(() => {
    void recordOf<Invoice>(
      operationInvoke(bridge)("billing.invoice:get", id)
    ).then(
      (row) => {
        setInvoice(row);
        setAmount(row.open_amount > 0 ? row.open_amount : null);
      },
      (error: unknown) => setNotice({ tone: "danger", text: messageOf(error) })
    );
  }, [bridge, id]);
  useEffect(load, [load]);
  const act = (work: () => Promise<string>): void => {
    void work().then((text) => {
      setNotice({ tone: "success", text });
      load();
    }, failed);
  };
  const notes =
    notice === null ? null : (
      <Alert
        variant="inline"
        tone={notice.tone}
        testId={`invoice-notice-${id}`}
      >
        {notice.text}
      </Alert>
    );
  if (invoice === null) return <>{notes}</>;
  const name = invoice.number ?? `${term("invoice")} taslağı`;
  const isIssued = invoice.status !== "draft";
  return (
    <Panel
      title={`${name} · ${invoice.party_name}`}
      actions={<Badge>{STATUS[invoice.status] ?? invoice.status}</Badge>}
      testId={`invoice-${id}`}
      footer={
        <>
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
          {isIssued && invoice.open_amount > 0 ? (
            <Button
              type="submit"
              form={`collect-${id}`}
              disabled={amount === null}
            >
              Tahsil et
            </Button>
          ) : null}
          {receipt === null ? null : (
            <Button
              variant={UIVariant.SECONDARY}
              onClick={() =>
                void runOutput(bridge, "outputs:print", {
                  output: "receipt",
                  record: receipt.id,
                  layout: "receipt-80",
                }).then(setNotice)
              }
            >
              Makbuzu yazdır
            </Button>
          )}
          {isIssued ? (
            <OutputActions
              bridge={bridge}
              item={{ output: "invoice", record: invoice.id }}
              label={`${term("invoice")} çıktısı`}
              onNotice={setNotice}
              testId={`invoice-output-${id}`}
            />
          ) : null}
        </>
      }
    >
      <TotalsList
        items={[
          { term: "Ödenecek", description: money(invoice.payable) },
          // A draft owes nothing yet: its open amount comes with the issue.
          ...(isIssued
            ? [
                {
                  term: "Kalan",
                  description: (
                    <span data-testid={`invoice-open-${id}`}>
                      {money(invoice.open_amount)}
                    </span>
                  ),
                  isTotal: true,
                },
              ]
            : []),
        ]}
      />
      {isIssued && invoice.open_amount > 0 ? (
        <form
          id={`collect-${id}`}
          aria-label="Tahsilat"
          onSubmit={(event) => {
            event.preventDefault();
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
            });
          }}
        >
          <PanelForm columns={2}>
            <Field label="Tahsilat tutarı">
              {(props) => (
                <MoneyInput
                  {...props}
                  minorDigits={2}
                  currency="TL"
                  value={amount}
                  onChange={setAmount}
                />
              )}
            </Field>
            <FieldSegmented
              label="Ödeme şekli"
              value={method}
              onChange={setMethod}
              options={METHODS}
            />
          </PanelForm>
        </form>
      ) : null}
      {notes}
    </Panel>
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
      (error: unknown) => setNotice(messageOf(error))
    );
  }, [bridge, workOrder]);
  useEffect(load, [load]);
  const prepare = (): void => {
    void valueOf<string[]>(
      invoke("billing.invoice.fromWorkOrder", { workOrder })
    ).then(
      // The drafts show themselves; a sentence beside them would outlive them.
      () => {
        setNotice(null);
        load();
      },
      (error: unknown) => setNotice(messageOf(error))
    );
  };
  return (
    <section aria-label={term("invoice.plural")}>
      <SectionHeader
        title={term("invoice.plural")}
        as="h3"
        size="sm"
        action={
          ids !== null && ids.length === 0 ? (
            <Button onClick={prepare}>{term("invoice")} hazırla</Button>
          ) : undefined
        }
      />
      {(ids ?? []).map((invoice) => (
        <InvoicePanel key={invoice} bridge={bridge} id={invoice} />
      ))}
      {notice === null ? null : (
        <Alert tone="danger" testId="work-order-invoices-notice">
          {notice}
        </Alert>
      )}
    </section>
  );
};

/** A day as `YYYY-MM-DD` on this computer's calendar. */
const isoDay = (date: Date): string =>
  [
    String(date.getFullYear()),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");

/**
 * Dönem servis dökümü (`period-report`, section 6.4, audit N02): an account's completed work
 * orders of a period (as the customer or as the payer: a fleet, an insurer), one row a work order
 * by its object, printed on A4, saved as a PDF or written to Excel. The period starts as this
 * month up to today.
 */
const PeriodReport = ({
  bridge,
  account,
  today = new Date(),
}: {
  readonly bridge: ServiceBridge;
  readonly account: string;
  /** The day the period ends by default (tests give theirs). */
  readonly today?: Date;
}): ReactElement => {
  const [from, setFrom] = useState(() =>
    isoDay(new Date(today.getFullYear(), today.getMonth(), 1))
  );
  const [to, setTo] = useState(() => isoDay(today));
  const [notice, setNotice] = useState<OutputNotice | null>(null);
  const isValid = from !== "" && to !== "" && from <= to;
  return (
    <Panel
      title="Dönem servis dökümü"
      testId="period-report"
      footer={
        isValid ? (
          <OutputActions
            bridge={bridge}
            item={{
              output: "period-report",
              record: account,
              params: { from, to },
            }}
            label="Dönem dökümü çıktısı"
            hasExcel
            onNotice={setNotice}
          />
        ) : undefined
      }
    >
      <PanelForm columns={2}>
        <Field label="İlk gün">
          {(props) => (
            <Input
              {...props}
              type="date"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
            />
          )}
        </Field>
        <Field
          label="Son gün"
          error={
            from !== "" && to !== "" && from > to
              ? "Son gün ilk günden önce olamaz."
              : undefined
          }
        >
          {(props) => (
            <Input
              {...props}
              type="date"
              value={to}
              onChange={(event) => setTo(event.target.value)}
            />
          )}
        </Field>
      </PanelForm>
      {notice === null ? null : (
        <Alert
          variant="inline"
          tone={notice.tone}
          testId="period-report-notice"
        >
          {notice.text}
        </Alert>
      )}
    </Panel>
  );
};

export { InvoicePanel, PeriodReport, WorkOrderInvoices };
