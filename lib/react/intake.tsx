import { Wizard } from "@handijitcom/app-kit/react";
import { SERVICE_TEXTS } from "@handijitcom/engine-service-and-work-order";
import {
  Alert,
  Button,
  Input,
  MoneyInput,
  SegmentedControl,
  Select,
  SignaturePad,
} from "@handijitcom/ui";
import type { SignaturePadHandle } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useEffect, useRef, useState } from "react";

import type { ServiceBridge } from "./bridge";
import { operationInvoke, rowsOf, valueOf } from "./bridge";
import { lower, useTerm } from "./terms";

/** The signature pad's texts (ui's `SignaturePad`), the engine's sentences. */
const SIGNATURE_LABELS = {
  label: SERVICE_TEXTS.signatureLabel,
  hint: SERVICE_TEXTS.signatureHint,
  clear: SERVICE_TEXTS.signatureClear,
  undo: SERVICE_TEXTS.signatureUndo,
};

type Print = {
  output: string;
  record: string;
  params?: Record<string, unknown>;
};
type Found = {
  objects: {
    object: { id: string; code: string; name: string | null };
    deferred: unknown[];
    openWorkOrders: unknown[];
  }[];
};
type Finished = { workOrder: { id: string; code: string }; prints: Print[] };
type Angle = { code: string; label: string };

/** A printout's button, in the sector's words. */
const printLabels = (
  term: (key: string) => string
): Readonly<Record<string, string>> => ({
  "intake-receipt": "Kabul fişini yazdır",
  label: "Etiketi yazdır",
  "safekeeping-receipt": `${term("custody")} fişini yazdır`,
  "delivery-receipt": "Teslim fişini yazdır",
  receipt: "Makbuzu yazdır",
});

/** Prints a printout on the default printer; its refusal's sentence, else null. */
const printOf = async (
  bridge: ServiceBridge,
  print: Print
): Promise<string> => {
  const done = (await bridge.invoke("outputs:print", print)) as {
    printed: boolean;
    error: string | null;
  };
  return done.printed ? "Yazıcıya gönderildi." : (done.error ?? "");
};

