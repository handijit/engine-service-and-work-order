import { messageOf } from "@handijitcom/app-kit";
import { Page, PatternState } from "@handijitcom/app-kit/react";
import {
  Alert,
  Button,
  Field,
  Input,
  MoneyInput,
  Panel,
  PanelForm,
  TotalsList,
} from "@handijitcom/ui";
import type { FormEvent, ReactElement } from "react";
import { useCallback, useEffect, useState } from "react";

import type { ServiceBridge } from "./bridge";
import { money } from "./format";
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

/**
 * Kasa kapanışı (`cash-close`, section 6.1, a wizard by hand): the default till's session is
 * opened with its count (a count other than what the till holds needs its reason), its expected
 * cash read, the counted cash entered and the session closed (a difference needs its note), and
 * the closing report saved as a PDF (`cash-close` output). Cash taken while the till is closed
 * opens its session at what it holds (`billing.payment.collect`), so it is counted once.
 */
const CashClose = ({ bridge }: { bridge: ServiceBridge }): ReactElement => {
  const invoke = operationInvoke(bridge);
  const [summary, setSummary] = useState<Summary | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [amount, setAmount] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [notice, setNotice] = useState<{
    tone: "success" | "danger";
    text: string;
  } | null>(null);
  const load = useCallback(() => {
    void currentOf(bridge).then(
      (value) => {
        setSummary(value);
        setError(null);
      },
      (cause: unknown) => setError(messageOf(cause))
    );
  }, [bridge]);
  useEffect(load, [load]);
  const act = async (work: () => Promise<string>): Promise<void> => {
    try {
      setNotice({ tone: "success", text: await work() });
      setAmount(null);
      setNote("");
      setSummary(await currentOf(bridge));
    } catch (cause) {
      setNotice({ tone: "danger", text: messageOf(cause) });
    }
  };
  const notes =
    notice === null ? null : (
      <Alert tone={notice.tone} testId="cash-notice">
        {notice.text}
      </Alert>
    );
  if (summary === undefined)
    return (
      <PatternState isLoading={error === null} error={error} onRetry={load}>
        {null}
      </PatternState>
    );
  const noteField = (label: string, hint: string): ReactElement => (
    <Field label={label} hint={hint}>
      {(props) => (
        <Input
          {...props}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      )}
    </Field>
  );
  if (summary === null) {
    const open = (event: FormEvent): void => {
      event.preventDefault();
      void act(async () => {
        await valueOf(
          invoke("billing.cashSession.open", {
            ...(amount === null ? {} : { openingCount: amount }),
            ...(note.trim() === "" ? {} : { note: note.trim() }),
          })
        );
        return "Kasa açıldı.";
      });
    };
    return (
      <Page title="Kasa kapanışı" layout="scroll" testId="cash-close">
        <Panel
          title="Kasayı aç"
          description="Kasa açık değil. Kasadaki parayı sayıp açılış sayımını yazın; boş bırakırsanız kasa kayıttaki tutarla açılır."
          footer={
            <Button type="submit" form="cash-open">
              Kasayı aç
            </Button>
          }
        >
          <form id="cash-open" aria-label="Kasayı aç" onSubmit={open}>
            <PanelForm>
              <Field label="Açılış sayımı">
                {(props) => (
                  <MoneyInput
                    {...props}
                    minorDigits={2}
                    currency="TL"
                    value={amount}
                    onChange={setAmount}
                  />
                )}
              </Field>
              {noteField(
                "Fark nedeni",
                "Sayım kasadaki tutardan farklıysa nedenini yazın."
              )}
            </PanelForm>
          </form>
        </Panel>
        {notes}
      </Page>
    );
  }
  const session = summary.session.id;
  const close = (event: FormEvent): void => {
    event.preventDefault();
    void act(async () => {
      await valueOf(
        invoke("billing.cashSession.close", {
          session,
          counted: amount,
          ...(note.trim() === "" ? {} : { note: note.trim() }),
        })
      );
      const saved = (await bridge.invoke("outputs:pdf", {
        output: "cash-close",
        record: session,
      })) as { fileName: string | null };
      return saved.fileName === null
        ? "Kasa kapandı."
        : `Kasa kapandı; tutanak ${saved.fileName} olarak kaydedildi.`;
    });
  };
  return (
    <Page
      title={`Kasa kapanışı: ${summary.account.name}`}
      layout="scroll"
      testId="cash-close"
    >
      <Panel title="Vardiya">
        <TotalsList
          testId="cash-summary"
          items={[
            {
              term: "Açılış",
              description: money(summary.session.openingCount),
            },
            { term: "Giren nakit", description: money(summary.totalIn) },
            { term: "Çıkan nakit", description: money(summary.totalOut) },
            {
              term: "Beklenen",
              description: (
                <span data-testid="cash-expected">
                  {money(summary.expected)}
                </span>
              ),
              isTotal: true,
            },
          ]}
        />
      </Panel>
      <Panel
        title="Kasayı kapat"
        footer={
          <Button type="submit" form="cash-close" disabled={amount === null}>
            Kasayı kapat
          </Button>
        }
      >
        <form id="cash-close" aria-label="Kasayı kapat" onSubmit={close}>
          <PanelForm>
            <Field label="Sayılan">
              {(props) => (
                <MoneyInput
                  {...props}
                  minorDigits={2}
                  currency="TL"
                  value={amount}
                  onChange={setAmount}
                />
              )}
            </Field>
            {noteField(
              "Fark notu",
              "Sayılan beklenenden farklıysa nedenini yazın."
            )}
          </PanelForm>
        </form>
      </Panel>
      {notes}
    </Page>
  );
};

export { CashClose };
