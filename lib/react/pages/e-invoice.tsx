import { ContentCard, WriteFormDialog } from "@handijitcom/app-kit/react";
import {
  Alert,
  Button,
  DataTable,
  Disclosure,
  Field,
  FormGrid,
  FormGridItem,
  Heading,
  IconButton,
  Input,
  Modal,
  ReadOnlyValue,
  toast,
  Tooltip,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { RecordAction } from "@handijitcom/app-kit/react";
import type {} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useRef, useState } from "react";
import { Clipboard } from "react-bootstrap-icons";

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

/** A field of GİB's e-Arşiv portal form, as `billing.invoice.eArchive.portal` answers it. */
type PortalField = {
  readonly key: string;
  readonly label: string;
  readonly value: string;
};

/** `billing.invoice.eArchive.portal`'s answer: the portal's form filled from the invoice. */
type PortalSheet = {
  readonly issues: readonly {
    readonly field: string;
    readonly message: string;
  }[];
  readonly invoice: readonly PortalField[];
  readonly buyer: readonly PortalField[];
  readonly lines: readonly {
    readonly position: number;
    readonly fields: readonly PortalField[];
  }[];
  readonly totals: readonly PortalField[];
  readonly note: string | null;
};

/** Where the file goes and what the printout is, in three sentences. */
const E_INVOICE_HELP =
  "Dosya, GİB'in UBL-TR biçiminde imzasız e-Fatura ya da e-Arşiv faturasıdır: özel entegratörünüzün portalına yükleyin, entegratör mali mührüyle imzalayıp GİB'e iletir. GİB'in ücretsiz e-Arşiv portalını kullanıyorsanız e-Arşiv portalına aktar ile alanları sırayla kopyalayıp portala yapıştırın. e-Belge kesilince numarasını ve ETTN'yi buraya yazın; basılı fatura e-belgenin yerine geçmez.";

/** How the portal sheet is used, in the portal's own words. */
const PORTAL_HELP =
  "GİB e-Arşiv portalında Belge İşlemleri altındaki fatura oluşturma ekranını açın. Alanları buradaki sırayla kopyalayıp portala yapıştırın; tutarlar portala yazıldığı gibi, para birimi olmadan gösterilir. ETTN'yi ve belge numarasını portal kendisi verir. Faturayı portalda oluşturup imzaladıktan sonra Numarayı yaz ile portalın numarasını ve ETTN'yi kaydedin.";

/** Puts a value on the clipboard and says so in the field's name. */
const copyValue = async (label: string, value: string): Promise<void> => {
  try {
    await navigator.clipboard.writeText(value);
    toast.success(`${label} kopyalandı.`);
  } catch {
    toast.error("Kopyalanamadı. Değeri seçip kendiniz kopyalayın.");
  }
};

/** A value with its copy button: one click puts it on the clipboard. */
const CopyButton = ({
  label,
  value,
}: {
  readonly label: string;
  readonly value: string;
}): ReactElement => (
  <Tooltip content={`${label} kopyala`}>
    <IconButton
      icon={<Clipboard aria-hidden="true" />}
      label={`${label} kopyala`}
      size="sm"
      variant="ghost"
      // eslint-disable-next-line handijit/no-dropped-press -- the clipboard answers at once and an icon button has no waiting state
      onClick={() => void copyValue(label, value)}
    />
  </Tooltip>
);

/** A field of the portal's form: its label, its value and its copy button. */
const PortalValue = ({ field }: { readonly field: PortalField }) => (
  <ReadOnlyValue
    label={field.label}
    value={
      <span className="hd-service-copy hd-service-copy--text">
        <span>{field.value === "" ? "–" : field.value}</span>
        {field.value === "" ? null : (
          <CopyButton label={field.label} value={field.value} />
        )}
      </span>
    }
  />
);

/** The fields that take a whole row: free text. */
const WIDE_FIELDS: ReadonlySet<string> = new Set(["buyer.address", "note"]);

/** The portal's columns of a line, in its order: a column only when a line has it. */
const LINE_KEYS = [
  "description",
  "quantity",
  "unit",
  "unitPrice",
  "discount",
  "amount",
  "vatRate",
  "vatAmount",
] as const;

/** A part's name as the portal's panel names it (a block inside the sheet). */
const PartTitle = ({ title }: { readonly title: string }): ReactElement => (
  <FormGridItem span={12}>
    <Heading level={3} size="xs">
      {title}
    </Heading>
  </FormGridItem>
);

