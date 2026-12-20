import {
  Alert,
  Field,
  FormDialog,
  FormGrid,
  FormGridItem,
  Input,
  ReadOnlyValue,
  toast,
} from "@handijitcom/ui";
import type { MenuItem } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { fieldError, sayError, useLoad, useService } from "../kit";

// The e-Belge part of an issued invoice's page (ORTAK §13): whether it is an e-Fatura or an
// e-Arşiv invoice, what keeps its file from being written, the file saved as XML for the user's
// own integrator, and the e-document issued for it (its number and ETTN), recorded here so the
// program's invoice and the e-document are matched.

/** `billing.invoice.eInvoice.check`'s answer. */
type EInvoiceCheck = {
  readonly kind: "efatura" | "earsiv";
  readonly issues: readonly {
    readonly field: string;
    readonly message: string;
  }[];
  /** The file's number and ETTN. */
  readonly number: string | null;
  readonly uuid: string;
  /** The recorded e-document, or null. */
  readonly eDocumentNumber: string | null;
  readonly eDocumentUuid: string | null;
};

/** Where the file goes and what the printout is, in three sentences. */
const E_INVOICE_HELP =
  "Dosya, GİB'in UBL-TR biçiminde imzasız e-Fatura ya da e-Arşiv faturasıdır: özel entegratörünüzün portalına yükleyin, entegratör mali mührüyle imzalayıp GİB'e iletir. GİB'in ücretsiz e-Arşiv portalını kullanıyorsanız faturayı portalın kendi ekranında düzenleyin. e-Belge kesilince numarasını ve ETTN'yi e-Belge bilgisi ile buraya yazın; basılı fatura e-belgenin yerine geçmez.";

/**
 * The e-Belge part of an invoice: its state (`check`), the actions that save the file and record
 * the e-document, the summary's cells and the dialog. An invoice that is not issued has none.
 */
const useEInvoice = (
  invoiceId: string,
  isIssued: boolean
): {
  readonly actions: readonly MenuItem[];
  readonly summary: ReactElement | null;
  readonly dialog: ReactElement | null;
} => {
  const { call, bridge } = useService();
  const [round, setRound] = useState(0);
  const [isRecording, setRecording] = useState(false);
  const check = useLoad(
    () =>
      isIssued
        ? call<EInvoiceCheck>("billing.invoice.eInvoice.check", {
            invoice: invoiceId,
          })
        : Promise.resolve(null),
    [invoiceId, isIssued, round]
  );
  const state = check.data;
  const save = async (): Promise<void> => {
    try {
      const done = (await bridge.invoke("outputs:e-invoice", {
        invoice: invoiceId,
      })) as { fileName: string | null; error: string | null };
      if (done.error !== null) toast.error(done.error);
      else if (done.fileName !== null)
        toast.success(`${done.fileName} kaydedildi.`);
    } catch {
      toast.error("Dosya yazılamadı. Yeniden deneyin.");
    }
  };
  if (!isIssued || state === null)
    return { actions: [], summary: null, dialog: null };
  return {
    actions: [
      {
        id: "e-invoice",
        label: "e-Fatura XML olarak kaydet",
        onSelect: () => void save(),
      },
      {
        id: "e-document",
        label: "e-Belge bilgisi",
        onSelect: () => setRecording(true),
      },
    ],
    summary: (
      <>
        <FormGridItem span={4}>
          <ReadOnlyValue
            label="e-Belge türü"
            value={state.kind === "efatura" ? "e-Fatura" : "e-Arşiv fatura"}
          />
        </FormGridItem>
        <FormGridItem span={4}>
          <ReadOnlyValue
            label="e-Belge no"
            value={state.eDocumentNumber ?? "–"}
          />
        </FormGridItem>
        <FormGridItem span={4}>
          <ReadOnlyValue label="ETTN" value={state.eDocumentUuid ?? "–"} />
        </FormGridItem>
        {state.issues.length === 0 ? null : (
          <FormGridItem span={12}>
            <Alert
              tone="warning"
              title="e-Fatura dosyası için düzeltin"
              testId="e-invoice-issues"
            >
              <ul>
                {state.issues.map((issue) => (
                  <li key={`${issue.field}:${issue.message}`}>
                    {issue.message}
                  </li>
                ))}
              </ul>
            </Alert>
          </FormGridItem>
        )}
        <FormGridItem span={12}>
          <Alert tone="info" variant="inline" testId="e-invoice-help">
            {E_INVOICE_HELP}
          </Alert>
        </FormGridItem>
      </>
    ),
    dialog: isRecording ? (
      <EDocumentDialog
        invoiceId={invoiceId}
        state={state}
        onClose={() => setRecording(false)}
        onSaved={() => {
          setRecording(false);
          setRound((value) => value + 1);
        }}
      />
    ) : null,
  };
};

/**
 * e-Belge bilgisi (FormDialog 480): the e-document's number and ETTN, the recorded ones or else
 * the file's (an integrator that takes the file keeps them); blank clears.
 */
const EDocumentDialog = ({
  invoiceId,
  state,
  onClose,
  onSaved,
}: {
  readonly invoiceId: string;
  readonly state: EInvoiceCheck;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call } = useService();
  const initialNumber = state.eDocumentNumber ?? state.number ?? "";
  const initialUuid = state.eDocumentUuid ?? state.uuid;
  const [number, setNumber] = useState(initialNumber);
  const [uuid, setUuid] = useState(initialUuid);
  const [error, setError] = useState<unknown>(null);
  const [isSaving, setSaving] = useState(false);
  const submit = async (): Promise<void> => {
    setSaving(true);
    setError(null);
    try {
      await call("billing.invoice.eDocument", {
        invoice: invoiceId,
        number: number.trim() === "" ? null : number,
        uuid: uuid.trim() === "" ? null : uuid,
      });
      toast.success("e-Belge bilgisi kaydedildi.");
      onSaved();
    } catch (caught) {
      setError(caught);
    } finally {
      setSaving(false);
    }
  };
  const general =
    error === null ||
    fieldError(error, "number") !== null ||
    fieldError(error, "uuid") !== null
      ? null
      : sayError(error);
  return (
    <FormDialog
      isOpen
      onClose={onClose}
      title="e-Belge bilgisi"
      description="Entegratörünüzün ya da GİB portalının bu fatura için verdiği numarayı ve ETTN'yi yazın."
      submitLabel="Kaydet"
      onSubmit={submit}
      isSubmitting={isSaving}
      isDirty={number !== initialNumber || uuid !== initialUuid}
      error={general}
      testId="e-document"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field label="e-Belge no" error={fieldError(error, "number")}>
            {(props) => (
              <Input
                {...props}
                placeholder="ABC2027000000001"
                value={number}
                onChange={(event) => setNumber(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field
            label="ETTN"
            hint="e-Belgenin 36 karakterlik ETTN'si."
            error={fieldError(error, "uuid")}
          >
            {(props) => (
              <Input
                {...props}
                value={uuid}
                onChange={(event) => setUuid(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </FormDialog>
  );
};

export { E_INVOICE_HELP, useEInvoice };
export type { EInvoiceCheck };
