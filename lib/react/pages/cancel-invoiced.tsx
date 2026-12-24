import { WriteFormDialog } from "@handijitcom/app-kit/react";
import {
  Checkbox,
  Field,
  formatMoney,
  FormGrid,
  FormGridItem,
  Textarea,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

type StandingInvoice = {
  readonly id: string;
  readonly number: string | null;
  readonly payable: number;
  readonly e_document_number?: string | null;
};

/**
 * Cancelling a job opened again after its invoice: the invoice would stay valid with no debt behind
 * it, so it is named and taken back with the job unless the user leaves it.
 */
const CancelInvoicedDialog = ({
  title,
  invoices,
  onClose,
  onSubmit,
}: {
  readonly title: string;
  readonly invoices: readonly StandingInvoice[];
  readonly onClose: () => void;
  readonly onSubmit: (reason: string, cancelInvoices: boolean) => Promise<void>;
}): ReactElement => {
  const [reason, setReason] = useState("");
  const [isWithInvoices, setWithInvoices] = useState(true);
  const [error, setError] = useState<string | undefined>();
  const [isSaving, setSaving] = useState(false);
  const isMany = invoices.length > 1;
  const named = invoices
    .map(({ number, payable }) => `${number ?? ""} (${formatMoney(payable)})`)
    .join(", ");
  const eDocuments = invoices.flatMap(({ e_document_number: number }) =>
    (number ?? "") === "" ? [] : [number]
  );
  const hint = isWithInvoices
    ? eDocuments.length === 0
      ? undefined
      : `${eDocuments.join(", ")} numaralı e-belge burada iptal edilmez, kesildiği yerde ayrıca iptal edin.`
    : `${isMany ? "Faturalar" : "Fatura"} geçerli kalır, müşterinin borcu silinir.`;
  const submit = async (): Promise<void> => {
    if (reason.trim() === "") {
      setError("Nedenini yazın.");
      return;
    }
    setSaving(true);
    await onSubmit(reason.trim(), isWithInvoices);
    setSaving(false);
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={title}
      description={`Kesilmiş fatura var: ${named}.`}
      submitLabel="İptal et"
      cancelLabel="Vazgeç"
      onSubmit={submit}
      isSubmitting={isSaving}
      isDirty={reason !== ""}
      size="compact"
      testId="cancel-invoiced"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field label="Neden" isRequired error={error}>
            {(props) => (
              <Textarea
                {...props}
                rows={3}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Checkbox
            label={isMany ? "Faturaları da iptal et" : "Faturayı da iptal et"}
            {...(hint === undefined ? {} : { description: hint })}
            checked={isWithInvoices}
            onChange={(event) => setWithInvoices(event.target.checked)}
          />
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

export { CancelInvoicedDialog };
