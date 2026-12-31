import { TableCard } from "@handijitcom/app-kit/react";
import { DataTable } from "@handijitcom/ui";
import { textCell } from "@handijitcom/ui/table-cells";
import type { ReactElement } from "react";
import { useState } from "react";

import { useCellSave, useLoad, useService } from "../kit";
import { PanelAdd } from "../panels";
import type { Page } from "../kit";
import { ServiceRecordDialog } from "../record-dialog";
import { ReadyWorks } from "./services";

type WorkType = {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly code: string;
};

/**
 * İş emirleri › İş türleri: the works done often with their prices and parts (a phone repair's
 * are its Model fiyatları), and under them the work types the intake offers.
 */
const WorkTypesSection = (): ReactElement => {
  const { call, profile } = useService();
  const [dialog, setDialog] = useState<{ row?: WorkType } | null>(null);
  const [round, setRound] = useState(0);
  const types = useLoad(
    () => call<Page<WorkType>>("workorder.type:list", { limit: 200 }),
    [round]
  );
  // A new type takes the sector's flow (a kombi's field jobs, a workshop's).
  const defaults = useLoad(
    () => call<{ flow: string }>("workorder.type.defaults", {}),
    []
  );
  const save = useCellSave("workorder.type", types.reload);
  return (
    <>
      <PanelAdd label="Yeni iş türü" onAdd={() => setDialog({})} />
      {profile.qualityClasses === true ? null : <ReadyWorks />}
      <TableCard title="İş türleri">
        <DataTable<WorkType>
          label="İş türleri"
          rows={types.data?.rows ?? []}
          getRowKey={(row) => row.id}
          onRowActivate={(row) => setDialog({ row })}
          emptyMessage="Henüz iş türü yok."
          columns={[
            {
              key: "name",
              label: "Ad",
              isAlwaysVisible: true,
              render: (row) => row.name,
              edit: textCell({
                value: (row) => row.name,
                onSave: (row, name) => save(row, { name }),
              }),
            },
          ]}
        />
      </TableCard>
      {dialog === null ? null : (
        <ServiceRecordDialog
          record="work_order_type"
          fields={["name"]}
          {...(dialog.row === undefined ? {} : { row: dialog.row })}
          initial={{
            flow: defaults.data?.flow ?? "workshop",
          }}
          title={dialog.row === undefined ? "Yeni iş türü" : dialog.row.name}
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

export { WorkTypesSection };
