import { WriteFormDialog } from "@handijitcom/app-kit/react";
import { ProgramRefusalError } from "@handijitcom/app-kit";
import {
  Alert,
  ChipGroup,
  Field,
  FormGrid,
  FormGridItem,
  formatMoney,
  MoneyInput,
  Textarea,
  toast,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { sayError, useService } from "../kit";

/** An issued invoice of the job, as its cancel names it. */
type StandingInvoice = {
  readonly id: string;
  readonly number: string | null;
  readonly payable: number;
  /** The e-document recorded on it: it is cancelled where it was made, never here. */
  readonly e_document_number: string | null;
};

/** What becomes of the job's money, chosen of two; nothing is chosen before the user does. */
const MoneyChoice = <Value extends string>({
  label,
  options,
  value,
  onChange,
  isMissing,
}: {
  readonly label: string;
  readonly options: readonly { value: Value; label: string }[];
  readonly value: Value | null;
  readonly onChange: (value: Value) => void;
  readonly isMissing: boolean;
}): ReactElement => (
  <Field
    label={label}
    isRequired
    {...(isMissing && value === null ? { error: "Birini seçin." } : {})}
  >
    {({ id, ...props }) => (
      <ChipGroup<Value>
        id={id}
        aria-describedby={props["aria-describedby"]}
        // Said so, the form refused moves to it: it may stand below what is seen.
        aria-invalid={props["aria-invalid"] === true}
        label={label}
        options={[...options]}
        value={value}
        onChange={(next) => {
          if (next !== null) onChange(next);
        }}
      />
    )}
  </Field>
);

const KEEP_OR_RETURN = [
  { value: "refunded", label: "Geri verdim" },
  { value: "kept", label: "Hesabında kalsın" },
] as const;

/** The sentence of the e-documents that stay to be cancelled where they were made; null for none. */
const eDocumentNote = (invoices: readonly StandingInvoice[]): string | null => {
  const numbers = invoices.flatMap(({ e_document_number: number }) =>
    (number ?? "") === "" ? [] : [number]
  );
  return numbers.length === 0
    ? null
    : `${numbers.join(", ")} numaralı e-belge burada iptal edilmez; kesildiği yerde ayrıca iptal edin.`;
};

/**
 * "İptal et": what became of the money taken, when some was, and why, when the user says it. The
 * parts go back to the shelf, the debt and the invoice go with the job.
 */
const CancelJobDialog = ({
  workOrder,
  received,
  invoices,
  onClose,
  onDone,
}: {
  readonly workOrder: string;
  /** What was taken for the job and is still here. */
  readonly received: number;
  readonly invoices: readonly StandingInvoice[];
  readonly onClose: () => void;
  readonly onDone: () => void;
}): ReactElement => {
  const { ask, call, term } = useService();
  const [money, setMoney] = useState<"refunded" | "kept" | null>(null);
  const [reason, setReason] = useState("");
  const [isChecked, setChecked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const note = eDocumentNote(invoices);
  const submit = async (): Promise<void> => {
    setChecked(true);
    if (received > 0 && money === null) return;
    setSaving(true);
    try {
      const { version } = await call<{ version: number }>(
        "workorder.work-order:get",
        workOrder
      );
      const done = await ask("workorder.transition", {
        id: workOrder,
        version,
        transition: "cancel",
        ...(money === null ? {} : { money }),
        ...(reason.trim() === "" ? {} : { reason: reason.trim() }),
      });
      if (done !== undefined) {
        toast.success(`${term("workOrder")} iptal edildi.`);
        onDone();
        return;
      }
    } catch (cause) {
      setError(sayError(cause));
    }
    setSaving(false);
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={`${term("workOrder")} iptal edilsin mi?`}
      description={`${term("part.plural")} stoka döner, borcu silinir. İptali sonra geri alabilirsiniz.`}
      submitLabel="İptal et"
      cancelLabel="Vazgeç"
      onSubmit={submit}
      isSubmitting={isSaving}
      isDirty={money !== null || reason !== ""}
      error={error}
      size="compact"
      testId="cancel-job"
    >
      <FormGrid>
        {received === 0 ? null : (
          <FormGridItem span={12}>
            <MoneyChoice
              label={`${formatMoney(received)} alındı`}
              options={KEEP_OR_RETURN}
              value={money}
              onChange={setMoney}
              isMissing={isChecked}
            />
          </FormGridItem>
        )}
        {invoices.length === 0 ? null : (
          <FormGridItem span={12}>
            <Alert tone={note === null ? "info" : "warning"}>
              {[
                `Kesilen fatura da iptal olur: ${invoices
                  .map(
                    ({ number, payable }) =>
                      `${number ?? ""} (${formatMoney(payable)})`
                  )
                  .join(", ")}.`,
                note,
              ]
                .filter(Boolean)
                .join(" ")}
            </Alert>
          </FormGridItem>
        )}
        <FormGridItem span={12}>
          <Field label="Neden (isteğe bağlı)">
            {(props) => (
              <Textarea
                {...props}
                rows={2}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

/**
 * "İptali geri al" of a job whose money was written as given back (where that money is now), or whose
 * invoice was cancelled with it: that one stays cancelled.
 */
const RestoreJobDialog = ({
  refunded,
  invoices,
  onClose,
  onRestore,
}: {
  readonly refunded: number;
  /** The numbers of its cancelled invoices. */
  readonly invoices: readonly string[];
  readonly onClose: () => void;
  readonly onRestore: (
    money: "given" | "here" | null
  ) => Promise<string | null>;
}): ReactElement => {
  const [money, setMoney] = useState<"given" | "here" | null>(null);
  const [isChecked, setChecked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="İptal geri alınsın mı?"
      submitLabel="İptali geri al"
      cancelLabel="Vazgeç"
      onSubmit={async () => {
        setChecked(true);
        if (refunded > 0 && money === null) return;
        setSaving(true);
        setError(await onRestore(money));
        setSaving(false);
      }}
      isSubmitting={isSaving}
      error={error}
      size="compact"
      testId="restore-job"
    >
      <FormGrid>
        {refunded === 0 ? null : (
          <FormGridItem span={12}>
            <MoneyChoice
              label={`İptalde müşteriye ${formatMoney(refunded)} geri verildi olarak yazıldı. Para şimdi kimde?`}
              options={[
                { value: "here", label: "Bende" },
                { value: "given", label: "Müşteride" },
              ]}
              value={money}
              onChange={setMoney}
              isMissing={isChecked}
            />
          </FormGridItem>
        )}
        {invoices.length === 0 ? null : (
          <FormGridItem span={12}>
            <Alert tone="info">
              {`${invoices.join(", ")} ${invoices.length === 1 ? "faturası" : "faturaları"} iptal kalır; gerekirse yeniden kesin.`}
            </Alert>
          </FormGridItem>
        )}
      </FormGrid>
    </WriteFormDialog>
  );
};

/** "Para geri ver": what was taken over the job, out of where it was taken into. */
const RefundDialog = ({
  workOrder,
  toReturn,
  onClose,
  onDone,
}: {
  readonly workOrder: string;
  readonly toReturn: number;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): ReactElement => {
  const { ask } = useService();
  const [amount, setAmount] = useState<number | null>(toReturn);
  const [missing, setMissing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const submit = async (): Promise<void> => {
    if (amount === null || amount <= 0) {
      setMissing("Geri verilen tutarı yazın.");
      return;
    }
    setSaving(true);
    try {
      if (
        (await ask("workorder.refund", { workOrder, amount })) !== undefined
      ) {
        toast.success(`${formatMoney(amount)} geri verildi yazıldı.`);
        onDone();
        return;
      }
    } catch (cause) {
      const field =
        cause instanceof ProgramRefusalError
          ? cause.fields.find((each) => each.field === "amount")?.message
          : undefined;
      setMissing(field ?? null);
      setError(field === undefined ? sayError(cause) : null);
    }
    setSaving(false);
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="Para geri ver"
      description="Para, alındığı kasadan ya da bankadan bugünün tarihiyle çıkar."
      submitLabel="Geri verdim"
      onSubmit={submit}
      isSubmitting={isSaving}
      isDirty={amount !== toReturn}
      error={error}
      size="compact"
      testId="refund-dialog"
    >
      <Field
        label="Geri verilen"
        isRequired
        {...(missing === null ? {} : { error: missing })}
      >
        {(props) => (
          <MoneyInput
            {...props}
            minorDigits={2}
            currency="TL"
            value={amount}
            onChange={(value) => {
              setAmount(value);
              setMissing(null);
            }}
          />
        )}
      </Field>
    </WriteFormDialog>
  );
};

export type { StandingInvoice };
export {
  CancelJobDialog,
  eDocumentNote,
  KEEP_OR_RETURN,
  MoneyChoice,
  RefundDialog,
  RestoreJobDialog,
};
