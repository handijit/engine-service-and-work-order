import { EVERY_DAY } from "@handijitcom/app-kit";
import type { Period } from "@handijitcom/app-kit";
import {
  ListPage,
  useNavigation,
  useTabState,
} from "@handijitcom/app-kit/react";
import {
  inSentence,
  objectIdentity,
  searchHintOf,
} from "@handijitcom/engine-service-and-work-order";
import { DataTable, toast } from "@handijitcom/ui";
import type { DataTableColumn } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { useLoad, useRows, useService, isNarrowed, periodDays } from "../kit";
import { ListFilter, PeriodFilter } from "../list-filter";
import { panelOf, panelTabs } from "../panels";
import type { PagePanel } from "../panels";
import { RowActions } from "../row-parts";
import {
  DiscountDialog,
  jobTotalsText,
  useDiscountSave,
  useJobColumns,
} from "./job-columns";
import { MeasurementLimits } from "./measurements";
import { WorkTypesSection } from "./work-types";
import type { ServiceRoute } from "../routes";
import {
  countOf,
  isDiscountOpen,
  isFieldProgram,
  objectText,
  OPEN_STATES,
  WAITING_STATES,
  workOrderStatus,
  workOrderTabsOf,
} from "../views";
import type { WorkOrderRow } from "../views";

/**
 * İş emirleri (ListPage): Onarımda, Teslim edilen and Tümü (Açık, Biten and Tümü where the jobs are
 * at the customers', with their day and technician), one search over the number, the plate or code,
 * the customer and the phone, and the days they came in; a row opens the work order. A waiting part
 * and a device out are the row's status; the discount is typed in its cell or from the row's ⋯.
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
  // The route holds the tab: it changes once unsaved rules are asked about.
  const tab: string = initial ?? tabs[0]?.id ?? "open";
  const panel = panels.find((each) => each.id === tab);
  const [search, setSearch] = useTabState("search", "");
  const counts = useLoad(
    () => call<Record<string, number>>("workorder.view.counts", {}),
    []
  );
  const current = tabs.find((each) => each.id === tab);
  // Every day until the user narrows it.
  const [period, setPeriod] = useTabState<Period>("period", EVERY_DAY);
  const asked =
    panel !== undefined
      ? null
      : {
          ...(isWaiting
            ? { statuses: WAITING_STATES }
            : current?.states === undefined
              ? {}
              : { statuses: current.states }),
          ...periodDays(period),
          search,
        };
  const list = useRows<WorkOrderRow>(
    "workorder.view.list",
    // What is to be gone to is read by its day, the nearest first.
    asked !== null &&
      isFieldProgram(profile) &&
      (isWaiting || current?.states === OPEN_STATES)
      ? { ...asked, byDay: true }
      : asked
  );
  const totals = useLoad(
    () =>
      asked === null
        ? Promise.resolve(null)
        : call<Parameters<typeof jobTotalsText>[0]>("workorder.view.totals", {
            ...asked,
            ...(search === "" ? { search: undefined } : {}),
          }),
    [JSON.stringify(asked)]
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
  const { rows } = list;
  const [discounted, setDiscounted] = useState<WorkOrderRow | null>(null);
  const saveDiscount = useDiscountSave(() => {
    list.reload();
    totals.reload();
  });
  const columns: DataTableColumn<WorkOrderRow>[] = [
    ...useJobColumns({ rows, onDiscount: saveDiscount }),
    {
      key: "actions",
      srLabel: "İşlemler",
      isAlwaysVisible: true,
      render: (row) => (
        <RowActions
          of={objectText(row) || row.code}
          actions={[]}
          more={[
            {
              label: "İskonto uygula",
              onPress: () => {
                if (isDiscountOpen(row)) setDiscounted(row);
                else
                  toast.info(
                    row.status === "cancelled"
                      ? `İptal edilen ${lower("workOrder.gen")} iskontosu değişmez.`
                      : `Teslim edilen ${lower("workOrder.gen")} iskontosu değişmez. Önce “Yeniden aç”ı seçin.`
                  );
              },
            },
          ]}
        />
      ),
    },
  ];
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
        {...(rows.length === 0 || totals.data === null
          ? {}
          : {
              footer: {
                ...list.foot.footer,
                count: jobTotalsText(totals.data),
              },
            })}
        error={list.error}
        onRetry={list.reload}
        isEmpty={rows.length === 0}
        isFiltered={search !== "" || isWaiting || isNarrowed(period)}
        onClearFilter={() => {
          setSearch("");
          setPeriod(EVERY_DAY);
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
        <div className="hd-service-filter">
          <PeriodFilter
            value={period}
            onChange={setPeriod}
            label={isFieldProgram(profile) ? "Açılış tarihi" : "Geliş tarihi"}
          />
        </div>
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
      {discounted === null ? null : (
        <DiscountDialog
          row={discounted}
          onSave={saveDiscount}
          onClose={() => setDiscounted(null)}
        />
      )}
    </>
  );
};

export { WorkOrdersPage };
