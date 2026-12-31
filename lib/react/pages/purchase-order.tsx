import { formatQuantity } from "@handijitcom/app-kit";
import { RecordPage, useNavigation } from "@handijitcom/app-kit/react";
import { purchaseOrderStatus } from "@handijitcom/engine-service-and-work-order";
import {
  DataTable,
  FormGrid,
  FormGridItem,
  formatDate,
  formatMoney,
  ReadOnlyValue,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { usePageTab, Reference, useLoad, useOpen, useService } from "../kit";
import type { ServiceRoute } from "../routes";
import { ReceiveDialog } from "./parts";
import type { OrderLines, PurchaseOrder } from "./parts";

/**
 * A supplier's order (RecordPage): its supplier, days and amount, its lines (each part a link to
 * its page) with what came of each, and its goods receipts ("Mal kabul", where a part's
 * receipt movement opens it); "Teslim al" its next step while goods are to come, "Siparişi
 * yazdır" beside it.
 */
const PurchaseOrderPage = ({
  id,
  tab: initialTab,
}: {
  readonly id: string;
  readonly tab?: string;
}): ReactElement => {
  const { call, print, term } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const open = useOpen();
  const [tab, setTab] = usePageTab(
    { view: "purchase-order", id },
    initialTab,
    "summary"
  );
  const [round, setRound] = useState(0);
  const [isReceiving, setReceiving] = useState(false);
  const load = useLoad(async () => {
    const [order, lines] = await Promise.all([
      call<PurchaseOrder>("parts.purchase-order:get", id),
      call<OrderLines>("parts.purchaseOrder.lines", { id }),
    ]);
    return { order, lines };
  }, [id, round]);
  const order = load.data?.order ?? null;
  const lines = load.data?.lines.lines ?? [];
  const receipts = load.data?.lines.receipts ?? [];
  const toCome =
    order !== null &&
    (order.status === "final" || order.status === "approved") &&
    lines.some((line) => line.received < line.quantity);
  return (
    <>
      <RecordPage
        title={
          order === null
            ? "Tedarikçi siparişi"
            : `${order.number ?? "Taslak"} · ${order.party_name}`
        }
        {...(order === null
          ? {}
          : {
              status: purchaseOrderStatus(order.status),
              meta: [
                formatDate(order.date),
                order.delivery_date === null
                  ? null
                  : `Teslim günü ${formatDate(order.delivery_date)}`,
                formatMoney(order.payable),
              ]
                .filter(Boolean)
                .join(" · "),
            })}
        back={{
          label: "Siparişler",
          onClick: () => navigation.navigate({ view: "parts", tab: "orders" }),
        }}
        {...(toCome
          ? {
              nextStep: {
                label: "Teslim al",
                onClick: () => setReceiving(true),
              },
            }
          : {})}
        actions={[
          {
            id: "print",
            label: "Siparişi yazdır",
            onSelect: () => print({ output: "purchase-order", record: id }),
          },
        ]}
        activeTabId={tab}
        onTabChange={setTab}
        isLoading={load.isLoading && load.data === null}
        error={load.error}
        onRetry={load.reload}
        testId="purchase-order"
        tabs={[
          {
            id: "summary",
            label: "Özet",
            content:
              order === null ? null : (
                <FormGrid>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label="Tedarikçi"
                      value={order.party_name}
                      onOpen={open("supplier", order.account)}
                    />
                  </FormGridItem>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label="Sipariş tarihi"
                      value={formatDate(order.date)}
                    />
                  </FormGridItem>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label="Teslim günü"
                      value={
                        order.delivery_date === null
                          ? "–"
                          : formatDate(order.delivery_date)
                      }
                    />
                  </FormGridItem>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label="Tutar (KDV dahil)"
                      value={formatMoney(order.payable)}
                    />
                  </FormGridItem>
                </FormGrid>
              ),
          },
          {
            id: "lines",
            label: "Kalemler",
            count: lines.length,
            content: (
              <DataTable
                label="Kalemler"
                rows={lines}
                getRowKey={(row) => row.id}
                columns={[
                  {
                    key: "part",
                    label: term("part"),
                    isAlwaysVisible: true,
                    render: (row) => (
                      <Reference
                        text={row.description}
                        onOpen={open("part", row.product)}
                      />
                    ),
                  },
                  {
                    key: "code",
                    label: `${term("part")} no`,
                    render: (row) => row.code ?? "–",
                  },
                  {
                    key: "quantity",
                    label: "Sipariş",
                    isNumeric: true,
                    readOnly: "final",
                    render: (row) => formatQuantity(row.quantity as never, 2),
                  },
                  {
                    key: "received",
                    label: "Gelen",
                    isNumeric: true,
                    readOnly: "computed",
                    isAlwaysVisible: true,
                    render: (row) => formatQuantity(row.received as never, 2),
                  },
                ]}
              />
            ),
          },
          {
            id: "receipts",
            label: "Mal kabul",
            count: receipts.length,
            content: (
              <DataTable
                label="Mal kabul"
                rows={receipts}
                getRowKey={(row) => row.id}
                emptyMessage="Bu siparişten henüz mal gelmedi. Gelince Teslim al ile kabul edilir."
                columns={[
                  {
                    key: "number",
                    label: "Mal kabul no",
                    isAlwaysVisible: true,
                    render: (row) => row.number ?? "–",
                  },
                  {
                    key: "date",
                    label: "Tarih",
                    render: (row) => formatDate(row.date),
                  },
                  {
                    key: "document",
                    label: "Tedarikçinin belge no",
                    render: (row) => row.supplierDocument ?? "–",
                  },
                  {
                    key: "quantity",
                    label: "Miktar",
                    isNumeric: true,
                    readOnly: "final",
                    isAlwaysVisible: true,
                    render: (row) => formatQuantity(row.quantity as never, 2),
                  },
                ]}
              />
            ),
          },
        ]}
      />
      {isReceiving && order !== null ? (
        <ReceiveDialog
          order={order}
          onClose={() => setReceiving(false)}
          onReceived={() => {
            setReceiving(false);
            setTab("receipts");
            setRound((value) => value + 1);
          }}
        />
      ) : null}
    </>
  );
};

export { PurchaseOrderPage };
