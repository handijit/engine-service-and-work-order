import { Alert, Button, Input, MoneyInput } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useEffect, useState } from "react";

import type { ServiceBridge } from "./bridge";
import { operationInvoke, valueOf } from "./bridge";

/** A till's open session as `billing.cashSession.current` answers it (domain-treasury). */
type Summary = {
  session: { id: string; openedAt: string; openingCount: number };
  account: { name: string };
  expected: number;
  totalIn: number;
  totalOut: number;
};

/** The default till's open session, or null. */
const currentOf = (bridge: ServiceBridge): Promise<Summary | null> =>
  valueOf<Summary | null>(
    operationInvoke(bridge)("billing.cashSession.current", {})
  );

const money = (kurus: number): string =>
  new Intl.NumberFormat("tr-TR", {
    style: "currency",
    currency: "TRY",
  }).format(kurus / 100);

/**
 * Kasa kapanışı (`cash-close`, section 6.1, a wizard by hand): the default till's session is
 * opened with its count, its expected cash read, the counted cash entered and the session closed
 * (a difference needs its note), and the closing report saved as a PDF (`cash-close` output).
 */
const CashClose = ({ bridge }: { bridge: ServiceBridge }): ReactElement => {
  const invoke = operationInvoke(bridge);
  const [summary, setSummary] = useState<Summary | null | undefined>(undefined);
  const [amount, setAmount] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    void currentOf(bridge).then(setSummary);
  }, [bridge]);
  const act = async (work: () => Promise<string>): Promise<void> => {
    try {
      setNotice(await work());
      setAmount(null);
      setNote("");
      setSummary(await currentOf(bridge));
    } catch (error) {
      setNotice((error as Error).message);
    }
  };
  if (summary === undefined) return <p>Kasa okunuyor…</p>;
  const notes =
    notice === null ? null : <Alert data-testid="cash-notice">{notice}</Alert>;
  if (summary === null)
    return (
      <section aria-label="Kasa kapanışı">
        <h2>Kasa kapanışı</h2>
        <p>Kasa açık değil. Açılış sayımını yazıp kasayı açın.</p>
        <MoneyInput
          aria-label="Açılış sayımı"
          minorDigits={2}
          currency="TL"
          value={amount}
          onChange={setAmount}
        />
        <Button
          onClick={() =>
            void act(async () => {
              await valueOf(
                invoke("billing.cashSession.open", {
                  ...(amount === null ? {} : { openingCount: amount }),
                })
              );
              return "Kasa açıldı.";
            })
          }
        >
          Kasayı aç
        </Button>
        {notes}
      </section>
    );
  const session = summary.session.id;
  return (
    <section aria-label="Kasa kapanışı">
      <h2>Kasa kapanışı: {summary.account.name}</h2>
      <dl>
        <dt>Açılış</dt>
        <dd>{money(summary.session.openingCount)}</dd>
        <dt>Giren</dt>
        <dd>{money(summary.totalIn)}</dd>
        <dt>Çıkan</dt>
        <dd>{money(summary.totalOut)}</dd>
        <dt>Beklenen</dt>
        <dd data-testid="cash-expected">{money(summary.expected)}</dd>
      </dl>
      <MoneyInput
        aria-label="Sayılan"
        minorDigits={2}
        currency="TL"
        value={amount}
        onChange={setAmount}
      />
      <Input
        aria-label="Fark notu"
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />
      <Button
        disabled={amount === null}
        onClick={() =>
          void act(async () => {
            await valueOf(
              invoke("billing.cashSession.close", {
                session,
                counted: amount,
                ...(note === "" ? {} : { note }),
              })
            );
            const saved = (await bridge.invoke("outputs:pdf", {
              output: "cash-close",
              record: session,
            })) as { fileName: string | null };
            return saved.fileName === null
              ? "Kasa kapandı."
              : `Kasa kapandı; tutanak ${saved.fileName} olarak kaydedildi.`;
          })
        }
      >
        Kasayı kapat
      </Button>
      {notes}
    </section>
  );
};

export { CashClose };
