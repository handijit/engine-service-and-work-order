import { findsText } from "@handijitcom/engine-service-and-work-order";
import {
  CalendarBoard,
  ListPage,
  WriteFormDialog,
  useTabState,
} from "@handijitcom/app-kit/react";
import {
  DataTable,
  DateField,
  Field,
  FormGrid,
  FormGridItem,
  Input,
  MoneyInput,
  Select,
  StatusBadge,
  toast,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useCallback, useState } from "react";

import {
  Reference,
  sayError,
  todayIso,
  useLoad,
  useOpen,
  usePageTab,
  useService,
} from "../kit";
import { isToGo, workOrderStatus } from "../views";
import { amountText } from "./job-columns";
import { FieldReturnExtras } from "./field-return-extras";
import { usePlanCalendar } from "./plan-calendar";

const DAY_MS = 86_400_000;
/** The day after a day: a day's noon and a whole day more, whatever the clocks do in between. */
const dayAfter = (day: string): string =>
  todayIso(Date.parse(`${day}T12:00:00Z`) + DAY_MS);

/** A field job of a day (`field.day`). */
type Job = {
  readonly workOrder: {
    readonly id: string;
    readonly version: number;
    readonly code: string;
    readonly status: string;
  };
  readonly technician: { readonly id: string; readonly name: string } | null;
  readonly startsAt: string;
  readonly customer: {
    readonly id: string;
    readonly name: string;
    readonly phone: string | null;
  };
  readonly address: string;
  readonly device: { readonly id: string; readonly label: string } | null;
  readonly complaint: string;
  readonly workDone: string;
  /** What was taken for it (kuruş). */
  readonly collected: number;
};

type Day = {
  readonly jobs: readonly Job[];
  readonly technicians: readonly {
    readonly id: string;
    readonly name: string;
  }[];
};

/** What the return says of a job (`field.return.save`'s outcome). */
type Outcome = "done" | "parts" | "skip";

/** A job's line of the return as the user fills it. */
type Entry = {
  /** Null until it is said: a job nobody marked is not written. */
  readonly outcome: Outcome | null;
  readonly workDone: string;
  /** Kuruş; null for nothing collected. */
  readonly collected: number | null;
  /** The day one not done is gone to again (ISO). */
  readonly next: string;
};

/** What can be said of a job at the day's end. */
const outcomesOf = (
  term: (key: string) => string
): readonly { readonly value: Outcome; readonly label: string }[] => [
  { value: "done", label: "Tamamlandı" },
  { value: "parts", label: term("part.waiting") },
  { value: "skip", label: "Evde yoktu, yapılmadı" },
];

const TABS = [
  { id: "calendar", label: "Takvim" },
  { id: "return", label: "Saha dönüşü" },
] as const;

/** The time of a wall moment (`10:00`). */
const timeOf = (wall: string): string => wall.slice(11, 16);

/**
 * Saha formları (FormDialog): a technician's day on paper, the day list and each job's field
 * form, shown one after the other to print.
 */
