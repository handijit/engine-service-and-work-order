import { TableCard } from "@handijitcom/app-kit/react";
import { COMMISSION_METHOD_OPTIONS } from "@handijitcom/engine-service-and-work-order";
import { DataTable } from "@handijitcom/ui";
import { checkCell } from "@handijitcom/ui/table-cells";
import type { ReactElement } from "react";
import { useState } from "react";

import { useCellSave, useLoad, useService } from "../kit";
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

const RULE_FIELDS = [
  "name",
  "method",
  "rate",
  "amount",
  "repair_types",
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
  const save = useCellSave("commission.rule", rules.reload);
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
              label: "Etkin",
              render: (row) => (row.active ? "Evet" : "Hayır"),
              edit: checkCell({
                value: (row) => row.active,
                onSave: (row, active) => save(row, { active }),
              }),
            },
          ]}
        />
      </TableCard>
      {dialog === null ? null : (
        <ServiceRecordDialog
          record="commission_rule"
          fields={RULE_FIELDS}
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
