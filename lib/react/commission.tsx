import { COMMISSION_PERIOD_STATUS_OPTIONS } from "@handijitcom/engine-service-and-work-order";
import { Alert, Button, Input } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useCallback, useEffect, useState } from "react";

import type { ServiceBridge } from "./bridge";
import { operationInvoke, valueOf } from "./bridge";
import { money, teller } from "./format";
import { ServiceRecordScreen } from "./screens";

type Period = {
  id: string;
  version: number;
  label: string;
  status: string;
  totalAmount: number;
};
type Computed = { period: Period; warnings: unknown[] };

const statusOf = (status: string): string =>
  COMMISSION_PERIOD_STATUS_OPTIONS.find((option) => option.value === status)
    ?.label ?? status;

/**
 * Prim (`commission`, section 6.1): the periods with their flow (computed from the work orders,
 * approved and locked, paid), each period's statement printed, and the rules' record screen.
 */
const Commission = ({
  bridge,
}: {
  readonly bridge: ServiceBridge;
}): ReactElement => {
  const invoke = operationInvoke(bridge);
  const [periods, setPeriods] = useState<Period[]>([]);
  const [startsOn, setStartsOn] = useState("");
  const [endsOn, setEndsOn] = useState("");
  const [label, setLabel] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const tell = teller(setNotice);
  const load = useCallback(() => {
    void valueOf<Period[]>(
      operationInvoke(bridge)("commission.period.list", {})
    ).then(setPeriods);
  }, [bridge]);
  useEffect(load, [load]);
  const computed = (work: Promise<Computed>): void =>
    tell(
      work.then(({ period, warnings }) => {
        load();
        return `${period.label} hesaplandı: ${money(period.totalAmount)}${
          warnings.length === 0
            ? ""
            : ` (${String(warnings.length)} satır kurala uymadı)`
        }.`;
      })
    );
  const step = (channel: string, period: Period, text: string): void =>
    tell(
      valueOf(invoke(channel, { id: period.id, version: period.version })).then(
        () => {
          load();
          return `${period.label} ${text}.`;
        }
      )
    );
  return (
    <section aria-label="Prim">
      <div aria-label="Yeni dönem">
        <Input
          aria-label="İlk gün"
          type="date"
          value={startsOn}
          onChange={(event) => setStartsOn(event.target.value)}
        />
        <Input
          aria-label="Son gün"
          type="date"
          value={endsOn}
          onChange={(event) => setEndsOn(event.target.value)}
        />
        <Input
          aria-label="Dönem adı"
          value={label}
          onChange={(event) => setLabel(event.target.value)}
        />
        <Button
          onClick={() =>
            computed(
              valueOf<Computed>(
                invoke("commission.period.compute", {
                  startsOn,
                  endsOn,
                  ...(label === "" ? {} : { label }),
                })
              )
            )
          }
        >
          Hesapla
        </Button>
      </div>
      <ul aria-label="Prim dönemleri">
        {periods.map((period) => (
          <li key={period.id}>
            {period.label} · {statusOf(period.status)} ·{" "}
            {money(period.totalAmount)}
            {period.status === "open" || period.status === "computed" ? (
              <Button
                onClick={() =>
                  computed(
                    valueOf<Computed>(
                      invoke("commission.period.compute", {
                        id: period.id,
                        version: period.version,
                      })
                    )
                  )
                }
              >
                Yeniden hesapla
              </Button>
            ) : null}
            {period.status === "computed" ? (
              <Button
                onClick={() =>
                  step("commission.period.approve", period, "onaylandı")
                }
              >
                Onayla
              </Button>
            ) : null}
            {period.status === "approved" ? (
              <Button
                onClick={() =>
                  step(
                    "commission.period.markPaid",
                    period,
                    "ödendi olarak işaretlendi"
                  )
                }
              >
                Ödendi
              </Button>
            ) : null}
            <Button
              onClick={() =>
                void bridge.invoke("outputs:print", {
                  output: "commission-statement",
                  record: period.id,
                })
              }
            >
              Dökümü bas
            </Button>
          </li>
        ))}
      </ul>
      {notice === null ? null : <Alert>{notice}</Alert>}
      <ServiceRecordScreen screen="commission-rules" invoke={invoke} />
    </section>
  );
};

export { Commission };