const PrintDayDialog = ({
  technicians,
  onClose,
}: {
  readonly technicians: Day["technicians"];
  readonly onClose: () => void;
}): ReactElement => {
  const { call, term, printAll } = useService();
  const [technician, setTechnician] = useState<string | null>(
    technicians[0]?.id ?? null
  );
  const [day, setDay] = useState(todayIso);
  const [error, setError] = useState<string | null>(null);
  const [isWorking, setWorking] = useState(false);
  const word = term("resource");
  const submit = async (): Promise<void> => {
    if (technician === null) {
      setError(`Bir ${word.toLocaleLowerCase("tr-TR")} seçin.`);
      return;
    }
    setWorking(true);
    try {
      const { jobs } = await call<Day>("field.day", {
        day,
        resource: technician,
      });
      if (jobs.length === 0) {
        setError("Bu gün için planlı saha işi yok.");
        setWorking(false);
        return;
      }
      onClose();
      await printAll([
        { output: "day-list", record: technician, params: { day } },
        ...jobs.map((job) => ({
          output: "field-form",
          record: job.workOrder.id,
        })),
      ]);
    } catch (cause) {
      setError(sayError(cause));
      setWorking(false);
    }
  };
  return (
    <WriteFormDialog
      isWrite={false}
      isOpen
      onClose={onClose}
      title="Saha formlarını yazdır"
      submitLabel="Yazdır"
      onSubmit={submit}
      isSubmitting={isWorking}
      error={error}
      testId="print-day"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field label={word} isRequired>
            {(props) => (
              <Select<string>
                id={props.id}
                label={word}
                placeholder="Seçin"
                options={technicians.map((each) => ({
                  value: each.id,
                  label: each.name,
                }))}
                value={technician}
                onChange={setTechnician}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label="Gün" isRequired>
            {(props) => (
              <Input
                {...props}
                type="date"
                value={day}
                onChange={(event) => setDay(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

/**
 * Gün planı (ListPage, ux/service-and-work-order.md 1.2): Takvim, the technicians by day with the
 * field jobs (a job of the pool dropped on an hour is planned), and Saha dönüşü, a technician's
 * day written back in one go: each job done unless said otherwise, what was done and what was
 * collected.
 */
const DayPlanPage = ({
  tab: initial,
}: {
  readonly tab?: string;
}): ReactElement => {
  const { call, term, has, lower } = useService();
  const open = useOpen();
  const [tab, setTab] = usePageTab({ view: "day-plan" }, initial, "calendar");
  const [round, setRound] = useState(0);
  const [isPrinting, setPrinting] = useState(false);
  const [search, setSearch] = useTabState("search", "");
  const [day, setDay] = useState(todayIso);
  const [technician, setTechnician] = useState<string | null>(null);
  const [entries, setEntries] = useState<Readonly<Record<string, Entry>>>({});
  const [isSaving, setSaving] = useState(false);
  // The jobs with a measurement: it alone does not end a job, so the row says what is missing.
  const [measured, setMeasured] = useState<ReadonlySet<string>>(new Set());
  const onMeasured = useCallback(
    (id: string): void => setMeasured((current) => new Set(current).add(id)),
    []
  );
  const calendar = usePlanCalendar({
    flow: "field",
    round,
    onChanged: () => setRound((value) => value + 1),
  });
  // The whole day, read once; a technician's jobs are its part.
  const load = useLoad(() => call<Day>("field.day", { day }), [day, round]);
  const technicians = load.data?.technicians ?? [];
  // The technician chosen, else the first by name (as a call's "… çevir" offers them) with jobs
  // that day.
  const shown =
    technician ??
    technicians.find((each) =>
      (load.data?.jobs ?? []).some((job) => job.technician?.id === each.id)
    )?.id ??
    null;
  const jobs = (load.data?.jobs ?? []).filter(
    (job) =>
      (shown === null || job.technician?.id === shown) &&
      findsText(
        [job.workOrder.code, job.customer.name, job.address, job.device?.label],
        search
      )
  );
  const toReturn = jobs.filter(isToGo);
  const entryOf = (job: Job): Entry =>
    entries[job.workOrder.id] ?? {
      outcome: null,
      workDone: "",
      collected: null,
      next: dayAfter(day > todayIso() ? day : todayIso()),
    };
  const change = (job: Job, patch: Partial<Entry>): void =>
    setEntries((current) => ({
      ...current,
      // What was done or taken is typed of a job that was done.
      [job.workOrder.id]: {
        ...entryOf(job),
        ...patch,
        outcome: patch.outcome ?? entryOf(job).outcome ?? "done",
      },
    }));
  /** Measured, but nothing said of what was done: it stays open. */
  const isUnsaid = (job: Job): boolean =>
    isToGo(job) &&
    measured.has(job.workOrder.id) &&
    entryOf(job).outcome === null;
  const save = async (): Promise<void> => {
    // The day before is never written while the chosen one is being read.
    if (isSaving || load.isLoading) return;
    if (toReturn.length === 0) {
      toast.info("Bu günde dönüşü yazılacak iş yok.");
      return;
    }
    const said = toReturn.flatMap((job) => {
      const { outcome, ...entry } = entryOf(job);
      return outcome === null ? [] : [{ job, outcome, ...entry }];
    });
    const unsaid = toReturn.filter(isUnsaid);
    const tellUnsaid = (): void => {
      if (unsaid.length > 0)
        toast.info(
          `Ölçümü yazılan iş açık: ${unsaid.map((job) => job.workOrder.code).join(", ")}. Yapılan işi yazın ya da Tamamlandı'yı seçin.`
        );
    };
    if (said.length === 0) {
      if (unsaid.length > 0) tellUnsaid();
      else toast.info("Önce işin yanındaki Sonuç'u seçin.");
      return;
    }
    setSaving(true);
    try {
      const results = await call<
        readonly { workOrder: string; ok: boolean; message: string }[]
      >("field.return.save", {
        rows: said.map(({ job, outcome, workDone, collected, next }) => ({
          workOrder: job.workOrder.id,
          outcome,
          workDone,
          collected: collected ?? 0,
          method: "cash",
          ...(outcome === "skip" && next !== "" ? { next } : {}),
        })),
      });
      const failed = results.filter((result) => !result.ok);
      if (failed.length === 0) toast.success("Saha dönüşü kaydedildi.");
      else
        for (const result of failed) {
          const code = toReturn.find(
            (job) => job.workOrder.id === result.workOrder
          )?.workOrder.code;
          toast.error(`${code ?? ""}: ${result.message}`);
        }
      tellUnsaid();
      // What was typed for a job not written yet stays: one refused, one the search hides.
      const written = new Set(
        results.filter(({ ok }) => ok).map(({ workOrder }) => workOrder)
      );
      setEntries((current) =>
        Object.fromEntries(
          Object.entries(current).filter(([id]) => !written.has(id))
        )
      );
      setRound((value) => value + 1);
    } catch (cause) {
      toast.error(sayError(cause));
    }
    setSaving(false);
  };
  const word = term("resource");
  const current = tab === "calendar" ? calendar.plan : load;
  const counts: Readonly<Record<string, number | null | undefined>> = {
    calendar: calendar.plan.data?.items.length,
    return: load.data === null ? null : toReturn.length,
  };
  return (
    <>
      <ListPage
        title="Gün planı"
        primaryAction={
          tab === "calendar"
            ? {
                label: "Saha formlarını yazdır",
                onClick: () => setPrinting(true),
              }
            : {
                label: "Saha dönüşünü kaydet",
                onClick: () => save(),
              }
        }
        tabs={{
          items: TABS.map((each) => ({
            id: each.id,
            label: each.label,
            count: counts[each.id] ?? null,
          })),
          activeId: tab,
          onChange: (id) => {
            setSearch("");
            setTab(id);
          },
        }}
        search={{
          value: search,
          onChange: setSearch,
          placeholder: `${term("workOrder")} no, müşteri ya da adres`,
        }}
        isLoading={current.isLoading && current.data === null}
        error={current.error}
        onRetry={current.reload}
        isEmpty={tab === "return" ? jobs.length === 0 : false}
        isFiltered={search !== ""}
        onClearFilter={() => setSearch("")}
        empty={{
          title: "Bu gün için saha işi yok.",
          description: `${term("workOrder.plural")} ${word.toLocaleLowerCase("tr-TR")}e ve güne Takvim'de planlanır; dönüşü burada yazılır.`,
        }}
        // Saha dönüşü's technician and day stand at the title's right (the list is theirs).
        {...(tab === "return"
          ? {
              actions: (
                <div className="hd-service-filters">
                  <Select<string>
                    label={word}
                    placeholder="Hepsi"
                    options={technicians.map((each) => ({
                      value: each.id,
                      label: each.name,
                    }))}
                    value={shown}
                    onChange={(value) => {
                      setTechnician(value);
                      setEntries({});
                    }}
                    size="sm"
                  />
                  <Input
                    aria-label="Gün"
                    type="date"
                    value={day}
                    onChange={(event) => {
                      // A day left half typed is none: the list stays the last whole one's.
                      if (event.target.value === "") return;
                      setDay(event.target.value);
                      setEntries({});
                    }}
                    size="sm"
                  />
                </div>
              ),
            }
          : {})}
        testId="day-plan"
      >
        {tab === "calendar" ? (
          <CalendarBoard
            label="Saha planı"
            {...calendar.board}
            testId="day-plan-calendar"
          />
        ) : (
          <>
            <DataTable<Job>
              label="Saha dönüşü"
              rows={jobs}
              getRowKey={(row) => row.workOrder.id}
              columns={[
                {
                  key: "time",
                  label: "Saat",
                  render: (row) => timeOf(row.startsAt),
                },
                {
                  key: "order",
                  label: term("workOrder"),
                  isAlwaysVisible: true,
                  render: (row) => (
                    <Reference
                      text={row.workOrder.code}
                      onOpen={open("work-order", row.workOrder.id)}
                    />
                  ),
                },
                {
                  key: "customer",
                  label: "Müşteri",
                  render: (row) => (
                    <Reference
                      text={row.customer.name}
                      onOpen={open("customer", row.customer.id)}
                    />
                  ),
                },
                {
                  key: "outcome",
                  label: "Sonuç",
                  isAlwaysVisible: true,
                  render: (row) => {
                    if (!isToGo(row)) {
                      const status = workOrderStatus(
                        row.workOrder.status,
                        term,
                        "field"
                      );
                      return (
                        <StatusBadge tone={status.tone}>
                          {status.label}
                        </StatusBadge>
                      );
                    }
                    const { outcome, next } = entryOf(row);
                    return (
                      <div className="hd-service-stack">
                        <Select<Outcome>
                          label={`${row.workOrder.code} sonucu`}
                          placeholder="Seçin"
                          options={outcomesOf(term).map((each) => ({
                            value: each.value,
                            label: each.label,
                          }))}
                          value={outcome}
                          onChange={(value) => {
                            if (value !== null) change(row, { outcome: value });
                          }}
                          size="sm"
                        />
                        {outcome === "skip" ? (
                          <Field label="Yeniden gidilecek gün">
                            {(props) => (
                              <DateField
                                {...props}
                                min={todayIso()}
                                value={next}
                                onChange={(event) =>
                                  change(row, { next: event.target.value })
                                }
                              />
                            )}
                          </Field>
                        ) : null}
                      </div>
                    );
                  },
                },
                {
                  key: "work",
                  isWrapped: true,
                  // Narrow where the row's buttons need the room at 1280; it takes what is left.
                  className: "hd-service-note",
                  label: "Yapılan işler",
                  render: (row) =>
                    isToGo(row) ? (
                      <>
                        <Input
                          aria-label={`${row.workOrder.code} yapılan işler`}
                          value={entryOf(row).workDone}
                          onChange={(event) =>
                            change(row, { workDone: event.target.value })
                          }
                          size="sm"
                        />
                        {isUnsaid(row) ? (
                          <p className="hd-service-line__note">
                            Ölçüm yazıldı, iş açık. Yapılan işi yazın ya da
                            Tamamlandı&apos;yı seçin.
                          </p>
                        ) : null}
                      </>
                    ) : (
                      row.workDone || "–"
                    ),
                },
                {
                  key: "collected",
                  label: "Tahsil edilen (nakit)",
                  render: (row) =>
                    isToGo(row) ? (
                      <MoneyInput
                        minorDigits={2}
                        currency="TL"
                        aria-label={`${row.workOrder.code} tahsil edilen`}
                        value={entryOf(row).collected}
                        onChange={(value) => change(row, { collected: value })}
                        size="sm"
                      />
                    ) : (
                      amountText(row.collected) || "–"
                    ),
                },
                // A job's measurement form and its parts, on its row (the `measurements` module).
                ...(has("measurements")
                  ? [
                      {
                        key: "extras",
                        label: `Ölçüm ve ${lower("part")}`,
                        isPrintHidden: true,
                        render: (row: Job) =>
                          isToGo(row) ? (
                            <FieldReturnExtras
                              workOrder={row.workOrder.id}
                              onMeasured={onMeasured}
                            />
                          ) : (
                            "–"
                          ),
                      },
                    ]
                  : []),
              ]}
            />
          </>
        )}
      </ListPage>
      {isPrinting ? (
        <PrintDayDialog
          technicians={technicians}
          onClose={() => setPrinting(false)}
        />
      ) : null}
    </>
  );
};

export { DayPlanPage };
