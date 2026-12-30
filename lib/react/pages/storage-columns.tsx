import { safekeepingStatus } from "@handijitcom/engine-service-and-work-order";
import { formatDate, StatusBadge } from "@handijitcom/ui";
import type { DataTableColumn } from "@handijitcom/ui";

import { Reference, useOpen, useService } from "../kit";
import { amountText, filledColumns } from "./job-columns";
import { ADVICE_STATUS, adviceText, setText } from "./storage-kit";
import type { StoredItem } from "./storage-kit";

/** A set's state; one its owner may come for says so while it is still on its shelf. */
const setStatus = (item: StoredItem): ReturnType<typeof safekeepingStatus> =>
  safekeepingStatus(
    item.status === "stored" && item.waitingDays !== null ? "out" : item.status
  );

/**
 * The columns of kept sets, on Lastik deposu, a customer's and a car's page: which set of whose, where
 * it lies, its days, its fee and its state. `without` leaves out what the page is of.
 */
const useSetColumns = (
  rows: readonly StoredItem[],
  without: readonly ("object" | "account")[] = []
): DataTableColumn<StoredItem>[] => {
  const { term } = useService();
  const open = useOpen();
  return filledColumns<StoredItem>(rows, [
    {
      key: "label",
      label: "Etiket",
      className: "hd-service-nowrap",
      isAlwaysVisible: true,
      render: (row) => (
        <Reference text={row.label} onOpen={open("storage-item", row.id)} />
      ),
    },
    {
      key: "object",
      label: term("object"),
      className: "hd-service-nowrap",
      isFilled: (row) => row.objectCode !== "",
      render: (row) => (
        <Reference
          text={row.objectCode}
          onOpen={open("object", row.objectId)}
        />
      ),
    },
    {
      key: "account",
      label: "Müşteri",
      render: (row) => (
        <Reference
          text={row.account}
          onOpen={open("customer", row.accountId)}
        />
      ),
    },
    { key: "set", label: "Takım", render: (row) => setText(row) },
    {
      key: "pieces",
      label: "Adet",
      isNumeric: true,
      render: (row) => String(row.pieces),
    },
    {
      key: "bin",
      label: "Göz",
      className: "hd-service-nowrap",
      render: (row) => row.bin ?? "–",
    },
    {
      key: "received",
      label: "Giriş",
      render: (row) => formatDate(row.receivedOn),
    },
    {
      key: "out",
      label: "Çıkış",
      isFilled: (row) => (row.closedOn ?? row.plannedOut) !== null,
      render: (row) => {
        const day = row.closedOn ?? row.plannedOut;
        return day === null ? "–" : formatDate(day);
      },
    },
    {
      key: "fee",
      label: "Saklama ücreti",
      isMoney: true,
      readOnly: "final" as const,
      isFilled: (row) => row.fee > 0,
      render: (row) => amountText(row.fee),
    },
    {
      key: "status",
      label: "Durum",
      className: "hd-service-nowrap",
      isAlwaysVisible: true,
      render: (row) => {
        const status = setStatus(row);
        const advice = adviceText(row);
        return (
          <span className="hd-service-badges">
            <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
            {advice === null ? null : (
              <span title={advice}>
                <StatusBadge tone={ADVICE_STATUS.tone}>
                  {ADVICE_STATUS.label}
                </StatusBadge>
              </span>
            )}
          </span>
        );
      },
    },
  ]).filter(({ key }) => !(without as readonly string[]).includes(key));
};

export { setStatus, useSetColumns };