/** The intake wizard (section 6.1 `intake`, F2): identity, intake, photos, signature, slips. */
const IntakeWizard = ({
  bridge,
  onOpenWorkOrder,
}: {
  readonly bridge: ServiceBridge;
  readonly onOpenWorkOrder?: (id: string) => void;
}): ReactElement => {
  const term = useTerm();
  const invoke = operationInvoke(bridge);
  const [step, setStep] = useState(0);
  const [code, setCode] = useState("");
  const [found, setFound] = useState<Found["objects"][number] | null>(null);
  const [types, setTypes] = useState<{ value: string; label: string }[]>([]);
  const [type, setType] = useState<string | null>(null);
  const [complaint, setComplaint] = useState("");
  const [meter, setMeter] = useState("");
  const [angles, setAngles] = useState<Angle[]>([]);
  const [finished, setFinished] = useState<Finished | null>(null);
  const pad = useRef<SignaturePadHandle>(null);
  const [signer, setSigner] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    const read = operationInvoke(bridge);
    void rowsOf<{ id: string; name: string }>(
      read("workorder.type:list", { limit: 100 })
    ).then((rows) =>
      setTypes(rows.map((row) => ({ value: row.id, label: row.name })))
    );
    void valueOf<Record<string, { value: Angle[] }>>(
      read("core.settings.get", { keys: ["intake.angles"] })
    ).then((settings) =>
      setAngles((settings["intake.angles"] as { value: Angle[] }).value)
    );
  }, [bridge]);
  const attempt = async (work: () => Promise<void>): Promise<string | null> => {
    try {
      await work();
      return null;
    } catch (error) {
      return (error as Error).message;
    }
  };
  const order = finished?.workOrder;
  return (
    <>
      <Wizard
        title={`${term("object")} kabulü`}
        stepIndex={step}
        onStepChange={setStep}
        testId="intake-wizard"
        onFinish={() => {
          setStep(0);
          setFound(null);
          setFinished(null);
          setCode("");
          setNotice("Kabul tamamlandı.");
        }}
        steps={[
          {
            id: "identity",
            label: "Kimlik",
            render: () => (
              <>
                <Input
                  aria-label="Plaka, seri ya da IMEI"
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                />
                {found === null ? null : (
                  <p data-testid="intake-found">
                    {found.object.code} · {found.deferred.length} ertelenen iş ·{" "}
                    {found.openWorkOrders.length} açık{" "}
                    {lower(term("workOrder"))}
                  </p>
                )}
              </>
            ),
            validate: () =>
              attempt(async () => {
                const answer = await valueOf<Found>(
                  invoke("intake.start", { code })
                );
                const first = answer.objects[0];
                if (first === undefined)
                  throw new Error(
                    `Bu kimlikte kayıt yok; önce ${term("object.plural")} ekranından ekleyin.`
                  );
                setFound(first);
              }),
          },
          {
            id: "intake",
            label: "Kabul",
            render: () => (
              <>
                <Select
                  label={term("workOrderType")}
                  options={types}
                  value={type}
                  onChange={setType}
                />
                <Input
                  aria-label="Şikâyet"
                  value={complaint}
                  onChange={(event) => setComplaint(event.target.value)}
                />
                <Input
                  aria-label="Kilometre"
                  inputMode="numeric"
                  value={meter}
                  onChange={(event) => setMeter(event.target.value)}
                />
              </>
            ),
            validate: () =>
              finished !== null
                ? null
                : attempt(async () => {
                    setFinished(
                      await valueOf<Finished>(
                        invoke("intake.finish", {
                          object: (found as Found["objects"][number]).object.id,
                          type,
                          complaint,
                          ...(meter === "" ? {} : { meter: Number(meter) }),
                        })
                      )
                    );
                  }),
          },
          {
            id: "photos",
            label: "Fotoğraflar",
            isOptional: true,
            render: () => (
              <ul>
                {angles.map((angle) => (
                  <li key={angle.code}>
                    <Button
                      onClick={() =>
                        void bridge.invoke("attachments:add", {
                          entity: {
                            type: "workorder.work_order",
                            id: (order as { id: string }).id,
                          },
                          tag: "intake",
                          angle: angle.code,
                        })
                      }
                    >
                      {angle.label} fotoğrafı ekle
                    </Button>
                  </li>
                ))}
              </ul>
            ),
          },
          {
            id: "signature",
            label: "İmza",
            isOptional: true,
            // Section 7.5: signed with the mouse or a pen tablet; the PNG becomes the order's
            // attachment and the intake form's signature (main's `intake:signature`).
            render: () => (
              <>
                <SignaturePad ref={pad} labels={SIGNATURE_LABELS} />
                <Input
                  aria-label="İmzalayan"
                  value={signer}
                  onChange={(event) => setSigner(event.target.value)}
                />
              </>
            ),
            validate: () =>
              attempt(async () => {
                const blob = await (pad.current as SignaturePadHandle).toBlob({
                  background: "#ffffff",
                });
                if (blob === null) return;
                const saved = (await bridge.invoke("intake:signature", {
                  workOrder: (order as { id: string }).id,
                  png: new Uint8Array(await blob.arrayBuffer()),
                  signer,
                  stage: "intake",
                })) as { error: string | null };
                if (saved.error !== null) throw new Error(saved.error);
              }),
          },
          {
            id: "prints",
            label: "Fiş ve etiket",
            render: () => (
              <ul>
                {onOpenWorkOrder === undefined ? null : (
                  <li>
                    <Button
                      onClick={() =>
                        onOpenWorkOrder((finished as Finished).workOrder.id)
                      }
                    >
                      {term("workOrder")}{" "}
                      {(finished as Finished).workOrder.code} aç
                    </Button>
                  </li>
                )}
                {(finished as Finished).prints.map((print) => (
                  <li key={`${print.output}:${print.record}`}>
                    <Button
                      onClick={() =>
                        void printOf(bridge, print).then(setNotice)
                      }
                    >
                      {printLabels(term)[print.output] ?? print.output}
                    </Button>
                  </li>
                ))}
              </ul>
            ),
          },
        ]}
      />
      {notice === null ? null : (
        <Alert data-testid="intake-notice">{notice}</Alert>
      )}
    </>
  );
};

