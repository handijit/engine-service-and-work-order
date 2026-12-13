import { Alert, Button, Input } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import type { ServiceBridge } from "./bridge";
import { operationInvoke, valueOf } from "./bridge";
import { teller } from "./format";
import { ServiceRecordScreen } from "./screens";

/** The message add-ons of section 7.4 (SMS, WhatsApp, e-posta): any of them sends a campaign. */
const MESSAGE_ADDONS: readonly string[] = ["sms", "whatsapp", "email"];

/**
 * Hatırlatma (`recalls`, section 6.1): the recall list's record screen with the scan and the call
 * list's printout (the way without the message add-on); with the add-on the campaign wizard
 * invites the consenting rows, a daily capacity's worth a day.
 */
const Recalls = ({
  bridge,
  addons,
}: {
  readonly bridge: ServiceBridge;
  /** The licence's add-ons the program opened with (`service:layout`). */
  readonly addons: readonly string[];
}): ReactElement => {
  const invoke = operationInvoke(bridge);
  const [notice, setNotice] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [template, setTemplate] = useState("");
  const [capacity, setCapacity] = useState("50");
  const tell = teller(setNotice);
  const messaging = addons.some((addon) => MESSAGE_ADDONS.includes(addon));
  return (
    <section aria-label="Hatırlatma">
      <Button
        onClick={() =>
          tell(
            valueOf<{ added: number }>(invoke("recall.scan", {})).then(
              (done) => {
                setRound((value) => value + 1);
                return `${String(done.added)} yeni satır listelendi.`;
              }
            )
          )
        }
      >
        Tara
      </Button>
      <Button
        onClick={() =>
          tell(
            bridge
              .invoke("outputs:print", {
                output: "call-list",
                record: "all",
                params: {},
              })
              .then((done) => {
                const printed = done as {
                  printed: boolean;
                  error: string | null;
                };
                return printed.printed
                  ? "Arama listesi yazıcıya gönderildi."
                  : (printed.error ?? "Arama listesi basılmadı.");
              })
          )
        }
      >
        Arama listesini bas
      </Button>
      {messaging ? (
        <div aria-label="Davet kampanyası">
          <Input
            aria-label="Şablon kodu"
            value={template}
            onChange={(event) => setTemplate(event.target.value)}
          />
          <Input
            aria-label="Günlük kapasite"
            type="number"
            value={capacity}
            onChange={(event) => setCapacity(event.target.value)}
          />
          <Button
            onClick={() =>
              tell(
                valueOf<{ recipients: number; plan: unknown[] }>(
                  invoke("recall.campaign.wizard", {
                    filter: {},
                    template,
                    dailyCap: Number(capacity),
                  })
                ).then((done) => {
                  setRound((value) => value + 1);
                  return `${String(done.recipients)} kişiye davet ${String(done.plan.length)} güne bölündü.`;
                })
              )
            }
          >
            Kampanyayı başlat
          </Button>
        </div>
      ) : null}
      {notice === null ? null : <Alert>{notice}</Alert>}
      <ServiceRecordScreen key={round} screen="recalls" invoke={invoke} />
    </section>
  );
};

export { Recalls };
