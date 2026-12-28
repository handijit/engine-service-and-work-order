import { useNavigation } from "@handijitcom/app-kit/react";
import { workOrderStatus } from "@handijitcom/engine-service-and-work-order";
import { DataTable, formatDate, Modal, StatusBadge } from "@handijitcom/ui";
import type { ReactElement } from "react";

import { useLoad, useOpen, useService, Reference } from "../kit";
import type { ServiceRoute } from "../routes";
import { isFieldProgram } from "../views";
import { amountText, filledColumns } from "./job-columns";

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
  readonly paid: number;
  readonly remaining: number;
  readonly code: string;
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
  const { call, term, profile } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const open = useOpen();
  const load = useLoad(
    () => call<readonly Visit[]>("workorder.history", { object }),
    [object]
  );
  const rows = (load.data ?? []).filter(({ id }) => id !== current);
  const columns = filledColumns<Visit>(rows, [
    {
      key: "day",
      label: "Tarih",
      isAlwaysVisible: true,
      render: (row) => formatDate(row.day),
    },
    {
      key: "done",
      label: "Yapılan iş",
      className: "hd-service-words",
      isAlwaysVisible: true,
      render: (row) => row.done || "–",
    },
    {
      key: "meter",
      label: "Km",
      isNumeric: true,
      isAlwaysVisible: true,
      isFilled: ({ meter }) => meter !== null,
      render: ({ meter }) => meter?.toLocaleString("tr-TR") ?? "–",
    },
    {
      key: "gross",
      label: "Tutar",
      isMoney: true,
      readOnly: "final",
      isAlwaysVisible: true,
      render: (row) =>
        amountText(row.status === "cancelled" ? null : row.gross),
    },
    {
      key: "paid",
      label: "Ödenen",
      isMoney: true,
      readOnly: "final",
      isAlwaysVisible: true,
      isFilled: ({ paid }) => paid > 0,
      render: ({ paid }) => amountText(paid),
    },
    {
      key: "remaining",
      label: "Kalan",
      isMoney: true,
      readOnly: "final",
      isAlwaysVisible: true,
      isFilled: ({ remaining }) => remaining > 0,
      render: ({ remaining }) => amountText(remaining),
    },
    {
      key: "status",
      label: "Durum",
      className: "hd-service-nowrap",
      isAlwaysVisible: true,
      render: ({ status }) => {
        const { label, tone } = workOrderStatus(
          status,
          term,
          isFieldProgram(profile) ? "field" : "workshop"
        );
        return <StatusBadge tone={tone}>{label}</StatusBadge>;
      },
    },
    {
      key: "customer",
      label: "O zamanki sahibi",
      isAlwaysVisible: true,
      // One owner all along is said by the page's head.
      isFilled: ({ customerId }) => customerId !== rows[0]?.customerId,
      render: (row) => (
        <Reference
          text={row.customer}
          onOpen={open("customer", row.customerId)}
        />
      ),
    },
    {
      key: "code",
      label: "No",
      isAlwaysVisible: true,
      render: ({ code }) => code,
    },
  ]);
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
