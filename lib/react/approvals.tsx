import { Alert, Button, Input, SegmentedControl } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useCallback, useEffect, useState } from "react";

import type { ServiceBridge } from "./bridge";
import { operationInvoke, valueOf } from "./bridge";

type Queued = {
  id: string;
  workOrder: { id: string; code: string };
  customer: string;
  amount: number;
  waitingHours: number;
};
type Request = {
  id: string;
  mode: "code" | "codeless";
  subject: { id: string };
  lines: { lineId: string; position: number; label: string; amount: number }[];
};
type Outcome = "approved" | "rejected" | "deferred";

const money = (kurus: number): string =>
  new Intl.NumberFormat("tr-TR", { style: "currency", currency: "TRY" }).format(
    kurus / 100
  );

/**
 * Onay kuyruğu (`approvals`, section 6.1, F8): the requests waiting for the customer, the longest
 * first; the panel takes the answer line by line (approved, rejected or deferred with its day,
 * K-3) with the code the customer gives, or the responder's name without one, and prints the
 * list. A wrong code is told with the tries left.
 */
const Approvals = ({
  bridge,
}: {
  readonly bridge: ServiceBridge;
}): ReactElement => {
  const invoke = operationInvoke(bridge);
  const [queue, setQueue] = useState<Queued[]>([]);
  const [request, setRequest] = useState<Request | null>(null);
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({});
  const [code, setCode] = useState("");
  const [responder, setResponder] = useState("");
  const [until, setUntil] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const load = useCallback(() => {
    void valueOf<{ rows: Queued[] }>(
      operationInvoke(bridge)("approval.queue", {})
    ).then((page) => setQueue(page.rows));
  }, [bridge]);
  useEffect(load, [load]);
  const open = async (id: string): Promise<void> => {
    const detail = await valueOf<Request>(invoke("approval.get", { id }));
    setRequest(detail);
    setOutcomes(
      Object.fromEntries(detail.lines.map((line) => [line.lineId, "approved"]))
    );
  };
  const answer = async (current: Request): Promise<string> => {
    const done = await valueOf<{ status: string; message?: string }>(
      invoke("approval.answer", {
        request: current.id,
        replyChannel: current.mode === "code" ? "sms" : "phone",
        ...(current.mode === "code" ? { code } : { responder }),
        lines: current.lines.map((line) => {
          const outcome = outcomes[line.lineId] as Outcome;
          return outcome === "deferred"
            ? { line: line.lineId, outcome, urgency: "soon", until }
            : { line: line.lineId, outcome };
        }),
      })
    );
    if (done.status !== "recorded") return done.message as string;
    setRequest(null);
    load();
    return "Yanıt kaydedildi.";
  };
  const tell = (work: Promise<string>): void => {
    void work.then(setNotice, (error: Error) => setNotice(error.message));
  };
  return (
    <section aria-label="Onay kuyruğu">
      <Button
        onClick={() =>
          tell(
            valueOf<{ opened: number }>(invoke("approval.remind", {})).then(
              (done) => `${String(done.opened)} hatırlatma görevi açıldı.`
            )
          )
        }
      >
        Yanıtsızlara görev aç
      </Button>
      <ul>
        {queue.map((row) => (
          <li key={row.id}>
            <Button onClick={() => void open(row.id)}>
              {row.workOrder.code} · {row.customer} · {money(row.amount)} ·{" "}
              {row.waitingHours} saat
            </Button>
          </li>
        ))}
      </ul>
      {request === null ? null : (
        <div aria-label="Onay yanıtı">
          {request.lines.map((line) => (
            <SegmentedControl
              key={line.lineId}
              label={`${String(line.position)}. ${line.label} (${money(line.amount)})`}
              value={outcomes[line.lineId] as Outcome}
              onChange={(outcome: Outcome) =>
                setOutcomes({ ...outcomes, [line.lineId]: outcome })
              }
              options={[
                { value: "approved", label: "Onay" },
                { value: "rejected", label: "Ret" },
                { value: "deferred", label: "Ertele" },
              ]}
            />
          ))}
          {Object.values(outcomes).includes("deferred") ? (
            <Input
              aria-label="Ertelenen işlerin tarihi"
              type="date"
              value={until}
              onChange={(event) => setUntil(event.target.value)}
            />
          ) : null}
          {request.mode === "code" ? (
            <Input
              aria-label="Onay kodu"
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
          ) : (
            <Input
              aria-label="Yanıtlayan"
              value={responder}
              onChange={(event) => setResponder(event.target.value)}
            />
          )}
          <Button onClick={() => tell(answer(request))}>Yanıtı kaydet</Button>
          <Button
            onClick={() =>
              void bridge.invoke("outputs:pdf", {
                output: "approval-list",
                record: request.id,
                params: { workOrder: request.subject.id },
              })
            }
          >
            Onay listesini kaydet
          </Button>
        </div>
      )}
      {notice === null ? null : (
        <Alert data-testid="approval-notice">{notice}</Alert>
      )}
    </section>
  );
};

export { Approvals };
