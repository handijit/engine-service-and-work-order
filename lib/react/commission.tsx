import { COMMISSION_PERIOD_STATUS_OPTIONS } from "@handijitcom/engine-service-and-work-order";
import { Page } from "@handijitcom/app-kit/react";
import {
  Alert,
  Button,
  ChipGroup,
  DataTable,
  Field,
  Input,
  Panel,
  PanelForm,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { ChipOption } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useCallback, useEffect, useState } from "react";

import type { ServiceBridge } from "./bridge";
import { operationInvoke, rowsOf, valueOf } from "./bridge";
import { money, teller } from "./format";
import { runOutput } from "./output-actions";
import type { OutputNotice } from "./output-actions";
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
  // A panel of its own with its title, the field labelled and the buttons in its foot (E28).
  return (
    <Panel
      title="Aşama çalışanları"
      testId="stage-work"
      footer={
        <>
          <Button
            variant={UIVariant.SECONDARY}
            type="submit"
            form="stage-work-order"
          >
            Aşamaları getir
          </Button>
          {work === null ? null : (
            <Button onClick={() => save(work)}>
              Aşama çalışanlarını kaydet
            </Button>
          )}
        </>
      }
    >
      <form
        id="stage-work-order"
        aria-label="Aşama çalışanları"
        onSubmit={(event) => {
          event.preventDefault();
          open();
        }}
      >
        <PanelForm columns={2}>
          <Field
            label="İş emri no"
            hint="Aşama payı kuralı işçiliği aşamada çalışanlara böler."
          >
            {(props) => (
              <Input
                {...props}
                value={reference}
                onChange={(event) => setReference(event.target.value)}
              />
            )}
          </Field>
        </PanelForm>
      </form>
      {work === null ? null : (
        <PanelForm>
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
        </PanelForm>
      )}
      {notice === null ? null : (
        <Alert variant="inline" testId="stage-work-notice">
          {notice}
        </Alert>
      )}
    </Panel>
  );
};

/** A period's steps in its state, small buttons in its row: the next step first. */
const PeriodActions = ({
  period,
  onCompute,
  onStep,
  onPrint,
}: {
  readonly period: Period;
  readonly onCompute: () => void;
  readonly onStep: (channel: string, text: string) => void;
  readonly onPrint: () => void;
}): ReactElement => (
  <div className="hd-service-actions">
    {period.status === "open" || period.status === "computed" ? (
      <Button
        size={UISize.SMALL}
        variant={UIVariant.SECONDARY}
        onClick={onCompute}
      >
        Yeniden hesapla
      </Button>
    ) : null}
    {period.status === "computed" ? (
      <Button
        size={UISize.SMALL}
        onClick={() => onStep("commission.period.approve", "onaylandı")}
      >
        Onayla
      </Button>
    ) : null}
    {period.status === "approved" ? (
      <Button
        size={UISize.SMALL}
        onClick={() =>
          onStep("commission.period.markPaid", "ödendi olarak işaretlendi")
        }
      >
        Ödendi
      </Button>
    ) : null}
    <Button size={UISize.SMALL} variant={UIVariant.SECONDARY} onClick={onPrint}>
      Dökümü yazdır
    </Button>
  </div>
);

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
      <Panel title="Prim dönemleri" testId="commission-periods">
        <DataTable<Period>
          label="Prim dönemleri"
          rows={periods}
          getRowKey={(period) => period.id}
          emptyMessage="Henüz hesaplanmış dönem yok. Yukarıda günleri seçip hesaplayın."
          columns={[
            {
              key: "label",
              label: "Dönem",
              render: (period) => period.label,
            },
            {
              key: "status",
              label: "Durum",
              render: (period) => statusOf(period.status),
            },
            {
              key: "total",
              label: "Toplam prim",
              align: "end",
              isNumeric: true,
              render: (period) => money(period.totalAmount),
            },
            {
              key: "actions",
              srLabel: "İşlemler",
              render: (period) => (
                <PeriodActions
                  period={period}
                  onCompute={() =>
                    computed(
                      valueOf<Computed>(
                        invoke("commission.period.compute", {
                          id: period.id,
                          version: period.version,
                        })
                      )
                    )
                  }
                  onStep={(channel, text) => step(channel, period, text)}
                  onPrint={() =>
                    void runOutput(bridge, "outputs:print", {
                      output: "commission-statement",
                      record: period.id,
                    }).then((said) =>
                      // A printout always answers (only a save dialog may be closed).
                      setNotice((said as OutputNotice).text)
                    )
                  }
                />
              ),
            },
          ]}
        />
      </Panel>
      {notice === null ? null : <Alert>{notice}</Alert>}
      <StageWorkPanel bridge={bridge} />
      <ServiceRecordScreen screen="commission-rules" invoke={invoke} />
    </Page>
  );
};

export { Commission };
