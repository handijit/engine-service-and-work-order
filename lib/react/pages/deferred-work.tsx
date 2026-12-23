import {
  Checkbox,
  DataTable,
  Field,
  formatDate,
  formatMoney,
} from "@handijitcom/ui";
import type { DataTableColumn } from "@handijitcom/ui";
import type { ReactElement } from "react";

import { Reference, useLoad, useOpen, useService } from "../kit";

/** A line the customer put off, as `workorder.deferred.list` answers it. */
type DeferredLine = {
  readonly id: string;
  readonly version: number;
  readonly description: string;
  readonly net: number;
  readonly deferUrgency: string | null;
  readonly deferUntil: string | null;
  readonly workOrderCode: string;
  readonly workOrderId?: string;
};

const URGENCIES: Readonly<Record<string, string>> = {
  urgent: "Acil",
  soon: "Yakında",
  watch: "İzlenecek",
};

/**
 * The deferred lines' columns (İş emirleri › Ertelenen, an object's Ertelenen işler): the work,
 * the work order it was put off in (a link), how urgent, the day it is due and its amount.
 */
const useDeferredColumns = (): DataTableColumn<DeferredLine>[] => {
  const { term } = useService();
  const open = useOpen();
  return [
    {
      key: "description",
      label: "İş",
      isAlwaysVisible: true,
      render: (row) => row.description,
    },
    {
      key: "order",
      label: term("workOrder"),
      render: (row) => (
        <Reference
          text={row.workOrderCode}
          onOpen={open("work-order", row.workOrderId)}
        />
      ),
    },
    {
      key: "urgency",
      label: "Aciliyet",
      render: (row) =>
        row.deferUrgency === null ? "–" : (URGENCIES[row.deferUrgency] ?? "–"),
    },
    {
      key: "until",
      label: "Yapılacağı gün",
      render: (row) =>
        row.deferUntil === null ? "–" : formatDate(row.deferUntil),
    },
    {
      key: "net",
      label: "Tutar",
      isMoney: true,
      isAlwaysVisible: true,
      render: (row) => formatMoney(row.net),
    },
  ];
};

/** An object's open deferred lines (`workorder.deferred.list`), none while they load. */
const useObjectDeferred = (
  object: string | null
): { readonly rows: readonly DeferredLine[]; readonly reload: () => void } => {
  const { call } = useService();
  const load = useLoad(
    () =>
      object === null
        ? Promise.resolve({ rows: [] as readonly DeferredLine[] })
        : call<{ rows: readonly DeferredLine[] }>("workorder.deferred.list", {
            object,
            outcome: "open",
            limit: 1000,
          }),
    [object]
  );
  return { rows: load.data?.rows ?? [], reload: load.reload };
};

/**
 * Ertelenen işler on an object's page (ux/oto-servis.md section 1.2): the work its customer put
 * off, until it is done in a later work order or closed in İş emirleri › Ertelenen.
 */
const ObjectDeferredWork = ({
  rows,
}: {
  readonly rows: readonly DeferredLine[];
}): ReactElement => {
  const columns = useDeferredColumns();
  return (
    <DataTable<DeferredLine>
      label="Ertelenen işler"
      columns={columns}
      rows={rows}
      getRowKey={(row) => row.id}
      emptyMessage="Ertelenen iş yok."
    />
  );
};

/**
 * The intake's choice of the object's deferred work (engine document section 2, `intake`: "bekleyen
 * ertelenenler"): each line the customer put off, ticked to be done in the work order being opened
 * (`intake.finish`'s `deferred`); the others stay deferred.
 */
const DeferredChoice = ({
  lines,
  chosen,
  onChange,
  isDisabled,
  isFreeReturn,
}: {
  readonly lines: readonly DeferredLine[];
  readonly chosen: ReadonlySet<string>;
  readonly onChange: (chosen: ReadonlySet<string>) => void;
  readonly isDisabled: boolean;
  /** A free return (Garantili dönüş) takes no paid work: the list says so. */
  readonly isFreeReturn: boolean;
}): ReactElement => {
  const { lower } = useService();
  return (
    <Field
      label="Ertelenen işler"
      hint={
        isFreeReturn
          ? "Garantili dönüşe ertelenen iş eklenmez; ertelenen işler için ayrı kabul yapın."
          : `İşaretlediğiniz işler bu ${lower("workOrder.dat")} eklenir; ötekiler ertelenmiş kalır.`
      }
    >
      {() => (
        <div className="hd-contract-objects">
          {lines.map((line) => (
            <Checkbox
              key={line.id}
              label={`${line.description} · ${formatMoney(line.net)} (${line.workOrderCode})`}
              checked={chosen.has(line.id)}
              onChange={(event) => {
                const next = new Set(chosen);
                if (event.target.checked) next.add(line.id);
                else next.delete(line.id);
                onChange(next);
              }}
              disabled={isDisabled}
            />
          ))}
        </div>
      )}
    </Field>
  );
};

export type { DeferredLine };
export {
  DeferredChoice,
  ObjectDeferredWork,
  useDeferredColumns,
  useObjectDeferred,
};
