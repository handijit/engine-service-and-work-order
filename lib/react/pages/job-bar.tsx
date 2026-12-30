import { useFooterClearance } from "@handijitcom/app-kit/react";
import {
  Button,
  DataTable,
  formatDate,
  formatMoney,
  Modal,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement, ReactNode } from "react";
import { useState } from "react";

import { CancelPaymentDialog } from "./account";
import type { TakenPayment } from "./account";
import type { JobLines } from "./work-order-lines";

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

/**
 * The job's money, in sight wherever the page stands: Toplam, Alınan (its payments behind it), Kalan
 * or what is to be given back, and the one step of it.
 */
const JobBar = ({
  data,
  isCancelled,
  payments,
  customer,
  action,
  onChanged,
}: {
  readonly data: JobLines;
  readonly isCancelled: boolean;
  /** What was taken for the job itself. */
  readonly payments: readonly TakenPayment[];
  readonly customer: string;
  /** Tahsil et, or Para geri ver. */
  readonly action: ReactNode;
  readonly onChanged: () => void;
}): ReactElement => {
  const [isListing, setListing] = useState(false);
  const barRef = useFooterClearance<HTMLDivElement>();
  const { amount, money } = data;
  const figure = (
    label: string,
    kurus: number,
    isStrong = false
  ): ReactElement => (
    <div>
      <dt>{label}</dt>
      <dd className={isStrong ? "is-strong" : undefined}>
        {label === "Alınan" && payments.length > 0 ? (
          <Button
            type="button"
            size={UISize.SMALL}
            variant={UIVariant.GHOST}
            aria-label={`Alınan ödemeler: ${formatMoney(kurus)}`}
            onClick={() => setListing(true)}
          >
            {formatMoney(kurus)}
          </Button>
        ) : (
          formatMoney(kurus)
        )}
      </dd>
    </div>
  );
  return (
    <div className="hd-service-bar" data-testid="job-bar" ref={barRef}>
      <dl>
        {figure("Toplam", amount.gross, true)}
        {isCancelled && money.received === 0
          ? null
          : figure("Alınan", money.received)}
        {money.toReturn > 0
          ? figure("Geri verilecek", money.toReturn, true)
          : isCancelled
            ? null
            : figure("Kalan", money.remaining, true)}
      </dl>
      {action}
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
    </div>
  );
};

export { JobBar };
