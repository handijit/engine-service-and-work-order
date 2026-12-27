import { ListPage, useNavigation } from "@handijitcom/app-kit/react";
import {
  inSentence,
  objectIdentity,
  searchHintOf,
} from "@handijitcom/engine-service-and-work-order";
import {
  DataTable,
  formatDate,
  formatMoney,
  StatusBadge,
} from "@handijitcom/ui";
import type { DataTableColumn } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import {
  Reference,
  useLoad,
  useOpen,
  useRows,
  useService,
  wallText,
} from "../kit";
import { ListFilter } from "../list-filter";
import { panelOf, panelTabs } from "../panels";
import type { PagePanel } from "../panels";
import { MeasurementLimits } from "./measurements";
import { WorkTypesSection } from "./work-types";
import type { ServiceRoute } from "../routes";
import {
  countOf,
  isFieldProgram,
  objectText,
  WAITING_STATES,
  workOrderStatus,
  workOrderTabsOf,
} from "../views";
import type { WorkOrderRow } from "../views";

/**
 * İş emirleri (ListPage): Onarımda, Teslim edilen and Tümü (Açık, Biten and Tümü where the jobs are
 * at the customers', with their day and technician), one search over the number, the plate or code,
 * the customer and the phone; a row opens the work order. A waiting part and a device out are the
 * row's status.
 */
const WorkOrdersPage = ({
  tab: initial,
  isWaiting = false,
}: {
  readonly tab?: string;
  /** The jobs waiting for a part only, until the filter is taken off. */
  readonly isWaiting?: boolean;
}): ReactElement => {
  const { call, term, lower, profile, has } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const open = useOpen();
  const isField = isFieldProgram(profile);
  const tabs = workOrderTabsOf(profile, term);
  // After the states: the small lists of the page, then its rules (TASARIM section 2).
  const panels: readonly PagePanel[] = [
    { id: "types", label: "İş türleri", content: <WorkTypesSection /> },
    ...(has("measurements")
      ? [
          {
            id: "measurements",
            label: "Ölçüm formları",
            content: <MeasurementLimits />,
          },
        ]
      : []),
  ];
  // The route holds the tab: the page is drawn anew for it once unsaved rules are asked about.
  const tab: string = initial ?? tabs[0]?.id ?? "open";
  const panel = panels.find((each) => each.id === tab);
  const [search, setSearch] = useState("");
  const counts = useLoad(
    () => call<Record<string, number>>("workorder.view.counts", {}),
    []
  );
  const current = tabs.find((each) => each.id === tab);
  const list = useRows<WorkOrderRow>(
    "workorder.view.list",
    panel !== undefined
      ? null
      : {
          ...(isWaiting
            ? { statuses: WAITING_STATES }
            : current?.states === undefined
              ? {}
              : { statuses: current.states }),
          search,
        }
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
          isNew: true,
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
      render: (row) => (
        <Reference text={row.code} onOpen={open("work-order", row.id)} />
      ),
    },
    {
      key: "object",
      label: term("object"),
      isAlwaysVisible: true,
      // The record of this list is the job: its plate opens it too, not the vehicle.
      render: (row) => (
        <Reference text={objectText(row)} onOpen={open("work-order", row.id)} />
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
    ...(isField
      ? [
          {
            key: "planned",
            label: "Gün",
            className: "hd-service-nowrap",
            render: (row: WorkOrderRow) =>
              row.plannedStart === null
                ? "Planlanmadı"
                : wallText(row.plannedStart),
          },
          {
            key: "staff",
            label: term("resource"),
            render: (row: WorkOrderRow) => row.staff || "–",
          },
        ]
      : [
          {
            key: "opened",
            label: "Tarih",
            render: (row: WorkOrderRow) => formatDate(row.openedOn),
          },
        ]),
    {
      key: "status",
      label: "Durum",
      isAlwaysVisible: true,
      render: (row) => {
        const status = workOrderStatus(row.status, term, row.flow);
        return <StatusBadge tone={status.tone}>{status.label}</StatusBadge>;
      },
    },
    {
      key: "total",
      label: "Tutar",
      isMoney: true,
      readOnly: "computed",
      isAlwaysVisible: true,
      render: (row) => formatMoney(row.total),
    },
  ];
  const { rows } = list;
  const showAll = (): void => navigation.replace({ view: "work-orders", tab });
  const tabsOfList = {
    items: [
      ...tabs.map((each) => ({
        id: each.id,
        label: each.label,
        count:
          counts.data === null
            ? null
            : each.states === undefined
              ? (counts.data.all ?? 0)
              : countOf(counts.data, each.states),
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
        tabs={tabsOfList}
        {...panelOf(panel)}
        search={{
          value: search,
          onChange: setSearch,
          placeholder: `${term("workOrder")} no, ${
            profile.intake === undefined
              ? inSentence(objectIdentity(profile).codeLabel)
              : searchHintOf(profile.intake)
          }, müşteri ya da telefon`,
        }}
        isLoading={list.isLoading}
        {...list.foot}
        error={list.error}
        onRetry={list.reload}
        isEmpty={rows.length === 0}
        isFiltered={search !== "" || isWaiting}
        onClearFilter={() => {
          setSearch("");
          if (isWaiting) showAll();
        }}
        empty={{
          title: `Bu durumda ${lower("workOrder")} yok.`,
          description: `${start.label} ile yeni ${lower("workOrder")} açın.`,
          action: start,
        }}
        testId="work-orders"
      >
        {isWaiting ? (
          <ListFilter
            group="Durum"
            label={workOrderStatus(WAITING_STATES[0], term).label}
            onRemove={showAll}
          />
        ) : null}
        <DataTable<WorkOrderRow>
          label={term("workOrder.plural")}
          columns={columns}
          rows={rows}
          getRowKey={(row) => row.id}
          onRowActivate={(row) =>
            navigation.navigate({ view: "work-order", id: row.id })
          }
        />
      </ListPage>
    </>
  );
};

export { WorkOrdersPage };
