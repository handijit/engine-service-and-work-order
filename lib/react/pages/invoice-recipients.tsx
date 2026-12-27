import { WriteFormDialog } from "@handijitcom/app-kit/react";
import { FormGrid, FormGridItem, toast } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { sayError, useLoad, useService } from "../kit";
import type { Load } from "../kit";
import { CustomerField } from "./customer-field";

/** Who a payer's invoice is made out to, as the operations take it. */
type Recipient = { readonly payer: string; readonly account: string };

type Payer = { readonly account: string; readonly name: string };

/**
 * Who the job's invoices are made out to: the payer unless another customer is chosen. The debt and
 * what is paid stay with the payer.
 */
const useInvoiceRecipients = (
  workOrder: string,
  isAsked: boolean
): {
  readonly recipients: readonly Recipient[];
  readonly load: Load<unknown>;
  readonly fields: ReactElement | null;
} => {
  const { call } = useService();
  const [chosen, setChosen] = useState<Readonly<Record<string, string>>>({});
  const payers = useLoad(
    () =>
      isAsked
        ? call<readonly Payer[]>("billing.invoice.payers", { workOrder })
        : Promise.resolve([] as readonly Payer[]),
    [workOrder, isAsked]
  );
  const rows = payers.data ?? [];
  return {
    recipients: rows.map(({ account }) => ({
      payer: account,
      account: chosen[account] ?? account,
    })),
    load: payers,
    fields: !isAsked ? null : (
      <>
        {rows.map((payer) => {
          const isOther =
            (chosen[payer.account] ?? payer.account) !== payer.account;
          return (
            <FormGridItem key={payer.account} span={12}>
              <CustomerField
                label={
                  rows.length === 1
                    ? "Fatura alıcısı"
                    : `Fatura alıcısı (${payer.name} payı)`
                }
                value={chosen[payer.account] ?? payer.account}
                // Another one chosen keeps its own name.
                selectedName={isOther ? undefined : payer.name}
                onChange={(account) =>
                  setChosen((known) => ({
                    ...known,
                    [payer.account]: account ?? payer.account,
                  }))
                }
              />
              {isOther ? (
                <p className="hd-service-line__note">
                  {`İşin borcu ve ödemesi ${payer.name} hesabında kalır.`}
                </p>
              ) : null}
            </FormGridItem>
          );
        })}
      </>
    ),
  };
};

/** Fatura kes: who the invoice of a handed-over job is made out to, then it is issued. */
const InvoiceDialog = ({
  workOrder,
  onClose,
  onIssued,
}: {
  readonly workOrder: string;
  readonly onClose: () => void;
  readonly onIssued: () => void;
}): ReactElement => {
  const { call } = useService();
  const asked = useInvoiceRecipients(workOrder, true);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const submit = async (): Promise<void> => {
    setSaving(true);
    try {
      const made = await call<readonly { number: string | null }[]>(
        "billing.invoice.issueWorkOrder",
        { workOrder, recipients: asked.recipients }
      );
      toast.success(
        `Fatura kesildi: ${made
          .map((each) => each.number ?? "")
          .filter(Boolean)
          .join(", ")}.`
      );
      onIssued();
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="Fatura kes"
      submitLabel="Fatura kes"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      reads={[asked.load]}
      size="compact"
      testId="invoice-dialog"
    >
      <FormGrid>{asked.fields}</FormGrid>
    </WriteFormDialog>
  );
};

export { InvoiceDialog, useInvoiceRecipients };
