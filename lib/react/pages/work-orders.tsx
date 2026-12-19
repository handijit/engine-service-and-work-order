import { ListPage, useNavigation } from "@handijitcom/app-kit/react";
import {
  ConfirmDialog,
  DataTable,
  formatDate,
  formatMoney,
  StatusBadge,
  toast,
} from "@handijitcom/ui";
import type { DataTableColumn } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { Reference, sayError, useLoad, useOpen, useService } from "../kit";
import type { ServiceRoute } from "../routes";
import {
  countOf,
  listWorkOrders,
  objectText,
  WORK_ORDER_TABS,
  workOrderStatus,
} from "../views";
import type { WorkOrderRow } from "../views";

/** A line the customer put off, as `workorder.deferred.list` answers it. */
type DeferredLine = {
  readonly id: string;
  readonly version: number;
  readonly description: string;
  readonly net: number;
  readonly deferUrgency: string | null;
  readonly deferUntil: string | null;
  readonly workOrderCode: string;
  readonly workOrderId?: string;
};

const URGENCIES: Readonly<Record<string, string>> = {
  urgent: "Acil",
  soon: "Yakında",
  watch: "İzlenecek",
};

/**
 * İş emirleri (ListPage): counted state tabs (İçeride, Onay bekleyen, Parça bekleyen, Parçası gelen, Hazır,
 * Ertelenen, Tümü), one search over the number, the plate or code, the customer and the phone; a
 * row opens the work order. Ertelenen lists the lines customers put off.
 */
