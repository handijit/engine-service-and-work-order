import { messageOf } from "@handijitcom/app-kit";
import { Page, WriteButton } from "@handijitcom/app-kit/react";
import {
  EmptyState,
  SegmentedControl,
  Table,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";

import type { ServiceBridge } from "./bridge";
import { operationInvoke, valueOf } from "./bridge";
import { money } from "./format";
import { NoticeAlert, reporter } from "./notice";
import type { Notice } from "./notice";
import { createRefLookups } from "./record-client";
import { lower, useTerm } from "./terms";

/** A deferred line as `workorder.deferred.list` answers it (the fields the screen reads). */
type DeferredLine = {
  readonly id: string;
  readonly version: number;
  readonly description: string;
  readonly net: number;
  readonly deferUrgency: string | null;
  readonly deferUntil: string | null;
  readonly deferredOutcome?: string | null;
  readonly workOrderCode: string;
  readonly customerAccountId: string | null;
  readonly objectId: string | null;
};

type Outcome = "open" | "abandoned" | "all";

/** How soon a deferred line should be done (domain-work-order's `DEFER_URGENCIES`). */
const URGENCIES: Readonly<Record<string, string>> = {
  urgent: "Acil",
  soon: "Yakında",
  watch: "İzlenecek",
};

/** A day as people read it (`14.12.2026`). */
const dayOf = (day: string | null): string =>
  day === null ? "–" : day.split("-").reverse().join(".");

/**
 * Ertelenen işler (`deferred`, section 6.1, audit E32): the work customers put off, the most
 * urgent first, with the work order it came from, its customer and object in the sector's words;
 * a line given up on is marked abandoned (and back). It moves into a new work order at the
 * object's next intake.
 */
const Deferred = ({
  bridge,
}: {
  readonly bridge: ServiceBridge;
}): ReactElement => {
  const term = useTerm();
  const invoke = useMemo(() => operationInvoke(bridge), [bridge]);
  const lookups = useMemo(() => createRefLookups(invoke), [invoke]);
  const [outcome, setOutcome] = useState<Outcome>("open");
  const [rows, setRows] = useState<readonly DeferredLine[] | null>(null);
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  const [notice, setNotice] = useState<Notice | null>(null);
  const [round, setRound] = useState(0);
  /** The lines of the chosen outcome with the names of their customers and objects. */
  const read = useCallback(async () => {
    const page = await valueOf<{ rows: DeferredLine[] }>(
      invoke("workorder.deferred.list", { outcome, limit: 500 })
    );
    const ids = (pick: (row: DeferredLine) => string | null) => [
      ...new Set(page.rows.map(pick).filter((id): id is string => id !== null)),
    ];
    const [accounts, objects] = await Promise.all([
      lookups.refLabels(
        "account",
        ids((row) => row.customerAccountId)
      ),
      lookups.refLabels(
        "asset_object",
        ids((row) => row.objectId)
      ),
    ]);
    return { rows: page.rows, names: new Map([...accounts, ...objects]) };
  }, [invoke, lookups, outcome]);
  useEffect(() => {
    void read().then(
      (answer) => {
        setNames(answer.names);
        setRows(answer.rows);
      },
      (error: unknown) => setNotice({ text: messageOf(error), tone: "danger" })
    );
  }, [read, round]);
  const nameOf = (id: string | null): string =>
    id === null ? "–" : (names.get(id) ?? "–");
  return (
    <Page
      title="Ertelenen işler"
      testId="deferred"
      toolbar={
        <SegmentedControl
          label="Durum"
          value={outcome}
          onChange={setOutcome}
          options={[
            { value: "open", label: "Bekleyen" },
            { value: "abandoned", label: "Vazgeçilen" },
            { value: "all", label: "Tümü" },
          ]}
        />
      }
    >
      <NoticeAlert notice={notice} testId="deferred-notice" />
      {rows === null ? null : rows.length === 0 ? (
        <EmptyState
          title="Ertelenen iş yok."
          description={`Müşterinin ertelediği kalemler, ${lower(term("workOrder"))} ekranında "Ertele" ile buraya gelir.`}
        />
      ) : (
        <Table density="compact" aria-label="Ertelenen işler">
          <thead>
            <tr>
              <th scope="col">İş</th>
              <th scope="col">Aciliyet</th>
              <th scope="col">Hedef gün</th>
              <th scope="col">{term("object")}</th>
              <th scope="col">{term("account")}</th>
              <th scope="col">{term("workOrder")}</th>
              <th scope="col" className="num">
                Tutar (KDV hariç)
              </th>
              <th scope="col">
                <span className="ui-visually-hidden">Eylem</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const abandoned = row.deferredOutcome === "abandoned";
              return (
                <tr key={row.id}>
                  <td>{row.description}</td>
                  <td>
                    {row.deferUrgency === null
                      ? "–"
                      : (URGENCIES[row.deferUrgency] ?? row.deferUrgency)}
                  </td>
                  <td>{dayOf(row.deferUntil)}</td>
                  <td>{nameOf(row.objectId)}</td>
                  <td>{nameOf(row.customerAccountId)}</td>
                  <td>{row.workOrderCode}</td>
                  <td className="num">{money(row.net)}</td>
                  <td>
                    <WriteButton
                      size={UISize.SMALL}
                      variant={UIVariant.SECONDARY}
                      onClick={() =>
                        reporter(setNotice)(
                          valueOf(
                            invoke("workorder.deferred.abandon", {
                              id: row.id,
                              version: row.version,
                              abandon: !abandoned,
                            })
                          ).then(() => {
                            setRound((count) => count + 1);
                            return abandoned
                              ? `${row.description} yeniden bekleyenlerde.`
                              : `${row.description}: vazgeçildi.`;
                          })
                        )
                      }
                    >
                      {abandoned ? "Geri al" : "Vazgeçildi"}
                    </WriteButton>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      )}
    </Page>
  );
};

export { Deferred };
