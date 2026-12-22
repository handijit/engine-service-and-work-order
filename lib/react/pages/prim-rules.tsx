import { TableCard } from "@handijitcom/app-kit/react";
import type { AnyRecordDefinition } from "@handijitcom/app-kit/records";
import { COMMISSION_METHOD_OPTIONS } from "@handijitcom/engine-service-and-work-order";
import { DataTable, StatusBadge } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useCallback, useState } from "react";

import { useLoad, useService } from "../kit";
import { PanelAdd } from "../panels";
import type { Page } from "../kit";
import { ServiceRecordDialog } from "../record-dialog";

type Rule = {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly method: string;
  readonly active: boolean;
};

const RULE_METHODS: Readonly<Record<string, string>> = Object.fromEntries(
  COMMISSION_METHOD_OPTIONS.map(({ value, label }) => [value, label])
);

/** Hizmetler is the services alone, not the stock's parts. */
const RULE_FILTERS = { product: { kind: ["service"] } } as const;

const RULE_FIELDS = [
  "name",
  "method",
  "rate",
  "amount",
  "stage_shares",
  "repair_types",
  "services",
  "employee",
  "return_window_days",
  "active",
] as const;

/** Personel › Kurallar (the commission module only): how a job's prim is counted. */
const PrimRulesSection = (): ReactElement => {
  const { call } = useService();
  const [dialog, setDialog] = useState<{ row?: Rule } | null>(null);
  const [round, setRound] = useState(0);
  const rules = useLoad(
    () => call<Page<Rule>>("commission.rule:list", { limit: 200 }),
    [round]
  );
  const defaults = useLoad(
    () =>
      call<{ stages: readonly { key: string; label: string }[] }>(
        "workorder.type.defaults",
        {}
      ),
    []
  );
  const stages = defaults.data?.stages;
  // A share's stage is chosen by its name; the rule keeps its key.
  const withStages = useCallback(
    (definition: AnyRecordDefinition): AnyRecordDefinition => {
      const shares = definition.fields.stage_shares;
      if (shares?.kind !== "rows") return definition;
      return {
        ...definition,
        fields: {
          ...definition.fields,
          stage_shares: {
            ...shares,
            columns: {
              ...shares.columns,
              stage: {
                kind: "choice",
                label: "Aşama",
                required: true,
                options: (stages ?? []).map(({ key, label }) => ({
                  value: key,
                  label,
                })),
              },
            },
          },
        },
      };
    },
    [stages]
  );
  return (
    <>
      <PanelAdd label="Yeni prim kuralı" onAdd={() => setDialog({})} />
      <TableCard>
        <DataTable<Rule>
          label="Prim kuralları"
          rows={rules.data?.rows ?? []}
          getRowKey={(row) => row.id}
          onRowActivate={(row) => setDialog({ row })}
          emptyMessage="Henüz prim kuralı yok."
          columns={[
            {
              key: "name",
              label: "Ad",
              isAlwaysVisible: true,
              render: (row) => row.name,
            },
            {
              key: "method",
              label: "Tür",
              render: (row) => RULE_METHODS[row.method] ?? "–",
            },
            {
              key: "active",
              label: "Durum",
              render: (row) => (
                <StatusBadge tone={row.active ? "success" : "neutral"}>
                  {row.active ? "Etkin" : "Kapalı"}
                </StatusBadge>
              ),
            },
          ]}
        />
      </TableCard>
      {dialog === null ? null : (
        <ServiceRecordDialog
          record="commission_rule"
          fields={RULE_FIELDS}
          shape={withStages}
          filters={RULE_FILTERS}
          {...(dialog.row === undefined ? {} : { row: dialog.row })}
          title={
            dialog.row === undefined ? "Yeni prim kuralı" : dialog.row.name
          }
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            setRound((value) => value + 1);
          }}
        />
      )}
    </>
  );
};

export { PrimRulesSection };
