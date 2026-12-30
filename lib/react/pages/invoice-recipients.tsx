import { WriteFormDialog } from "@handijitcom/app-kit/react";
import { untaxedLines } from "@handijitcom/domain-commercial-document";
import type { UntaxedLines } from "@handijitcom/domain-commercial-document";
import { ExemptionField } from "@handijitcom/domain-commercial-document/react";
import { FormGrid, FormGridItem, toast } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { sayError, useLoad, useService } from "../kit";
import type { Load, OutputItem } from "../kit";
import { CustomerField } from "./customer-field";

/** Who a payer's invoice is made out to, as the operations take it. */
type Recipient = { readonly payer: string; readonly account: string };

type Payer = { readonly account: string; readonly name: string };

const NOTHING_UNTAXED = untaxedLines([]);

/**
 * What a job's invoices ask before they are issued. Who they are made out to: the payer unless
 * another customer is chosen; the debt and what is paid stay with the payer. And why a line has no
 * VAT, once for them all, only when one does not say it.
 */
const useInvoiceQuestions = (
  workOrder: string,
  isAsked: boolean
): {
  /** The answers, as the operations take them. */
  readonly answers: {
    readonly recipients: readonly Recipient[];
    readonly exemption: string | null;
  };
  /** Whether nothing is missing; what is missing is said on its field. */
  readonly check: () => boolean;
  readonly load: Load<unknown>;
  readonly fields: ReactElement | null;
} => {
  const { call } = useService();
  const [chosen, setChosen] = useState<Readonly<Record<string, string | null>>>(
    {}
  );
  const [exemption, setExemption] = useState<string | null>(null);
  const [isChecked, setChecked] = useState(false);
  const load = useLoad(async () => {
    if (!isAsked) return null;
    const [payers, untaxed] = await Promise.all([
      call<readonly Payer[]>("billing.invoice.payers", { workOrder }),
      call<UntaxedLines>("billing.invoice.untaxed", { workOrder }),
    ]);
    return { payers, untaxed };
  }, [workOrder, isAsked]);
  const rows = load.data?.payers ?? [];
  const untaxed = load.data?.untaxed ?? NOTHING_UNTAXED;
  /** Whom a payer's invoice goes to: the payer until told otherwise, null while the box is emptied. */
  const recipientOf = (payer: string): string | null =>
    chosen[payer] === undefined ? payer : chosen[payer];
  const isNobody = rows.some(({ account }) => recipientOf(account) === null);
  const isUnsaid = isAsked && untaxed.unsaid > 0 && exemption === null;
  return {
    answers: {
      recipients: rows.map(({ account }) => ({
        payer: account,
        account: recipientOf(account) ?? account,
      })),
      exemption,
    },
    check: () => {
      setChecked(true);
      return !isUnsaid && !isNobody;
    },
    load,
    fields: !isAsked ? null : (
      <>
        {rows.map((payer) => {
          const recipient = recipientOf(payer.account);
          const isOther = recipient !== null && recipient !== payer.account;
          return (
            <FormGridItem key={payer.account} span={12}>
              <CustomerField
                label={
                  rows.length === 1
                    ? "Fatura alıcısı"
                    : `Fatura alıcısı (${payer.name} payı)`
                }
                value={recipient}
                // Another one chosen keeps its own name.
                selectedName={
                  recipient === payer.account ? payer.name : undefined
                }
                onChange={(account) =>
                  setChosen((known) => ({
                    ...known,
                    [payer.account]: account,
                  }))
                }
                error={
                  isChecked && recipient === null
                    ? "Faturanın kime kesileceğini listeden seçin."
                    : undefined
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
        {untaxed.unsaid === 0 ? null : (
          <FormGridItem span={12}>
            <ExemptionField
              untaxed={untaxed}
              value={exemption}
              onChange={setExemption}
              error={
                isChecked && isUnsaid ? "KDV istisna kodunu seçin." : undefined
              }
            />
          </FormGridItem>
        )}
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
  /** The invoices made, to be shown. */
  readonly onIssued: (prints: readonly OutputItem[]) => void;
}): ReactElement => {
  const { call } = useService();
  const asked = useInvoiceQuestions(workOrder, true);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const submit = async (): Promise<void> => {
    if (!asked.check()) return;
    setSaving(true);
    try {
      const made = await call<readonly { id: string; number: string | null }[]>(
        "billing.invoice.issueWorkOrder",
        { workOrder, ...asked.answers }
      );
      toast.success(
        `Fatura kesildi: ${made
          .map((each) => each.number ?? "")
          .filter(Boolean)
          .join(", ")}.`
      );
      onIssued(made.map(({ id }) => ({ output: "invoice", record: id })));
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

export { InvoiceDialog, useInvoiceQuestions };
