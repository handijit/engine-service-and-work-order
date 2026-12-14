import type {
  ReportChoice,
  ReportDefinition,
  ReportPage,
  ReportRequest,
} from "@handijitcom/report";
import { ListDetail, PatternState } from "@handijitcom/app-kit/react";
import { ReportView } from "@handijitcom/report/react";
import type { ReportViewState } from "@handijitcom/report/react";
import { Button, Text, UIVariant } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useCallback, useEffect, useState } from "react";

import type { ServiceBridge } from "./bridge";
import { operationInvoke, valueOf } from "./bridge";

/** A module's reports as `dashboard.report.list` answers them. */
type Group = {
  readonly module: string;
  readonly label: string;
  readonly reports: readonly {
    readonly id: string;
    readonly title: string;
    readonly description: string | null;
    readonly code: string;
  }[];
};

/** A report opened (`dashboard.report.get`): its view, the user's keys, the hosts' choices. */
type Opened = {
  readonly definition: ReportDefinition;
  readonly granted: readonly string[];
  readonly today: string;
  readonly timeZone: string;
  readonly options: Readonly<Record<string, readonly ReportChoice[]>>;
};

/** What main answers for a saved file or a printout. */
type Saved = {
  readonly fileName: string | null;
  readonly error: string | null;
};
type Printed = { readonly printed: boolean; readonly error: string | null };

/** A report's printout or file: the `report` output, the screen's request and columns. */
const itemOf = (id: string, state: ReportViewState) => ({
  output: "report",
  record: id,
  params: {
    request: { ...state.request, cursor: null },
    columns: [...state.columns],
  },
});

/** Main's answer, or its sentence thrown (the view shows it). */
const checked = async <T extends { error: string | null }>(
  answer: Promise<unknown>
): Promise<T> => {
  const value = (await answer) as T;
  if (value.error !== null) throw new Error(value.error);
  return value;
};

/** One report on the screen: report's `ReportView` over the data process and main's files. */
const OpenReport = ({
  bridge,
  id,
  onBack,
}: {
  readonly bridge: ServiceBridge;
  readonly id: string;
  readonly onBack: () => void;
}): ReactElement => {
  const invoke = operationInvoke(bridge);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    void valueOf<Opened>(
      operationInvoke(bridge)("dashboard.report.get", { id })
    ).then(setOpened, (error: Error) => setNotice(error.message));
  }, [bridge, id]);
  // The way back is a secondary step beside the report's own (audit N18).
  const back = (
    <Button variant={UIVariant.SECONDARY} onClick={onBack}>
      Raporlar
    </Button>
  );
  if (opened === null)
    return (
      <section aria-label="Rapor">
        <PatternState isLoading={notice === null} error={notice}>
          {null}
        </PatternState>
        {notice === null ? null : back}
      </section>
    );
  return (
    <ReportView
      definition={opened.definition}
      granted={opened.granted}
      today={opened.today}
      timeZone={opened.timeZone}
      options={opened.options}
      fetchPage={(request: ReportRequest) =>
        valueOf<ReportPage>(invoke("dashboard.report.page", { id, request }))
      }
      onExport={async (format, state) =>
        (
          await checked<Saved>(
            bridge.invoke("outputs:excel", {
              ...itemOf(id, state),
              params: { ...itemOf(id, state).params, format },
            })
          )
        ).fileName
      }
      onPrint={(state) =>
        checked<Printed>(bridge.invoke("outputs:print", itemOf(id, state)))
      }
      actions={back}
    />
  );
};

/** A report as the list shows it: its module's name beside it. */
type Listed = Group["reports"][number] & { readonly group: string };

/**
 * Raporlar (section 6.5): the reports of the modules that are on, each shown only to a user with
 * its module's read key, listed with their module (app-kit's list and detail, audit N18: the
 * page's title, the reports by name without their inner codes); the chosen one's
 * description beside the list and "Raporu aç" open it in report's `ReportView` (filters,
 * grouping, columns, keyset pages, totals), printed on A4 and written to Excel or CSV by main.
 * `report` opens one straight away (a dashboard tile's link).
 */
const Reports = ({
  bridge,
  report,
}: {
  readonly bridge: ServiceBridge;
  readonly report?: string | undefined;
}): ReactElement => {
  const [rows, setRows] = useState<readonly Listed[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(report ?? null);
  const [selected, setSelected] = useState<string | null>(null);
  const load = useCallback(() => {
    void valueOf<Group[]>(
      operationInvoke(bridge)("dashboard.report.list", {})
    ).then(
      (groups) => {
        setRows(
          groups.flatMap((group) =>
            group.reports.map((each) => ({ ...each, group: group.label }))
          )
        );
        setError(null);
      },
      (cause: Error) => setError(cause.message)
    );
  }, [bridge]);
  useEffect(load, [load]);
  if (open !== null)
    return (
      <OpenReport bridge={bridge} id={open} onBack={() => setOpen(null)} />
    );
  return (
    <ListDetail<Listed>
      title="Raporlar"
      subtitle="Bir rapor seçin; süzgeçleriyle açılır, yazdırılır ya da Excel'e aktarılır."
      label="Raporlar"
      testId="reports"
      columns={[
        {
          key: "title",
          label: "Rapor",
          width: "minmax(220px, 2fr)",
          render: (row) => row.title,
        },
        {
          key: "group",
          label: "Bölüm",
          width: "minmax(140px, 1fr)",
          render: (row) => row.group,
        },
      ]}
      rows={rows ?? []}
      rowKey={(row) => row.id}
      isLoading={rows === null && error === null}
      error={error}
      onRetry={load}
      empty={{ title: "Görebileceğiniz bir rapor yok" }}
      selectedKey={selected}
      onSelect={(row) => setSelected(row.id)}
      detailTitle={(row) => row.title}
      renderDetail={(row) => (
        <>
          {row.description === null ? null : <Text>{row.description}</Text>}
          <div>
            <Button onClick={() => setOpen(row.id)}>Raporu aç</Button>
          </div>
        </>
      )}
    />
  );
};

export { Reports };
