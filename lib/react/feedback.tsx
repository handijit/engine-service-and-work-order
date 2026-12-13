import {
  Alert,
  Button,
  Input,
  SegmentedControl,
  Select,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useCallback, useEffect, useState } from "react";

import type { ServiceBridge } from "./bridge";
import { operationInvoke, rowsOf, valueOf } from "./bridge";
import { teller } from "./format";
import { ServiceRecordScreen } from "./screens";

type Complaint = { id: string; version: number; description: string };

const SCORES = ["1", "2", "3", "4", "5"].map((value) => ({
  value,
  label: value,
}));

/**
 * Memnuniyet ve şikâyet (`feedback`, section 6.1): the satisfaction call's score for a delivered
 * work order (a low one opens a complaint), the open complaints closed with their resolution, and
 * the complaints' record screen.
 */
const Feedback = ({
  bridge,
}: {
  readonly bridge: ServiceBridge;
}): ReactElement => {
  const invoke = operationInvoke(bridge);
  const [orders, setOrders] = useState<{ value: string; label: string }[]>([]);
  const [order, setOrder] = useState<string | null>(null);
  const [score, setScore] = useState("5");
  const [note, setNote] = useState("");
  const [open, setOpen] = useState<Complaint[]>([]);
  const [closing, setClosing] = useState<Complaint | null>(null);
  const [resolution, setResolution] = useState("");
  const [round, setRound] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const tell = teller(setNotice);
  const load = useCallback(() => {
    const read = operationInvoke(bridge);
    void rowsOf<{ id: string; code: string }>(
      read("workorder.work-order:list", {
        filters: { status: ["delivered", "closed"] },
        limit: 200,
      })
    ).then((rows) =>
      setOrders(rows.map((row) => ({ value: row.id, label: row.code })))
    );
    void rowsOf<Complaint>(
      read("feedback.complaint:list", { filters: { open: true }, limit: 200 })
    ).then(setOpen);
  }, [bridge]);
  useEffect(load, [load]);
  const after = (text: string): string => {
    setRound((value) => value + 1);
    load();
    return text;
  };
  return (
    <section aria-label="Memnuniyet ve şikâyet">
      <div aria-label="Memnuniyet puanı">
        <Select
          label="İş emri"
          options={orders}
          value={order}
          onChange={setOrder}
        />
        <SegmentedControl
          label="Puan"
          value={score}
          onChange={setScore}
          options={SCORES}
        />
        <Input
          aria-label="Not"
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
        <Button
          onClick={() =>
            tell(
              valueOf<{ task: string | null }>(
                invoke("feedback.score.record", {
                  workOrder: order,
                  score: Number(score),
                  note,
                  channel: "phone",
                })
              ).then((done) =>
                after(
                  done.task === null
                    ? "Puan kaydedildi."
                    : "Puan kaydedildi; düşük puan için şikâyet açıldı."
                )
              )
            )
          }
        >
          Puanı kaydet
        </Button>
      </div>
      <ul aria-label="Açık şikâyetler">
        {open.map((complaint) => (
          <li key={complaint.id}>
            <Button onClick={() => setClosing(complaint)}>
              {complaint.description}
            </Button>
          </li>
        ))}
      </ul>
      {closing === null ? null : (
        <div aria-label="Şikâyeti kapat">
          <Input
            aria-label="Şikâyetin çözümü"
            value={resolution}
            onChange={(event) => setResolution(event.target.value)}
          />
          <Button
            onClick={() =>
              tell(
                valueOf(
                  invoke("feedback.complaint.close", {
                    id: closing.id,
                    version: closing.version,
                    resolution,
                  })
                ).then(() => {
                  setClosing(null);
                  setResolution("");
                  return after("Şikâyet kapandı.");
                })
              )
            }
          >
            Şikâyeti kapat
          </Button>
        </div>
      )}
      {notice === null ? null : <Alert>{notice}</Alert>}
      <ServiceRecordScreen key={round} screen="feedback" invoke={invoke} />
    </section>
  );
};

export { Feedback };
