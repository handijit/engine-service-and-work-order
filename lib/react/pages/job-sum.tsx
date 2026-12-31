import {
  ContentCard,
  DiscountField,
  LeaveQuestion,
} from "@handijitcom/app-kit/react";
import { discountText, parseDiscount } from "@handijitcom/app-kit";
import type { Discount } from "@handijitcom/app-kit";
import {
  Button,
  DataTable,
  Field,
  formatDate,
  formatMoney,
  Modal,
  RecordLink,
  SegmentedControl,
  toast,
  TotalsList,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { TotalsListItem } from "@handijitcom/ui";
import type { ReactElement, ReactNode } from "react";
import { useState } from "react";

import { useService } from "../kit";
import { savedWork } from "../saved-work";
import { CancelPaymentDialog } from "./account";
import type { TakenPayment } from "./account";
import { useTyped } from "./use-typed";
import type { JobWork } from "./work-order-lines";

/** What was taken for a job, each payment with the way to take it back. */
const PaymentsDialog = ({
  payments,
  customer,
  elsewhere,
  onClose,
  onCancelled,
}: {
  readonly payments: readonly TakenPayment[];
  /** What of them closed another debt of the customer. */
  readonly elsewhere: number;
  readonly customer: string;
  readonly onClose: () => void;
  readonly onCancelled: () => void;
}): ReactElement => {
  const [cancelling, setCancelling] = useState<TakenPayment | null>(null);
  return (
    <>
      <Modal
        isOpen
        onClose={onClose}
        title="Alınan ödemeler"
        {...(elsewhere === 0
          ? {}
          : {
              description: `Bunun ${formatMoney(elsewhere)} kadarı müşterinin başka bir borcuna sayıldı.`,
            })}
        testId="payments"
      >
        <DataTable<TakenPayment>
          label="Alınan ödemeler"
          rows={payments}
          getRowKey={(row) => row.id}
          columns={[
            {
              key: "date",
              label: "Tarih",
              isAlwaysVisible: true,
              render: (row) => formatDate(row.date),
            },
            {
              key: "amount",
              label: "Tutar",
              isMoney: true,
              readOnly: "final",
              isAlwaysVisible: true,
              render: (row) => formatMoney(row.amount),
            },
            {
              key: "actions",
              srLabel: "İşlemler",
              isAlwaysVisible: true,
              render: (row) => (
                <div className="hd-service-actions hd-service-nowrap">
                  <Button
                    type="button"
                    variant={UIVariant.SECONDARY}
                    size={UISize.SMALL}
                    onClick={() => setCancelling(row)}
                  >
                    Tahsilatı iptal et
                  </Button>
                </div>
              ),
            },
          ]}
        />
      </Modal>
      {cancelling === null ? null : (
        <CancelPaymentDialog
          payment={cancelling}
          customer={customer}
          onClose={() => setCancelling(null)}
          onDone={onCancelled}
        />
      )}
    </>
  );
};

const VAT_WAYS = [
  { value: "in", label: "KDV dahil" },
  { value: "out", label: "KDV hariç" },
];

/**
 * Tutar, the one place a job's money is told (ux/oto-servis.md 1.6): its parts and its labour, the
 * discount typed where it is taken off, whether the prices have their VAT in them, the whole, what
 * was taken (its payments behind it), what is left or is to be given back, and the one step of it.
 */
const JobSum = ({
  workOrder,
  work,
  isLocked,
  isCancelled,
  payments,
  customer,
  action,
  onChanged,
}: {
  readonly workOrder: string;
  readonly work: JobWork;
  /** The job is over: its discount and its VAT are only read. */
  readonly isLocked: boolean;
  readonly isCancelled: boolean;
  /** What was taken for the job itself. */
  readonly payments: readonly TakenPayment[];
  readonly customer: string;
  /** Tahsil et, or Para geri ver. */
  readonly action: ReactNode;
  readonly onChanged: () => void;
}): ReactElement | null => {
  const { ask, term } = useService();
  const [isListing, setListing] = useState(false);
  const { data, parts, labour, write } = work;
  const typed = useTyped<Discount | null>(
    data?.discount ?? null,
    // Money taken over what is left is asked of; closed without an answer, nothing changes.
    (value) =>
      write(() => ask("workorder.change", { workOrder, discount: value })),
    undefined,
    (a, b) => discountText(a) === discountText(b)
  );
  if (data === null) return null;
  const { amount, money, isVatIncluded } = data;
  const row = (name: string, kurus: number): TotalsListItem => ({
    term: name,
    description: formatMoney(kurus),
  });
  const isPercent = typed.value !== null && "rate" in typed.value;
  const discount: TotalsListItem = {
    term: "İskonto",
    description: (
      <div
        className="hd-service-sum__discount"
        onBlur={({ target }) => {
          // A text that is neither an amount nor a percent says so itself and saves nothing.
          if (
            target instanceof HTMLInputElement &&
            !("error" in parseDiscount(target.value))
          )
            typed.settle();
        }}
      >
        <Field label="İskonto" isLabelHidden {...typed.field}>
          {(props) => (
            <DiscountField
              {...props}
              placeholder="250 ya da %10"
              value={typed.value}
              onChange={typed.change}
              testId="job-discount"
            />
          )}
        </Field>
      </div>
    ),
  };
  const setVat = async (way: string): Promise<void> => {
    const problem = await write(() =>
      ask("workorder.change", { workOrder, vatIncluded: way === "in" })
    );
    if (problem !== null) toast.error(problem);
  };
  // A cancelled job is owed by nobody.
  const others = isCancelled ? 0 : amount.gross - money.total;
  const received: TotalsListItem = {
    term: "Alınan",
    description:
      payments.length === 0 ? (
        formatMoney(money.received)
      ) : (
        <RecordLink
          label={`Alınan ödemeler: ${formatMoney(money.received)}`}
          onOpen={() => setListing(true)}
        >
          {formatMoney(money.received)}
        </RecordLink>
      ),
  };
  return (
    <ContentCard title="Tutar" testId="job-sum">
      <div className="hd-service-sum">
        <TotalsList
          items={[
            row(
              term("part.plural"),
              parts.reduce((sum, line) => sum + line.net, work.typed.parts)
            ),
            row("İşçilik", labour.net + work.typed.labour),
            ...(isLocked ? [] : [discount]),
            ...(amount.discount === 0 || (!isLocked && !isPercent)
              ? []
              : [row(amount.discountName, -amount.discount)]),
          ]}
        />
        {isLocked ? null : (
          <SegmentedControl<string>
            className="hd-service-sum__ways"
            label="Fiyatlar"
            options={VAT_WAYS}
            value={isVatIncluded ? "in" : "out"}
            onChange={(way) => void setVat(way)}
            testId="job-vat"
          />
        )}
        <TotalsList
          items={[
            ...(isVatIncluded
              ? []
              : [row("KDV hariç tutar", amount.gross - amount.vat)]),
            ...(amount.vat === 0
              ? []
              : [row(isVatIncluded ? "İçindeki KDV" : "KDV", amount.vat)]),
            { ...row("Toplam", amount.gross), isTotal: true },
            ...(others === 0 ? [] : [row("Diğer ödeyenin payı", others)]),
            ...(isCancelled && money.received === 0 ? [] : [received]),
            ...(money.toReturn > 0
              ? [{ ...row("Geri verilecek", money.toReturn), isTotal: true }]
              : isCancelled
                ? []
                : [{ ...row("Kalan", money.remaining), isTotal: true }]),
          ]}
        />
        {action}
      </div>
      <LeaveQuestion isDirty={typed.isDirty} save={() => savedWork(work)} />
      {isListing ? (
        <PaymentsDialog
          payments={payments}
          elsewhere={money.elsewhere}
          customer={customer}
          onClose={() => setListing(false)}
          onCancelled={() => {
            setListing(false);
            onChanged();
          }}
        />
      ) : null}
    </ContentCard>
  );
};

export { JobSum };
