import { CollectDialog } from "@handijitcom/app-kit/react";
import type { PaymentMethod } from "@handijitcom/app-kit/react";
import { ConfirmDialog, formatMoney, toast } from "@handijitcom/ui";
import type { ReactElement } from "react";

import { sayError, useService } from "../kit";

/** A customer's account state (`billing.account.state`): Güncel borç and its split. */
type AccountStateRow = {
  readonly balance: number;
  readonly dueDate: string | null;
  readonly overdueDays: number;
  readonly oldestOpenDate: string | null;
  readonly workshop: number;
  readonly delivered: number;
  readonly opening: number;
  /** A contract's fee charged and still open. */
  readonly contracts: number;
  readonly charges: number;
};

/** app-kit's way to pay as billing's method. */
const METHOD_OF: Readonly<Record<PaymentMethod, string>> = {
  cash: "cash",
  card: "card",
  transfer: "wire_transfer",
};

/**
 * Tahsil et (app-kit's `CollectDialog`, UX.md item 8) from the customer, a work order or an
 * invoice: the amount offered is what is owed there, a part may be paid. On a job it closes that job
 * first, else the oldest debt.
 */
const CollectFor = ({
  target,
  suggested,
  title,
  onClose,
  onCollected,
}: {
  readonly target:
    | { readonly account: string }
    | { readonly workOrder: string }
    | { readonly invoice: string };
  readonly suggested: number;
  readonly title: string;
  readonly onClose: () => void;
  readonly onCollected: () => void;
}): ReactElement => {
  const { call } = useService();
  return (
    <CollectDialog
      isOpen
      onClose={onClose}
      suggested={suggested}
      title={title}
      onCollect={async ({ amount, method, accept }) => {
        await call("billing.payment.collect", {
          ...target,
          amount,
          method: METHOD_OF[method],
          // What is paid on a job closes that job first.
          ...("workOrder" in target ? { ownFirst: true } : {}),
          // Money over what is owed: the dialog asked about it itself.
          ...(accept === undefined ? {} : { accept }),
        });
        toast.success(`${formatMoney(amount)} tahsil edildi.`);
        onCollected();
      }}
      testId="collect-dialog"
    />
  );
};

/** A payment as the lists have it. */
type TakenPayment = {
  readonly id: string;
  readonly date: string;
  readonly amount: number;
};

/** "Tahsilatı iptal et", asked wherever a payment stands (the job, Tahsilatlar). */
const CancelPaymentDialog = ({
  payment,
  customer,
  onClose,
  onDone,
}: {
  readonly payment: TakenPayment;
  readonly customer: string;
  readonly onClose: () => void;
  /** The payment is taken back, or could not be (said already): the lists are read again. */
  readonly onDone: () => void;
}): ReactElement => {
  const { call } = useService();
  return (
    <ConfirmDialog
      isOpen
      title="Tahsilat iptal edilsin mi?"
      description={`${customer} · ${formatMoney(payment.amount)}. Tutar kasadan ya da bankadan düşer, müşterinin borcuna geri yazılır. Kesilmiş fatura değişmez.`}
      confirmLabel="Tahsilatı iptal et"
      variant="destructive"
      onClose={onClose}
      onConfirm={async () => {
        try {
          await call("billing.payment.cancel", { payment: payment.id });
          toast.success(
            `${formatMoney(payment.amount)} tahsilat iptal edildi.`
          );
        } catch (cause) {
          toast.error(sayError(cause));
        }
        onClose();
        onDone();
      }}
    />
  );
};

export type { AccountStateRow, TakenPayment };
export { CancelPaymentDialog, CollectFor };
