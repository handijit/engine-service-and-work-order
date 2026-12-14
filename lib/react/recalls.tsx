import { WriteButton } from "@handijitcom/app-kit/react";
import {
  Button,
  Field,
  Input,
  Modal,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import type { ServiceBridge } from "./bridge";
import { operationInvoke, valueOf } from "./bridge";
import { NoticeAlert, reporter } from "./notice";
import type { Notice } from "./notice";
import { useRowsChanged } from "./refresh";
import { ServiceRecordScreen } from "./screens";

/** The message add-ons of section 7.4 (SMS, WhatsApp, e-posta): any of them sends a campaign. */
const MESSAGE_ADDONS: readonly string[] = ["sms", "whatsapp", "email"];

/**
 * Hatırlatma (`recalls`, section 6.1): the recall list's record screen, its header carrying the
 * scan and the call list's printout (the way without the message add-on); with the add-on the
 * campaign wizard (a dialog with its fields) invites the consenting rows, a daily capacity's
 * worth a day.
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
  const [notice, setNotice] = useState<Notice | null>(null);
  const [isCampaignOpen, setCampaignOpen] = useState(false);
  const [template, setTemplate] = useState("");
  const [capacity, setCapacity] = useState("50");
  const rows = useRowsChanged();
  const tell = reporter(setNotice);
  const messaging = addons.some((addon) => MESSAGE_ADDONS.includes(addon));
  const scan = () =>
    tell(
      valueOf<{ added: number }>(invoke("recall.scan", {})).then((done) => {
        rows.changed();
        return `${String(done.added)} yeni satır listelendi.`;
      })
    );
  const printCallList = () =>
    tell(
      bridge
        .invoke("outputs:print", {
          output: "call-list",
          record: "all",
          params: {},
        })
        .then((done) => {
          const printed = done as { printed: boolean; error: string | null };
          if (!printed.printed)
            throw new Error(printed.error ?? "Arama listesi basılmadı.");
          return "Arama listesi yazıcıya gönderildi.";
        })
    );
  const startCampaign = () =>
    tell(
      valueOf<{ recipients: number; plan: unknown[] }>(
        invoke("recall.campaign.wizard", {
          filter: {},
          template,
          dailyCap: Number(capacity),
        })
      ).then((done) => {
        setCampaignOpen(false);
        rows.changed();
        return `${String(done.recipients)} kişiye davet ${String(done.plan.length)} güne bölündü.`;
      })
    );
  return (
    <section aria-label="Hatırlatma" className="hd-service-screen">
      <NoticeAlert notice={notice} testId="recalls-notice" />
      <div className="hd-service-screen__main">
        <ServiceRecordScreen
          screen="recalls"
          invoke={invoke}
          subscribe={rows.subscribe}
          actions={
            <>
              <WriteButton
                variant={UIVariant.SECONDARY}
                size={UISize.SMALL}
                onClick={scan}
              >
                Tara
              </WriteButton>
              <Button
                variant={UIVariant.SECONDARY}
                size={UISize.SMALL}
                onClick={printCallList}
              >
                Arama listesini bas
              </Button>
              {messaging ? (
                <WriteButton
                  variant={UIVariant.SECONDARY}
                  size={UISize.SMALL}
                  onClick={() => setCampaignOpen(true)}
                >
                  Davet kampanyası
                </WriteButton>
              ) : null}
            </>
          }
        />
      </div>
      {messaging ? (
        <Modal
          isOpen={isCampaignOpen}
          onClose={() => setCampaignOpen(false)}
          title="Davet kampanyası"
          description="İleti izni olan satırlar davet edilir; günlük kapasite kadarı bir güne düşer."
          closeLabel="Kapat"
          footer={
            <>
              <Button
                variant={UIVariant.SECONDARY}
                onClick={() => setCampaignOpen(false)}
              >
                Vazgeç
              </Button>
              <WriteButton variant={UIVariant.PRIMARY} onClick={startCampaign}>
                Kampanyayı başlat
              </WriteButton>
            </>
          }
        >
          <div className="hd-service-form">
            <Field label="Şablon kodu">
              {(props) => (
                <Input
                  {...props}
                  value={template}
                  onChange={(event) => setTemplate(event.target.value)}
                />
              )}
            </Field>
            <Field label="Günlük kapasite">
              {(props) => (
                <Input
                  {...props}
                  inputMode="numeric"
                  value={capacity}
                  onChange={(event) => setCapacity(event.target.value)}
                />
              )}
            </Field>
          </div>
        </Modal>
      ) : null}
    </section>
  );
};

export { Recalls };
