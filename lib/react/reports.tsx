import type {
  ReportChoice,
  ReportDefinition,
  ReportPage,
  ReportRequest,
} from "@handijitcom/report";
import { ReportView } from "@handijitcom/report/react";
import type { ReportViewState } from "@handijitcom/report/react";
import { Alert, Button, SectionHeader } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useEffect, useState } from "react";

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
  if (notice !== null)
    return (
      <section aria-label="Rapor">
        <Alert>{notice}</Alert>
        <Button onClick={onBack}>Raporlara dön</Button>
      </section>
    );
  if (opened === null) return <p>Rapor açılıyor…</p>;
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
      actions={<Button onClick={onBack}>Raporlar</Button>}
    />
  );
};

/**
 * Raporlar (section 6.5): the reports of the modules that are on, grouped by module, each shown
 * only to a user with its module's read key; one opens in report's `ReportView` (filters,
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
  const [groups, setGroups] = useState<readonly Group[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(report ?? null);
  useEffect(() => {
    void valueOf<Group[]>(
      operationInvoke(bridge)("dashboard.report.list", {})
    ).then(setGroups, (error: Error) => setNotice(error.message));
  }, [bridge]);
  if (open !== null)
    return (
      <OpenReport bridge={bridge} id={open} onBack={() => setOpen(null)} />
    );
  if (notice !== null) return <Alert>{notice}</Alert>;
  if (groups === null) return <p>Raporlar okunuyor…</p>;
  return (
    <section aria-label="Raporlar">
      {groups.length === 0 ? <p>Görebileceğiniz bir rapor yok.</p> : null}
      {groups.map((group) => (
        <div key={group.module} aria-label={group.label}>
          <SectionHeader title={group.label} as="h2" size="sm" />
          {group.reports.map((each) => (
            <div key={each.id}>
              <Button onClick={() => setOpen(each.id)}>
                {each.code} · {each.title}
              </Button>
              {each.description === null ? null : <p>{each.description}</p>}
            </div>
          ))}
        </div>
      ))}
    </section>
  );
};

export { Reports };
