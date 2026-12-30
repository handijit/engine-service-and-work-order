import { TableCard } from "@handijitcom/app-kit/react";
import { COMMISSION_METHOD_OPTIONS } from "@handijitcom/engine-service-and-work-order";
import { Alert, DataTable } from "@handijitcom/ui";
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

/** The methods of the earlier versions: they pay the jobs of before the update alone. */
const EARLIER_METHODS: Readonly<Record<string, string>> = {
  hourly: "Saatlik · yalnız eski işler",
  stage_share: "Aşama payı · yalnız eski işler",
};
const isEarlier = (rule: Rule | undefined): boolean =>
  rule !== undefined && Object.hasOwn(EARLIER_METHODS, rule.method);

const RULE_FIELDS = [
  "name",
  "method",
  "rate",
  "amount",
  "repair_types",
  "services",
  "employee",
  "return_window_days",
  "active",
] as const;
/** What is left to change on an earlier version's rule. */
const EARLIER_FIELDS = ["name", "employee", "active"] as const;
const ONLY_SERVICES = { product: { kind: ["service"] } } as const;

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
      {(rules.data?.rows ?? []).some((row) => row.active && isEarlier(row)) ? (
        <Alert tone="info">
          Saatlik ve aşama paylı kurallar yalnız güncellemeden önceki işlerin
          primini hesaplar. Yeni işler için yeni bir kural ekleyin.
        </Alert>
      ) : null}
      <TableCard footer="Yüzdeli prim, hizmet ve işçiliğin KDV'siz tutarından hesaplanır.">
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
              render: (row) =>
                RULE_METHODS[row.method] ?? EARLIER_METHODS[row.method] ?? "–",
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
          fields={isEarlier(dialog.row) ? EARLIER_FIELDS : RULE_FIELDS}
          filters={ONLY_SERVICES}
          hints={{
            rate: "Yüzde türünde doldurun.",
            amount: "İş başı türünde doldurun.",
          }}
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
