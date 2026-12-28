import { useNavigation } from "@handijitcom/app-kit/react";
import { workOrderStatus } from "@handijitcom/engine-service-and-work-order";
import { DataTable, formatDate, formatMoney, Modal } from "@handijitcom/ui";
import type { DataTableColumn } from "@handijitcom/ui";
import type { ReactElement } from "react";

import { useLoad, useOpen, useService, Reference } from "../kit";
import type { ServiceRoute } from "../routes";

/** A visit as `workorder.history` answers it. */
type Visit = {
  readonly id: string;
  readonly status: string;
  readonly day: string;
  readonly meter: number | null;
  /** What was done, its parts among it. */
  readonly done: string;
  /** Whose it was then. */
  readonly customer: string;
  readonly customerId: string | null;
  readonly gross: number;
};

/**
 * Every visit of a vehicle (a device), the last first: when, at how many kilometres, what was done,
 * whose it was then and what it came to. A row opens its job.
 */
const VehicleHistory = ({
  object,
  current,
}: {
  readonly object: string;
  /** The job the history was opened from: it is on the screen already. */
  readonly current?: string;
}): ReactElement => {
  const { call, term } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const open = useOpen();
  const load = useLoad(
    () => call<readonly Visit[]>("workorder.history", { object }),
    [object]
  );
  const rows = (load.data ?? []).filter(({ id }) => id !== current);
  const columns: DataTableColumn<Visit>[] = [
    {
      key: "day",
      label: "Tarih",
      isAlwaysVisible: true,
      render: (row) => formatDate(row.day),
    },
    ...(rows.some(({ meter }) => meter !== null)
      ? [
          {
            key: "meter",
            label: "Km",
            isNumeric: true,
            isAlwaysVisible: true,
            render: (row: Visit) =>
              row.meter === null ? "–" : row.meter.toLocaleString("tr-TR"),
          },
        ]
      : []),
    {
      key: "done",
      label: "Yapılanlar",
      isAlwaysVisible: true,
      render: (row) =>
        row.status === "cancelled"
          ? `${workOrderStatus(row.status, term, "workshop").label}${row.done === "" ? "" : ` · ${row.done}`}`
          : row.done || "–",
    },
    {
      key: "customer",
      label: "O zamanki sahibi",
      render: (row) => (
        <Reference
          text={row.customer}
          onOpen={open("customer", row.customerId)}
        />
      ),
    },
    {
      key: "gross",
      label: "Tutar",
      isMoney: true,
      readOnly: "final",
      render: (row) => formatMoney(row.gross),
    },
  ];
  return (
    <DataTable<Visit>
      label={`${term("object")} geçmişi`}
      columns={columns}
      rows={rows}
      getRowKey={(row) => row.id}
      isLoading={load.isLoading && load.data === null}
      onRowActivate={(row) =>
        navigation.navigate({ view: "work-order", id: row.id })
      }
      emptyMessage={
        load.error ??
        (current === undefined ? "Henüz iş yok." : "Daha önce gelmemiş.")
      }
    />
  );
};

/** The history in a window over the job it was opened from. */
const VehicleHistoryDialog = ({
  object,
  title,
  current,
  onClose,
}: {
  readonly object: string;
  readonly title: string;
  readonly current: string;
  readonly onClose: () => void;
}): ReactElement => (
  <Modal isOpen onClose={onClose} title={title} size="lg" testId="history">
    <VehicleHistory object={object} current={current} />
  </Modal>
);

export { VehicleHistory, VehicleHistoryDialog };
