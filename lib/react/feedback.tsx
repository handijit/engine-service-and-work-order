import { WriteButton } from "@handijitcom/app-kit/react";
import type { RecordRow } from "@handijitcom/app-kit/records";
import {
  Button,
  Field,
  Modal,
  RatingInput,
  Select,
  Text,
  Textarea,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useEffect, useMemo, useState } from "react";

import type { ServiceBridge } from "./bridge";
import { operationInvoke, rowsOf, valueOf } from "./bridge";
import { NoticeAlert, reporter } from "./notice";
import type { Notice } from "./notice";
import { useRowsChanged } from "./refresh";
import { ServiceRecordScreen } from "./screens";
import { useTerm } from "./terms";

/** What each score means, read aloud and written under the stars. */
const SCORE_LABELS = {
  1: "Çok kötü",
  2: "Kötü",
  3: "Orta",
  4: "İyi",
  5: "Çok iyi",
} as const;

/**
 * A complaint's resolution (the detail's tab): an open one closes with what was done, which
 * also closes its task; a closed one shows how it was resolved.
 */
const CloseComplaint = ({
  bridge,
  row,
  onClosed,
  tell,
}: {
  readonly bridge: ServiceBridge;
  readonly row: RecordRow;
  readonly onClosed: () => void;
  readonly tell: (work: Promise<string>) => void;
}): ReactElement => {
  const [resolution, setResolution] = useState("");
  if (row.open !== true)
    return (
      <Text testId="complaint-resolution">
        {/* A complaint closes only with its resolution. */}
        {String(row.resolution)}
      </Text>
    );
  return (
    <form
      className="hd-service-form"
      aria-label="Şikâyeti kapat"
      onSubmit={(event) => {
        event.preventDefault();
        tell(
          valueOf(
            operationInvoke(bridge)("feedback.complaint.close", {
              id: row.id,
              version: row.version,
              resolution,
            })
          ).then(() => {
            setResolution("");
            onClosed();
            return "Şikâyet kapandı.";
          })
        );
      }}
    >
      <Field
        label="Çözüm"
        isRequired
        requiredLabel="(zorunlu)"
        hint="Yapılanı yazın; şikâyetin görevi de bu notla kapanır."
      >
        {(props) => (
          <Textarea
            {...props}
            value={resolution}
            onChange={(event) => setResolution(event.target.value)}
          />
        )}
      </Field>
      <div>
        <WriteButton type="submit" variant={UIVariant.PRIMARY}>
          Şikâyeti kapat
        </WriteButton>
      </div>
    </form>
  );
};

/**
 * Memnuniyet ve şikâyet (`feedback`, section 6.1, audit N07): the complaints' list and detail
 * (app-kit's record screen), an open one closed in its detail with its resolution; the header's
 * "Memnuniyet puanı gir" records the satisfaction call's score of a delivered work order in a
 * dialog of labelled fields (a low score opens a complaint of its own).
 */
const Feedback = ({
  bridge,
}: {
  readonly bridge: ServiceBridge;
}): ReactElement => {
  const term = useTerm();
  const invoke = useMemo(() => operationInvoke(bridge), [bridge]);
  const rows = useRowsChanged();
  const [notice, setNotice] = useState<Notice | null>(null);
  const tell = reporter(setNotice);
  const [isScoring, setScoring] = useState(false);
  const [orders, setOrders] = useState<{ value: string; label: string }[]>([]);
  const [order, setOrder] = useState<string | null>(null);
  const [score, setScore] = useState<number | null>(null);
  const [note, setNote] = useState("");
  useEffect(() => {
    if (!isScoring) return;
    void rowsOf<{ id: string; code: string }>(
      invoke("workorder.work-order:list", {
        filters: { status: ["delivered", "closed"] },
        sort: { field: "code", direction: "desc" },
        limit: 200,
      })
    ).then((found) =>
      setOrders(found.map((row) => ({ value: row.id, label: row.code })))
    );
  }, [invoke, isScoring]);
  const closeScoring = (): void => {
    setScoring(false);
    setOrder(null);
    setScore(null);
    setNote("");
  };
  const record = () =>
    tell(
      valueOf<{ task: string | null }>(
        invoke("feedback.score.record", {
          workOrder: order,
          score,
          note,
          channel: "phone",
        })
      ).then((done) => {
        closeScoring();
        rows.changed();
        return done.task === null
          ? "Puan kaydedildi."
          : "Puan kaydedildi; düşük puan için şikâyet açıldı.";
      })
    );
  return (
    <section aria-label="Memnuniyet ve şikâyet" className="hd-service-screen">
      <NoticeAlert notice={notice} testId="feedback-notice" />
      <div className="hd-service-screen__main">
        <ServiceRecordScreen
          screen="feedback"
          invoke={invoke}
          subscribe={rows.subscribe}
          actions={
            <WriteButton
              variant={UIVariant.SECONDARY}
              size={UISize.SMALL}
              onClick={() => setScoring(true)}
            >
              Memnuniyet puanı gir
            </WriteButton>
          }
          detailTabs={[
            {
              id: "resolution",
              label: "Çözüm",
              render: (row) => (
                <CloseComplaint
                  key={`${String(row.id)}:${String(row.version)}`}
                  bridge={bridge}
                  row={row}
                  onClosed={rows.changed}
                  tell={tell}
                />
              ),
            },
          ]}
        />
      </div>
      <Modal
        isOpen={isScoring}
        onClose={closeScoring}
        title="Memnuniyet puanı"
        description={`Teslim edilen ${term("workOrder").toLocaleLowerCase("tr")} için müşterinin verdiği puan; düşük puan şikâyet açar.`}
        closeLabel="Kapat"
        footer={
          <>
            <Button variant={UIVariant.SECONDARY} onClick={closeScoring}>
              Vazgeç
            </Button>
            <WriteButton
              variant={UIVariant.PRIMARY}
              disabled={order === null || score === null}
              onClick={record}
            >
              Puanı kaydet
            </WriteButton>
          </>
        }
      >
        <div className="hd-service-form">
          <Field label={term("workOrder")} isRequired requiredLabel="(zorunlu)">
            {(props) => (
              <Select
                id={props.id}
                label={term("workOrder")}
                placeholder="Seçin"
                options={orders}
                value={order}
                onChange={setOrder}
              />
            )}
          </Field>
          {/* The stars are their own labelled group (ui's fieldset and legend). */}
          <RatingInput
            label="Puan"
            required
            value={score}
            onChange={setScore}
            ratingLabels={SCORE_LABELS}
            formatStarCount={(star) => `${String(star)} yıldız`}
          />
          <Field label="Not">
            {(props) => (
              <Textarea
                {...props}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            )}
          </Field>
        </div>
      </Modal>
    </section>
  );
};

export { Feedback };
