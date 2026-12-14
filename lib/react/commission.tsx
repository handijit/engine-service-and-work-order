import { COMMISSION_PERIOD_STATUS_OPTIONS } from "@handijitcom/engine-service-and-work-order";
import { Page } from "@handijitcom/app-kit/react";
import {
  Alert,
  Button,
  ChipGroup,
  Field,
  Input,
  Panel,
  PanelForm,
} from "@handijitcom/ui";
import type { ChipOption } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useCallback, useEffect, useState } from "react";

import type { ServiceBridge } from "./bridge";
import { operationInvoke, rowsOf, valueOf } from "./bridge";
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

/** A work order's stages and the staff on each (`commission.stageWork.get`). */
type StageWork = {
  workOrder: { id: string; code: string };
  stages: { stage: string; label: string; employees: string[] }[];
};

/**
 * Aşama çalışanları: the staff who worked each stage of a work order, what a stage share rule
 * splits the work order's labour among (`commission.stageWork.get`, `.save`).
 */
const StageWorkPanel = ({
  bridge,
}: {
  readonly bridge: ServiceBridge;
}): ReactElement => {
  const invoke = operationInvoke(bridge);
  const [reference, setReference] = useState("");
  const [work, setWork] = useState<StageWork | null>(null);
  const [staff, setStaff] = useState<ChipOption[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const tell = teller(setNotice);
  const open = (): void =>
    tell(
      Promise.all([
        valueOf<StageWork>(
          invoke("commission.stageWork.get", { workOrder: reference.trim() })
        ),
        rowsOf<{ id: string; name: string }>(
          invoke("staff.employee:list", { limit: 200 })
        ),
      ]).then(([found, people]) => {
        setWork(found);
        setStaff(
          people.map((person) => ({ value: person.id, label: person.name }))
        );
        return `${found.workOrder.code}: ${String(found.stages.length)} aşama.`;
      })
    );
  const pick = (stage: string, employees: string[]): void =>
    // Only a work order's open stages are picked from: one is on the screen.
    setWork((current) => ({
      ...(current as StageWork),
      stages: (current as StageWork).stages.map((row) =>
        row.stage === stage ? { ...row, employees } : row
      ),
    }));
  const save = (current: StageWork): void =>
    tell(
      valueOf<StageWork>(
        invoke("commission.stageWork.save", {
          workOrder: current.workOrder.id,
          stages: current.stages.map(({ stage, employees }) => ({
            stage,
            employees,
          })),
        })
      ).then((saved) => {
        setWork(saved);
        return `${saved.workOrder.code} aşama çalışanları kaydedildi.`;
      })
    );
  return (
    <div aria-label="Aşama çalışanları">
      <Field label="İş emri no">
        {(props) => (
          <Input
            {...props}
            value={reference}
            onChange={(event) => setReference(event.target.value)}
          />
        )}
      </Field>
      <Button onClick={open}>Aşamaları getir</Button>
      {work === null ? null : (
        <div>
          {work.stages.map((row) => (
            <ChipGroup
              key={row.stage}
              isMultiple
              label={row.label}
              options={staff}
              value={row.employees}
              onChange={(employees) => pick(row.stage, employees)}
            />
          ))}
          <Button onClick={() => save(work)}>Aşama çalışanlarını kaydet</Button>
        </div>
      )}
      {notice === null ? null : <Alert>{notice}</Alert>}
    </div>
  );
};

const statusOf = (status: string): string =>
  COMMISSION_PERIOD_STATUS_OPTIONS.find((option) => option.value === status)
    ?.label ?? status;

/**
 * Prim (`commission`, section 6.1): the periods with their flow (computed from the work orders,
 * approved and locked, paid), each period's statement printed, the staff of a work order's stages
 * (a stage share rule's split) and the rules' record screen.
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
    <Page title="Prim" layout="scroll" testId="commission">
      <Panel
        title="Yeni dönem"
        footer={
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
        }
      >
        <PanelForm columns={2}>
          <Field label="İlk gün">
            {(props) => (
              <Input
                {...props}
                type="date"
                value={startsOn}
                onChange={(event) => setStartsOn(event.target.value)}
              />
            )}
          </Field>
          <Field label="Son gün">
            {(props) => (
              <Input
                {...props}
                type="date"
                value={endsOn}
                onChange={(event) => setEndsOn(event.target.value)}
              />
            )}
          </Field>
          <Field label="Dönem adı">
            {(props) => (
              <Input
                {...props}
                value={label}
                onChange={(event) => setLabel(event.target.value)}
              />
            )}
          </Field>
        </PanelForm>
      </Panel>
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
      <StageWorkPanel bridge={bridge} />
      <ServiceRecordScreen screen="commission-rules" invoke={invoke} />
    </Page>
  );
};

export { Commission };