const WorkOrdersPage = ({
  tab: initial,
}: {
  readonly tab?: string;
}): ReactElement => {
  const { call, term, lower, profile, has } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const open = useOpen();
  const [tab, setTab] = useState(initial ?? "open");
  const [search, setSearch] = useState("");
  const [abandoning, setAbandoning] = useState<DeferredLine | null>(null);
  const [round, setRound] = useState(0);
  const counts = useLoad(async () => {
    const [byState, deferred] = await Promise.all([
      call<Record<string, number>>("workorder.view.counts", {}),
      call<{ total?: number; rows: readonly unknown[] }>(
        "workorder.deferred.list",
        { outcome: "open", limit: 1 }
      ),
    ]);
    return { byState, deferred: deferred.total ?? deferred.rows.length };
  }, [round]);
  const current = WORK_ORDER_TABS.find((each) => each.id === tab);
  const isDeferred = tab === "deferred";
  const list = useLoad(
    () =>
      isDeferred
        ? Promise.resolve({ rows: [], total: 0 })
        : listWorkOrders(call, {
            ...(current?.states === undefined
              ? {}
              : { statuses: current.states }),
            ...(current?.partsArrived === true ? { partsArrived: true } : {}),
            search,
          }),
    [tab, search, round]
  );
  const deferred = useLoad(
    () =>
      isDeferred
        ? call<{ rows: readonly DeferredLine[] }>("workorder.deferred.list", {
            outcome: "open",
            limit: 500,
          })
        : Promise.resolve({ rows: [] as readonly DeferredLine[] }),
    [tab, round]
  );
  // A tyre hotel's intake keeps a set; its work orders open with the vehicle's intake.
  const opener = profile.workOrderIntake ?? profile.intake;
  const intake = (): void =>
    navigation.navigate(
      profile.workOrderIntake === undefined
        ? { view: "intake" }
        : { view: "work-order-intake" }
    );
  // A program without the customer's approval has no Onay bekleyen tab.
  const tabs = WORK_ORDER_TABS.filter(
    (each) => each.id !== "approval" || has("approval")
  );
  const columns: DataTableColumn<WorkOrderRow>[] = [
    {
      key: "code",
      label: "No",
      isAlwaysVisible: true,
      render: (row) => row.code,
    },
    {
      key: "object",
      label: term("object"),
      isAlwaysVisible: true,
      render: (row) => (
        <Reference
          text={objectText(row)}
          onOpen={open("object", row.objectId)}
        />
      ),
    },
    {
      key: "customer",
      label: "Müşteri",
      render: (row) => (
        <Reference
          text={row.customer}
          onOpen={open("customer", row.customerId)}
        />
      ),
    },
    { key: "type", label: "İş türü", render: (row) => row.typeName },
    {
      key: "opened",
      label: "Tarih",
      render: (row) => formatDate(row.openedOn),
    },
    {
      key: "status",
      label: "Durum",
      isAlwaysVisible: true,
      render: (row) => {
        const status = workOrderStatus(row.status);
        return <StatusBadge tone={status.tone}>{status.label}</StatusBadge>;
      },
    },
    {
      key: "total",
      label: "Tutar",
      isMoney: true,
      isAlwaysVisible: true,
      render: (row) => formatMoney(row.total),
    },
  ];
  const deferredColumns: DataTableColumn<DeferredLine>[] = [
    {
      key: "description",
      label: "İş",
      isAlwaysVisible: true,
      render: (row) => row.description,
    },
    {
      key: "order",
      label: term("workOrder"),
      render: (row) => (
        <Reference
          text={row.workOrderCode}
          onOpen={open("work-order", row.workOrderId)}
        />
      ),
    },
    {
      key: "urgency",
      label: "Aciliyet",
      render: (row) =>
        row.deferUrgency === null ? "–" : (URGENCIES[row.deferUrgency] ?? "–"),
    },
    {
      key: "until",
      label: "Yapılacağı gün",
      render: (row) =>
        row.deferUntil === null ? "–" : formatDate(row.deferUntil),
    },
    {
      key: "net",
      label: "Tutar",
      isMoney: true,
      isAlwaysVisible: true,
      render: (row) => formatMoney(row.net),
    },
  ];
  const byState = counts.data?.byState ?? {};
  const rows = list.data?.rows ?? [];
  const deferredRows = deferred.data?.rows ?? [];
  const isEmpty = isDeferred ? deferredRows.length === 0 : rows.length === 0;
  return (
    <>
      <ListPage
        title={term("workOrder.plural")}
        primaryAction={{ label: opener.title, onClick: intake }}
        tabs={{
          items: tabs.map((each) => ({
            id: each.id,
            label: each.label,
            count:
              counts.data === null
                ? null
                : each.id === "deferred"
                  ? (counts.data?.deferred ?? 0)
                  : each.partsArrived === true
                    ? (byState.arrived ?? 0)
                    : each.states === undefined
                      ? (byState.all ?? 0)
                      : countOf(byState, each.states),
          })),
          activeId: tab,
          onChange: (id) => {
            setTab(id);
            navigation.replace({ view: "work-orders", tab: id });
          },
        }}
        search={{
          value: search,
          onChange: setSearch,
          placeholder: `${term("workOrder")} no, ${profile.intake.codeLabel.toLocaleLowerCase("tr-TR")}, müşteri ya da telefon`,
        }}
        isLoading={isDeferred ? deferred.isLoading : list.isLoading}
        error={isDeferred ? deferred.error : list.error}
        onRetry={isDeferred ? deferred.reload : list.reload}
        isEmpty={isEmpty}
        isFiltered={search !== ""}
        onClearFilter={() => setSearch("")}
        empty={
          isDeferred
            ? {
                title: "Ertelenen iş yok.",
                description: `Müşterinin sonraya bıraktığı kalemler burada listelenir; ${lower("object")} yeniden geldiğinde yeni ${lower("workOrder")}e taşınır.`,
              }
            : {
                title: `Bu durumda ${lower("workOrder")} yok.`,
                description: `${opener.title} ile yeni ${lower("workOrder")} açın.`,
                action: { label: opener.title, onClick: intake },
              }
        }
        testId="work-orders"
      >
        {isDeferred ? (
          <DataTable<DeferredLine>
            label="Ertelenen işler"
            columns={deferredColumns}
            rows={deferredRows}
            getRowKey={(row) => row.id}
            onRowActivate={setAbandoning}
          />
        ) : (
          <DataTable<WorkOrderRow>
            label={term("workOrder.plural")}
            columns={columns}
            rows={rows}
            getRowKey={(row) => row.id}
            onRowActivate={(row) =>
              navigation.navigate({ view: "work-order", id: row.id })
            }
          />
        )}
      </ListPage>
      <ConfirmDialog
        isOpen={abandoning !== null}
        title="Ertelenen iş kapatılsın mı?"
        description="Müşteri bu işi yaptırmayacaksa kapatın; listeden çıkar, hatırlatılmaz."
        confirmLabel="İşi kapat"
        kind="warning"
        onClose={() => setAbandoning(null)}
        onConfirm={async () => {
          if (abandoning === null) return;
          try {
            await call("workorder.deferred.abandon", {
              id: abandoning.id,
              version: abandoning.version,
              abandon: true,
            });
            toast.success("Ertelenen iş kapatıldı.");
          } catch (error) {
            toast.error(sayError(error));
          }
          setAbandoning(null);
          setRound((value) => value + 1);
        }}
      />
    </>
  );
};

export { WorkOrdersPage };