/** A part of the form as the portal names it, its fields side by side. */
const PortalPart = ({
  title,
  fields,
}: {
  readonly title: string;
  readonly fields: readonly PortalField[];
}): ReactElement => (
  <>
    <PartTitle title={title} />
    {fields.map((field) => (
      <FormGridItem key={field.key} span={WIDE_FIELDS.has(field.key) ? 12 : 4}>
        <PortalValue field={field} />
      </FormGridItem>
    ))}
  </>
);

/**
 * e-Arşiv portalına aktar (the document dialog, 1040: a sheet to copy from, not a form): GİB's
 * free e-Arşiv portal takes no file, so the invoice is laid out as the portal's invoice form, part
 * by part in its order, each value with its copy button; what keeps the invoice from the portal is
 * listed first. "Numarayı yaz" closes it and opens e-Belge bilgisi for the number and the ETTN
 * the portal gave.
 */
const EArchivePortalDialog = ({
  invoiceId,
  number,
  onClose,
  onWriteNumber,
}: {
  readonly invoiceId: string;
  readonly number: string;
  readonly onClose: () => void;
  readonly onWriteNumber: () => void;
}): ReactElement => {
  const { call } = useService();
  const sheet = useLoad(
    () =>
      call<PortalSheet>("billing.invoice.eArchive.portal", {
        invoice: invoiceId,
      }),
    [invoiceId]
  );
  const writeRef = useRef<HTMLButtonElement>(null);
  const data = sheet.data;
  // Each column with its label, only those some line has (a discount on one line only).
  const lineColumns = LINE_KEYS.flatMap((key) => {
    const found = data?.lines
      .flatMap((line) => line.fields)
      .find((field) => field.key === key);
    return found === undefined ? [] : [{ key, label: found.label }];
  });
  return (
    <Modal
      isOpen
      onClose={onClose}
      title={`e-Arşiv portalına aktar · ${number}`}
      closeLabel="Kapat"
      // A sheet to copy from, not a form (TASARIM §4: the document dialog).
      size="document"
      initialFocus={writeRef}
      testId="e-archive-portal"
      footer={
        <>
          <Button
            type="button"
            variant={UIVariant.SECONDARY}
            size={UISize.MEDIUM}
            onClick={onClose}
          >
            Kapat
          </Button>
          <Button
            type="button"
            ref={writeRef}
            variant={UIVariant.PRIMARY}
            size={UISize.MEDIUM}
            onClick={onWriteNumber}
          >
            Numarayı yaz
          </Button>
        </>
      }
    >
      {sheet.error !== null ? (
        <Alert tone="danger" title="Fatura okunamadı">
          {sayError(sheet.error)}
        </Alert>
      ) : data === null ? null : (
        <FormGrid>
          <FormGridItem span={12}>
            <Alert tone="info" variant="inline">
              {PORTAL_HELP}
            </Alert>
          </FormGridItem>
          {data.issues.length === 0 ? null : (
            <FormGridItem span={12}>
              <Alert tone="warning" title="Portala aktarmadan önce düzeltin">
                <ul>
                  {data.issues.map((issue) => (
                    <li key={`${issue.field}:${issue.message}`}>
                      {issue.message}
                    </li>
                  ))}
                </ul>
              </Alert>
            </FormGridItem>
          )}
          {data.invoice.length === 0 ? null : (
            <>
              <PortalPart title="Fatura bilgileri" fields={data.invoice} />
              <PortalPart title="Alıcı bilgileri" fields={data.buyer} />
              <PartTitle title="Mal ve hizmet bilgileri" />
              <FormGridItem span={12}>
                <DataTable<(typeof data.lines)[number]>
                  label="Mal ve hizmet bilgileri"
                  rows={data.lines}
                  getRowKey={(line) => String(line.position)}
                  columns={lineColumns.map(({ key, label }, index) => ({
                    key,
                    label,
                    ...(index === 0 ? { isAlwaysVisible: true } : {}),
                    render: (line) => {
                      const field = line.fields.find(
                        (each) => each.key === key
                      );
                      return field === undefined ? (
                        "–"
                      ) : (
                        <span className="hd-service-copy">
                          <span>{field.value}</span>
                          <CopyButton label={field.label} value={field.value} />
                        </span>
                      );
                    },
                  }))}
                />
              </FormGridItem>
              <PortalPart title="Toplamlar" fields={data.totals} />
              {data.note === null ? null : (
                <PortalPart
                  title="Not"
                  fields={[{ key: "note", label: "Not", value: data.note }]}
                />
              )}
            </>
          )}
        </FormGrid>
      )}
    </Modal>
  );
};

