import { TableCard } from "@handijitcom/app-kit/react";
import { DataTable } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { useLoad, useService } from "../kit";
import { PanelAdd } from "../panels";
import type { Page } from "../kit";
import { ServiceRecordDialog } from "../record-dialog";

type WorkType = {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly code: string;
};

/** İş emirleri › İş türleri: the work types the intake offers. */
const WorkTypesSection = (): ReactElement => {
  const { call } = useService();
  const [dialog, setDialog] = useState<{ row?: WorkType } | null>(null);
  const [round, setRound] = useState(0);
  const types = useLoad(
    () => call<Page<WorkType>>("workorder.type:list", { limit: 200 }),
    [round]
  );
  // A new type takes the sector's flow and stage set (a kombi's field jobs, a workshop's).
  const defaults = useLoad(
    () =>
      call<{ flow: string; stageSet: string }>("workorder.type.defaults", {}),
    []
  );
  return (
    <>
      <PanelAdd label="Yeni iş türü" onAdd={() => setDialog({})} />
      <TableCard>
        <DataTable<WorkType>
          label="İş türleri"
          rows={types.data?.rows ?? []}
          getRowKey={(row) => row.id}
          onRowActivate={(row) => setDialog({ row })}
          emptyMessage="Henüz iş türü yok."
          columns={[
            { key: "code", label: "Kod", render: (row) => row.code },
            {
              key: "name",
              label: "Ad",
              isAlwaysVisible: true,
              render: (row) => row.name,
            },
          ]}
        />
      </TableCard>
      {dialog === null ? null : (
        <ServiceRecordDialog
          record="work_order_type"
          fields={["code", "name", "default_duration_min"]}
          {...(dialog.row === undefined ? {} : { row: dialog.row })}
          initial={{
            flow: defaults.data?.flow ?? "workshop",
            stage_set: defaults.data?.stageSet ?? "",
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