/**
 * The delivery (section 5.2 `intake.delivery.complete`): the work order by its number, the label
 * scanned (a wrong one is refused and nothing is written), the payment, who takes it, and the
 * delivery slip printed.
 */
const Delivery = ({
  bridge,
}: {
  readonly bridge: ServiceBridge;
}): ReactElement => {
  const term = useTerm();
  const invoke = operationInvoke(bridge);
  const [number, setNumber] = useState("");
  const [scan, setScan] = useState("");
  const [amount, setAmount] = useState<number | null>(null);
  const [handedTo, setHandedTo] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const deliver = async (): Promise<string> => {
    const [order] = await rowsOf<{ id: string; version: number }>(
      invoke("workorder.work-order:list", { search: number, limit: 1 })
    );
    if (order === undefined)
      return `Bu numarada ${lower(term("workOrder"))} yok.`;
    const done = await valueOf<{ status: string; prints: Print[] }>(
      invoke("intake.delivery.complete", {
        workOrder: order.id,
        version: order.version,
        scan,
        ...(amount === null ? {} : { payment: { amount, method: "cash" } }),
        ...(handedTo === "" ? {} : { handedTo }),
      })
    );
    for (const print of done.prints) await printOf(bridge, print);
    return done.status === "closed"
      ? `Teslim edildi, ${lower(term("workOrder"))} kapandı.`
      : `Teslim edildi; teslim edilmeyen ${lower(term("custody"))} var, ${lower(term("workOrder"))} açık.`;
  };
  return (
    <section aria-label="Teslim">
      <Input
        aria-label={`${term("workOrder")} no`}
        value={number}
        onChange={(event) => setNumber(event.target.value)}
      />
      <Input
        aria-label="Okutulan etiket"
        value={scan}
        onChange={(event) => setScan(event.target.value)}
      />
      <MoneyInput
        aria-label="Tahsilat"
        minorDigits={2}
        currency="TL"
        value={amount}
        onChange={setAmount}
      />
      <Input
        aria-label="Teslim alan"
        value={handedTo}
        onChange={(event) => setHandedTo(event.target.value)}
      />
      <Button
        onClick={() =>
          void deliver().then(setNotice, (error: Error) =>
            setNotice(error.message)
          )
        }
      >
        Teslim et
      </Button>
      {notice === null ? null : (
        <Alert data-testid="delivery-notice">{notice}</Alert>
      )}
    </section>
  );
};

/**
 * Kabul (`intake`, section 6.1): the intake wizard and the delivery, one screen; the work order
 * the intake opened is opened from its last step (`onOpenWorkOrder`).
 */
const Intake = ({
  bridge,
  onOpenWorkOrder,
}: {
  readonly bridge: ServiceBridge;
  readonly onOpenWorkOrder?: (id: string) => void;
}): ReactElement => {
  const [mode, setMode] = useState<"intake" | "delivery">("intake");
  return (
    <section aria-label="Kabul ve teslim">
      <SegmentedControl
        label="Kabul ya da teslim"
        value={mode}
        onChange={setMode}
        options={[
          { value: "intake", label: "Kabul" },
          { value: "delivery", label: "Teslim" },
        ]}
      />
      {mode === "intake" ? (
        <IntakeWizard
          bridge={bridge}
          {...(onOpenWorkOrder === undefined ? {} : { onOpenWorkOrder })}
        />
      ) : (
        <Delivery bridge={bridge} />
      )}
    </section>
  );
};

export { Intake };