/**
 * The e-Belge part of an invoice: its state (`check`), the actions that save the file and record
 * the e-document, its card on Özet (the kind, the recorded number and ETTN, what the file needs,
 * the help; an e-Arşiv invoice's "e-Arşiv portalına aktar") and its dialogs. An invoice that is
 * not issued has none.
 */
const useEInvoice = (
  invoiceId: string,
  isIssued: boolean,
  number: string
): {
  readonly actions: readonly RecordAction[];
  readonly card: ReactElement | null;
  readonly dialog: ReactElement | null;
} => {
  const { call, bridge } = useService();
  const [round, setRound] = useState(0);
  // The e-document's dialog, with the file's number and ETTN suggested or, after the portal's
  // sheet, empty (the portal gives its own); the portal's sheet.
  const [recording, setRecording] = useState<"file" | "portal" | null>(null);
  const [isPortal, setPortal] = useState(false);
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
    return { actions: [], card: null, dialog: null };
  return {
    actions: [
      {
        id: "e-invoice",
        label: "e-Fatura XML olarak kaydet",
        onSelect: () => save(),
      },
      {
        id: "e-document",
        label: "e-Belge bilgisi",
        onSelect: () => setRecording("file"),
      },
    ],
    // Closed for a business that sends none; its number recorded, it is read at once.
    card: (
      <ContentCard>
        <Disclosure
          variant="plain"
          summary="e-Fatura ve e-Arşiv"
          {...(state.eDocumentNumber === null ? {} : { isOpen: true })}
        >
          <FormGrid>
            <FormGridItem span={4}>
              <ReadOnlyValue
                label="e-Belge türü"
                value={state.kind === "efatura" ? "e-Fatura" : "e-Arşiv fatura"}
              />
            </FormGridItem>
            {state.eDocumentNumber === null ? null : (
              <>
                <FormGridItem span={4}>
                  <ReadOnlyValue
                    label="e-Belge no"
                    value={state.eDocumentNumber}
                  />
                </FormGridItem>
                <FormGridItem span={4}>
                  <ReadOnlyValue
                    label="ETTN"
                    value={state.eDocumentUuid ?? "–"}
                  />
                </FormGridItem>
              </>
            )}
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
            {/* GİB's free e-Arşiv portal takes no file: its form, field by field. */}
            {state.kind === "earsiv" ? (
              <FormGridItem span={12}>
                <Button
                  type="button"
                  variant={UIVariant.SECONDARY}
                  size={UISize.MEDIUM}
                  onClick={() => setPortal(true)}
                  testId="e-archive-portal-open"
                >
                  e-Arşiv portalına aktar
                </Button>
              </FormGridItem>
            ) : null}
          </FormGrid>
        </Disclosure>
      </ContentCard>
    ),
    dialog: isPortal ? (
      <EArchivePortalDialog
        invoiceId={invoiceId}
        number={number}
        onClose={() => setPortal(false)}
        onWriteNumber={() => {
          setPortal(false);
          setRecording("portal");
        }}
      />
    ) : recording === null ? null : (
      <EDocumentDialog
        invoiceId={invoiceId}
        state={state}
        source={recording}
        onClose={() => setRecording(null)}
        onSaved={() => {
          setRecording(null);
          setRound((value) => value + 1);
        }}
      />
    ),
  };
};

/**
 * e-Belge bilgisi (FormDialog 480): the e-document's number and ETTN, the recorded ones or else
 * the file's (an integrator that takes the file keeps them); after the portal's sheet nothing is
 * suggested (the portal gives its own number and ETTN); blank clears.
 */
const EDocumentDialog = ({
  invoiceId,
  state,
  source,
  onClose,
  onSaved,
}: {
  readonly invoiceId: string;
  readonly state: EInvoiceCheck;
  readonly source: "file" | "portal";
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call } = useService();
  const initialNumber =
    state.eDocumentNumber ?? (source === "file" ? (state.number ?? "") : "");
  const initialUuid =
    state.eDocumentUuid ?? (source === "file" ? state.uuid : "");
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
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="e-Belge bilgisi"
      description={
        source === "portal"
          ? "e-Arşiv portalının bu fatura için verdiği belge numarasını ve ETTN'yi yazın."
          : "Entegratörünüzün ya da GİB portalının bu fatura için verdiği numarayı ve ETTN'yi yazın."
      }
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
    </WriteFormDialog>
  );
};

export { E_INVOICE_HELP, EArchivePortalDialog, useEInvoice };
export type { EInvoiceCheck, PortalSheet };
