import {
  ListPage,
  RulesPanel,
  useNavigation,
} from "@handijitcom/app-kit/react";
import {
  inSentence,
  objectIdentity,
  searchHintOf,
} from "@handijitcom/engine-service-and-work-order";
import {
  ConfirmDialog,
  DataTable,
  formatDate,
  formatMoney,
  SegmentedControl,
  StatusBadge,
  toast,
} from "@handijitcom/ui";
import type { DataTableColumn } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { Reference, sayError, useLoad, useOpen, useService } from "../kit";
import { panelOf, panelTabs } from "../panels";
import type { PagePanel } from "../panels";
import { useMeasurementLimits } from "./measurements";
import { useApprovalThresholdSection } from "./settings-sections";
import { WorkTypesSection } from "./work-types";
import type { ServiceRoute } from "../routes";
import {
  countOf,
  listWorkOrders,
  objectText,
  workOrderStatus,
  workOrderTabsOf,
} from "../views";
import {
  boardCards,
  useWorkOrderBoard,
  WorkOrderBoard,
} from "./work-order-board";
import type { WorkOrderRow } from "../views";
import { useDeferredColumns } from "./deferred-work";
import type { DeferredLine } from "./deferred-work";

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
  // A program without the customer's approval has no Onay bekleyen tab.
  const tabs = workOrderTabsOf(profile).filter(
    (each) => each.id !== "approval" || has("approval")
  );
  // After the states: the small lists of the page, then its rules (TASARIM section 2).
  const threshold = useApprovalThresholdSection();
  const limits = useMeasurementLimits();
  const panels: readonly PagePanel[] = [
    { id: "types", label: "İş türleri", content: <WorkTypesSection /> },
    ...(has("measurements")
      ? [
          {
            id: "measurements",
            label: "Ölçüm formları",
            content: (
              <RulesPanel
                sections={[
                  { id: "limits", label: "Ölçüm sınırları", ...limits },
                ]}
              />
            ),
          },
        ]
      : []),
    ...(profile.approvalThreshold === true && has("approval")
      ? [
          {
            id: "rules",
            label: "Kurallar",
            content: (
              <RulesPanel
                sections={[
                  { id: "threshold", label: "Onay eşiği", ...threshold },
                ]}
              />
            ),
          },
        ]
      : []),
  ];
  // The route holds the tab: the page is drawn anew for it once unsaved rules are asked about.
  const tab: string = initial ?? tabs[0]?.id ?? "open";
  const panel = panels.find((each) => each.id === tab);
  const [search, setSearch] = useState("");
  const [abandoning, setAbandoning] = useState<DeferredLine | null>(null);
  const [round, setRound] = useState(0);
  // The Pano view (`profile.workOrderBoard`): the open work orders by status, beside the list.
  const [view, setView] = useState<"list" | "board">("list");
  const isBoard = profile.workOrderBoard === true && view === "board";
  const board = useWorkOrderBoard(round);
  const cards = boardCards(board.data, search);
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
  const current = tabs.find((each) => each.id === tab);
  const isDeferred = tab === "deferred";
  const hasNoList = isDeferred || panel !== undefined;
  const list = useLoad(
    () =>
      hasNoList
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
  // The main action: a tyre hotel's work orders open with the vehicle's intake (its own intake
  // keeps a set); a program without an intake starts its job with a new call.
  const opener = profile.workOrderIntake ?? profile.intake;
  const start =
    opener === undefined
      ? {
          label: "Yeni çağrı",
          onClick: () => navigation.navigate({ view: "calls", isNew: true }),
        }
      : {
          label: opener.title,
          onClick: () =>
            navigation.navigate(
              profile.workOrderIntake === undefined
                ? { view: "intake" }
                : { view: "work-order-intake" }
            ),
        };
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
        const status = workOrderStatus(row.status, term);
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
  const deferredColumns = useDeferredColumns();
  const byState = counts.data?.byState ?? {};
  const rows = list.data?.rows ?? [];
  const deferredRows = deferred.data?.rows ?? [];
  const isEmpty = isBoard
    ? cards.length === 0
    : isDeferred
      ? deferredRows.length === 0
      : rows.length === 0;
  const tabsOfList = {
    items: [
      ...tabs.map((each) => ({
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
      ...panelTabs(panels),
    ],
    activeId: tab,
    onChange: (id: string) => {
      navigation.replace({ view: "work-orders", tab: id });
    },
  };
  return (
    <>
      <ListPage
        title={term("workOrder.plural")}
        // An open panel has its own primary button.
        {...(panel === undefined ? { primaryAction: start } : {})}
        {...(profile.workOrderBoard === true && panel === undefined
          ? {
              actions: (
                <SegmentedControl<"list" | "board">
                  label="Görünüm"
                  options={[
                    { value: "list", label: "Liste" },
                    { value: "board", label: "Pano" },
                  ]}
                  value={view}
                  onChange={setView}
                  testId="work-orders-view"
                />
              ),
            }
          : {})}
        // The board has its own columns: the status tabs belong to the list.
        {...(isBoard ? {} : { tabs: tabsOfList, ...panelOf(panel) })}
        search={{
          value: search,
          onChange: setSearch,
          placeholder: `${term("workOrder")} no, ${
            profile.intake === undefined
              ? inSentence(objectIdentity(profile).codeLabel)
              : searchHintOf(profile.intake)
          }, müşteri ya da telefon`,
        }}
        isLoading={
          isBoard
            ? board.isLoading && board.data === null
            : isDeferred
              ? deferred.isLoading
              : list.isLoading
        }
        error={isBoard ? board.error : isDeferred ? deferred.error : list.error}
        onRetry={
          isBoard ? board.reload : isDeferred ? deferred.reload : list.reload
        }
        isEmpty={isEmpty}
        isFiltered={search !== ""}
        onClearFilter={() => setSearch("")}
        empty={
          isBoard
            ? {
                title: `Açık ${lower("workOrder")} yok.`,
                description: `Açık ${lower("workOrder.plural")} durumlarına göre burada dizilir.`,
                action: start,
              }
            : isDeferred
              ? {
                  title: "Ertelenen iş yok.",
                  description: `Müşterinin sonraya bıraktığı kalemler burada listelenir; ${lower("object")} yeniden geldiğinde kabulde işaretlenenler yeni ${lower("workOrder.dat")} taşınır.`,
                }
              : {
                  title: `Bu durumda ${lower("workOrder")} yok.`,
                  description: `${start.label} ile yeni ${lower("workOrder")} açın.`,
                  action: start,
                }
        }
        testId="work-orders"
      >
        {isBoard ? (
          <WorkOrderBoard
            board={board.data}
            cards={cards}
            label={`${term("workOrder")} panosu`}
            testId="work-orders-board"
          />
        ) : isDeferred ? (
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
