import {
  PatternState,
  ReportsList,
  useNavigation,
} from "@handijitcom/app-kit/react";
import { ReportView } from "@handijitcom/report/react";
import type {
  ReportChoice,
  ReportDefinition,
  ReportPage,
  ReportRequest,
} from "@handijitcom/report";
import type { ReportViewState } from "@handijitcom/report/react";
import { Button, UIVariant } from "@handijitcom/ui";
import type { ReactElement } from "react";

import { useLoad, useService } from "../kit";
import type { ServiceRoute } from "../routes";

type Group = {
  readonly module: string;
  readonly label: string;
  readonly reports: readonly {
    readonly id: string;
    readonly title: string;
    readonly description: string | null;
  }[];
};

type Opened = {
  readonly definition: ReportDefinition;
  readonly granted: readonly string[];
  readonly today: string;
  readonly timeZone: string;
  readonly options: Readonly<Record<string, readonly ReportChoice[]>>;
};

/** Raporlar (ReportsList): the reports of the modules that are on, by name, grouped by subject. */
const ReportsPage = (): ReactElement => {
  const { call, has, term } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const load = useLoad(() => call<Group[]>("dashboard.report.list", {}), []);
  if (load.data === null)
    return (
      <PatternState
        isLoading={load.error === null}
        error={load.error}
        onRetry={load.reload}
      >
        {null}
      </PatternState>
    );
  return (
    <ReportsList
      groups={[
        // The technicians' commission (a module the program may have): its periods and statements.
        ...(has("commission")
          ? [
              {
                id: "commission",
                title: `${term("employee")} primi`,
                reports: [
                  {
                    id: "commission",
                    title: `${term("employee")} primi`,
                    description:
                      "Dönem dönem ustaların işçilikten aldığı prim; onay, ödeme ve döküm.",
                    onOpen: () => navigation.navigate({ view: "commission" }),
                  },
                ],
              },
            ]
          : []),
        ...load.data.map((group) => ({
          id: group.module,
          title: group.label,
          reports: group.reports.map((report) => ({
            id: report.id,
            title: report.title,
            description: report.description ?? "",
            onOpen: () =>
              navigation.navigate({ view: "report", id: report.id }),
          })),
        })),
      ]}
      testId="reports"
    />
  );
};

/** A report's printout or file: the `report` output with the screen's request and columns. */
const itemOf = (id: string, state: ReportViewState) => ({
  output: "report",
  record: id,
  params: {
    request: { ...state.request, cursor: null },
    columns: [...state.columns],
  },
});

/** One report (report's `ReportView`): its filters, grouping, columns, pages and totals. */
const ReportScreen = ({ id }: { readonly id: string }): ReactElement => {
  const { call, bridge, program } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const load = useLoad(
    () => call<Opened>("dashboard.report.get", { id }),
    [id]
  );
  const back = (
    <Button variant={UIVariant.SECONDARY} onClick={() => navigation.back()}>
      Raporlar
    </Button>
  );
  const opened = load.data;
  if (opened === null)
    return (
      <PatternState
        isLoading={load.error === null}
        error={load.error}
        onRetry={load.reload}
      >
        {null}
      </PatternState>
    );
  const checked = async <T extends { error: string | null }>(
    answer: Promise<unknown>
  ): Promise<T> => {
    const value = (await answer) as T;
    if (value.error !== null) throw new Error(value.error);
    return value;
  };
  return (
    <ReportView
      definition={opened.definition}
      granted={opened.granted}
      today={opened.today}
      timeZone={opened.timeZone}
      options={opened.options}
      fetchPage={(request: ReportRequest) =>
        call<ReportPage>("dashboard.report.page", { id, request })
      }
      onExport={async (format, state) =>
        (
          await checked<{ fileName: string | null; error: string | null }>(
            bridge.invoke("outputs:excel", {
              ...itemOf(id, state),
              params: { ...itemOf(id, state).params, format },
            })
          )
        ).fileName
      }
      onPrint={async (state) => {
        // The report rendered here, printed through the program's document channel.
        const done = (await bridge.invoke("outputs:render", {
          items: [itemOf(id, state)],
        })) as {
          document: {
            html: string;
            title: string;
            widthMm: number;
            heightMm?: number;
          } | null;
          error: string | null;
        };
        if (done.document === null)
          throw new Error(done.error ?? "Rapor hazırlanamadı.");
        return checked<{ printed: boolean; error: string | null }>(
          program.documents.print(done.document)
        );
      }}
      actions={back}
    />
  );
};

export { ReportScreen, ReportsPage };
