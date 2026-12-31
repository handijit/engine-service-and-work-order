import { useNavigation } from "@handijitcom/app-kit/react";
import { workOrderStatus } from "@handijitcom/engine-service-and-work-order";
import { DataTable, formatDate, StatusBadge } from "@handijitcom/ui";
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
}: {
  readonly object: string;
}): ReactElement => {
  const { call, term, profile } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const open = useOpen();
  const load = useLoad(
    () => call<readonly Visit[]>("workorder.history", { object }),
    [object]
  );
  const rows = load.data ?? [];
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
      // Its lines give way, never the job's number at the end.
      className: "hd-service-note",
      isWrapped: true,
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
      render: ({ id, code }) => (
        <Reference text={code} onOpen={open("work-order", id)} />
      ),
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
      emptyMessage={load.error ?? "Henüz iş yok."}
    />
  );
};

export { VehicleHistory };
