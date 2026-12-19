import { CollectDialog } from "@handijitcom/app-kit/react";
import type { PaymentMethod } from "@handijitcom/app-kit/react";
import { formatMoney, toast } from "@handijitcom/ui";
import type { ReactElement } from "react";

import { useService } from "../kit";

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
};

/** app-kit's way to pay as billing's method. */
const METHOD_OF: Readonly<Record<PaymentMethod, string>> = {
  cash: "cash",
  card: "card",
  transfer: "wire_transfer",
};

/**
 * Tahsil et (app-kit's `CollectDialog`, UX.md item 8) from the customer, a work order or an
 * invoice: the amount offered is what is owed, a part may be paid, the oldest debt closes first.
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
      onCollect={async ({ amount, method }) => {
        await call("billing.payment.collect", {
          ...target,
          amount,
          method: METHOD_OF[method],
        });
        toast.success(`${formatMoney(amount)} tahsil edildi.`);
        onCollected();
      }}
      testId="collect-dialog"
    />
  );
};

export type { AccountStateRow };
export { CollectFor };
