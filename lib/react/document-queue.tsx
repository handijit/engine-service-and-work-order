import { useDocumentActions } from "@handijitcom/app-kit/program-react";
import { DocumentPreview, WriteButton } from "@handijitcom/app-kit/react";
import { Alert, formatDate, Select, UISize, UIVariant } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useEffect, useState } from "react";

/** A printout the data process renders (`outputs:render`), shown in app-kit's `DocumentPreview`. */
type OutputItem = {
  readonly output: string;
  readonly record: string;
  readonly layout?: string;
  readonly params?: Readonly<Record<string, unknown>>;
};

/** A printable document as the preview shows it. */
type ShownDocument = {
  readonly title: string;
  /** What its PDF is called; its title without one. */
  readonly fileName?: string | undefined;
  readonly html: string;
  readonly widthMm: number;
  readonly heightMm?: number;
};

/** A document waiting to be shown; `item` is what it was rendered of, none for a ready one. */
type QueuedDocument = {
  readonly id: number;
  readonly document: ShownDocument;
  readonly item: OutputItem | null;
};

/** The slips given of a job (`outputs.slips`). */
type Slips = {
  readonly slips: readonly {
    readonly slip: string;
    readonly issuedOn: string;
  }[];
  /** The one the printout is when none is asked for; null for a document that is no slip. */
  readonly current: string | null;
  readonly isChanged: boolean;
};

/** A new slip of a corrected job (`params.slip`). */
const NEW_SLIP = "new";

/** What the preview says of a slip already given: a new one of a corrected job, the older ones. */
const SlipNotice = ({
  given: { slips, current, isChanged },
  shown,
  onShow,
}: {
  readonly given: Slips;
  /** The slip in sight. */
  readonly shown: string;
  readonly onShow: (slip: string) => Promise<void>;
}): ReactElement | null => {
  const isGiven = slips.some((each) => each.slip === shown);
  const options = [
    ...(isGiven ? [] : [{ value: shown, label: "Yeni fiş (bugün)" }]),
    ...slips.map((each, index) => ({
      value: each.slip,
      label: `${formatDate(each.issuedOn)} tarihli fiş${
        slips.filter((other) => other.issuedOn === each.issuedOn).length > 1
          ? ` (${String(slips.length - index)})`
          : ""
      }`,
    })),
    // The slip of this delivery, not given yet, while an older one is in sight.
    ...(isGiven && !slips.some((each) => each.slip === current)
      ? [{ value: current as string, label: "Yeni fiş (bugün)" }]
      : []),
  ];
  return (
    <>
      {isChanged && shown === current ? (
        <Alert
          tone="info"
          action={
            <WriteButton
              type="button"
              isWrite={false}
              variant={UIVariant.SECONDARY}
              size={UISize.SMALL}
              onClick={() => onShow(NEW_SLIP)}
            >
              Güncel bilgilerle yeni fiş kes
            </WriteButton>
          }
        >
          Kayıt bu fişten sonra değişti. Yeni fiş bugünün tarihiyle çıkar; bu
          fiş de saklanır.
        </Alert>
      ) : null}
      {options.length > 1 ? (
        <Select<string>
          label="Fiş"
          options={options}
          value={shown}
          onChange={(slip) => {
            if (slip !== null) void onShow(slip);
          }}
        />
      ) : null}
    </>
  );
};

/**
 * The document in sight: Yazdır and PDF kaydet keep it as it was given (`outputs.keep`, ORTAK §15);
 * one only looked at is not kept.
 */
const QueuedPreview = ({
  queued: { document, item },
  onClose,
  render,
  call,
}: {
  readonly queued: QueuedDocument;
  readonly onClose: () => void;
  /** Renders another slip of the same job; null when it could not (said already). */
  readonly render: (item: OutputItem) => Promise<ShownDocument | null>;
  readonly call: <T>(channel: string, input?: unknown) => Promise<T>;
}): ReactElement => {
  const { onPrint, onSavePdf, loadPreview } = useDocumentActions();
  const [shown, setShown] = useState({ document, item });
  const [given, setGiven] = useState<Slips | null>(null);
  const [round, setRound] = useState(0);
  const asked = shown.item;
  useEffect(() => {
    if (item === null) return undefined;
    let isCurrent = true;
    const { output, record, layout } = item;
    void call<Slips>("outputs.slips", {
      output,
      record,
      ...(layout === undefined ? {} : { layout }),
    }).then(
      (found) => {
        if (isCurrent) setGiven(found);
      },
      () => undefined
    );
    return () => {
      isCurrent = false;
    };
  }, [call, item, round]);
  const keep = async (): Promise<void> => {
    if (asked === null) return;
    // A company file that takes no writes keeps nothing: the paper is out all the same.
    await call("outputs.keep", { items: [asked] }).catch(() => undefined);
    // The new slip is the job's own from here on; an older one stays the one in sight.
    if (asked.params?.slip === NEW_SLIP) setShown((now) => ({ ...now, item }));
    setRound((value) => value + 1);
  };
  const show = async (slip: string): Promise<void> => {
    if (item === null) return;
    const next = { ...item, params: { ...item.params, slip } };
    const drawn = await render(next);
    if (drawn !== null) setShown({ document: drawn, item: next });
  };
  const slip = asked?.params?.slip;
  return (
    <DocumentPreview
      isOpen
      onClose={onClose}
      title={shown.document.title}
      document={{
        html: shown.document.html,
        widthMm: shown.document.widthMm,
        ...(shown.document.heightMm === undefined
          ? {}
          : { heightMm: shown.document.heightMm }),
      }}
      fileName={shown.document.fileName ?? shown.document.title}
      notice={
        given === null || given.current === null ? null : (
          <SlipNotice
            given={given}
            shown={typeof slip === "string" ? slip : given.current}
            onShow={show}
          />
        )
      }
      onPrint={async (request) => {
        const answer = await onPrint(request);
        if (answer.printed) await keep();
        return answer;
      }}
      onSavePdf={async (request) => {
        const answer = await onSavePdf(request);
        if (answer.fileName !== null) await keep();
        return answer;
      }}
      loadPreview={loadPreview}
      testId="document-preview"
    />
  );
};

export type { OutputItem, QueuedDocument, ShownDocument };
export { QueuedPreview };
