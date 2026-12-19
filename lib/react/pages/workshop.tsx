import {
  CalendarBoard,
  KanbanBoard,
  ListPage,
  useNavigation,
} from "@handijitcom/app-kit/react";
import { calendarDays } from "@handijitcom/app-kit";
import { appointmentStatus } from "@handijitcom/engine-service-and-work-order";
import { DataTable, formatDateTime, StatusBadge, toast } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { sayError, todayIso, useLoad, useService } from "../kit";
import type { Page } from "../kit";
import { ServiceRecordDialog } from "../record-dialog";
import type { ServiceRoute } from "../routes";

type Card = {
  readonly id: string;
  readonly version: number;
  readonly code: string;
  readonly account: string;
  readonly object: string | null;
  readonly minutes: number;
  readonly column: string;
};

type Board = {
  readonly resources: readonly { readonly id: string; readonly name: string }[];
  readonly items: readonly {
    readonly ownerId: string;
    /** What holds the time: a work order's plan entry or an appointment. */
    readonly ownerType: string;
    readonly workOrder: string | null;
    readonly resourceId: string;
    readonly startsAt: string;
    readonly endsAt: string;
    readonly title: string | null;
  }[];
  readonly pool: readonly Card[];
};

type Appointment = {
  readonly id: string;
  readonly version: number;
  readonly title: string | null;
  readonly starts_at: string;
  readonly status: string;
};

/** An appointment's record as its dialog edits it. */
type AppointmentRow = Readonly<Record<string, unknown>> & {
  readonly id: string;
  readonly version: number;
  readonly title?: string | null;
};

/** domain-scheduling's holding of an appointment on the plan. */
const APPOINTMENT_HOLDING = "scheduling.appointment";

const APPOINTMENT_FIELDS = [
  "starts_at",
  "ends_at",
  // An appointment books an usta (domain-scheduling refuses one without a resource).
  "resources",
  "account",
  "title",
  "note",
] as const;

/** Minutes between two wall-clock times. */
const minutesOf = (start: string, end: string): number =>
  Math.max(
    1,
    Math.round((Date.parse(`${end}Z`) - Date.parse(`${start}Z`)) / 60_000)
  );

/** How long a card has stood in its column. */
const waited = (minutes: number): string =>
  minutes < 60
    ? `${String(minutes)} dk`
    : minutes < 24 * 60
      ? `${String(Math.floor(minutes / 60))} sa`
      : `${String(Math.floor(minutes / (24 * 60)))} gün`;

const TABS = [
  { id: "board", label: "Pano" },
  { id: "calendar", label: "Takvim" },
  { id: "appointments", label: "Randevular" },
] as const;

/**
 * Atölye (ListPage with views): Pano (the open jobs by stage, a card opens its work order),
 * Takvim (the ustas by day; an unplanned job dropped on an hour is planned there) and
 * Randevular; the page's action books an appointment.
 */
const WorkshopPage = ({
  tab: initial,
}: {
  readonly tab?: string;
}): ReactElement => {
  const { call, term, lower } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const [tab, setTab] = useState(initial ?? "board");
  const [search, setSearch] = useState("");
  const [date, setDate] = useState(todayIso);
  const [view, setView] = useState<"day" | "week" | "month">("day");
  const [isBooking, setBooking] = useState(false);
  const [opened, setOpened] = useState<AppointmentRow | null>(null);
  const [round, setRound] = useState(0);
  // An appointment opens in its own dialog (its day, hour, usta and note), never as a work order.
  const openAppointment = (id: string): void => {
    call<AppointmentRow>("planning.appointment:get", id).then(
      setOpened,
      (cause: unknown) => toast.error(sayError(cause))
    );
  };
  const board = useLoad(
    () =>
      call<{ columns: { key: string; label: string }[]; cards: Card[] }>(
        "planning.workshopBoard",
        {
          by: "status",
        }
      ),
    [round]
  );
  // The plan of every day the calendar shows (a week's seven, a month's grid), so a job moved to
  // the next day stays in view (G9).
  const days = calendarDays(view, date, todayIso());
  const from = days[0]?.date ?? date;
  const to = days.at(-1)?.date ?? date;
  const plan = useLoad(
    () =>
      tab === "calendar"
        ? call<Board>("planning.board", { from, to })
        : Promise.resolve(null),
    [tab, from, to, round]
  );
  const appointments = useLoad(
    () =>
      call<Page<Appointment>>("planning.appointment:list", {
        ...(search === "" ? {} : { search }),
        limit: 200,
      }),
    [search, round]
  );
  const assign = async (
    workOrder: string,
    slot: { start: string; end: string; resourceId?: string }
  ) => {
    try {
      await call("planning.assign", {
        workOrder,
        resources: slot.resourceId === undefined ? [] : [slot.resourceId],
        startsAt: slot.start,
        durationMin: minutesOf(slot.start, slot.end),
      });
      toast.success("Planlandı.");
    } catch (error) {
      toast.error(sayError(error));
    }
    setRound((value) => value + 1);
  };
  const query = search.trim().toLocaleLowerCase("tr-TR");
  const cards = (board.data?.cards ?? []).filter(
    (card) =>
      query === "" ||
      [card.code, card.account, card.object ?? ""].some((text) =>
        text.toLocaleLowerCase("tr-TR").includes(query)
      )
  );
  const counts: Readonly<Record<string, number>> = {
    board: board.data?.cards.length ?? 0,
    calendar: plan.data?.items.length ?? 0,
    appointments: appointments.data?.total ?? 0,
  };
  const current =
    tab === "board" ? board : tab === "calendar" ? plan : appointments;
  const isEmpty =
    tab === "board"
      ? cards.length === 0
      : tab === "appointments"
        ? (appointments.data?.rows.length ?? 0) === 0
        : false;
  return (
    <>
      <ListPage
        title="Atölye"
        primaryAction={{
          label: "Yeni randevu",
          onClick: () => setBooking(true),
        }}
        tabs={{
          items: TABS.map((each) => ({
            id: each.id,
            label: each.label,
            count: counts[each.id] ?? 0,
          })),
          activeId: tab,
          onChange: (id) => {
            setTab(id);
            navigation.replace({ view: "workshop", tab: id });
          },
        }}
        search={{
          value: search,
          onChange: setSearch,
          placeholder: `${term("workOrder")} no, müşteri ya da ${lower("object")}`,
        }}
        isLoading={current.isLoading && current.data === null}
        error={current.error}
        onRetry={current.reload}
        isEmpty={isEmpty}
        isFiltered={search !== ""}
        onClearFilter={() => setSearch("")}
        empty={
          tab === "appointments"
            ? {
                title: "Randevu yok.",
                description: "Yeni randevu ile müşteriye gün ve saat verin.",
                action: {
                  label: "Yeni randevu",
                  onClick: () => setBooking(true),
                },
              }
            : {
                title: `Atölyede açık ${lower("workOrder")} yok.`,
                description: `Açık ${lower("workOrder.plural")} aşamalarına göre burada dizilir.`,
              }
        }
        testId="workshop"
      >
        {tab === "board" ? (
          <KanbanBoard
            label="Atölye panosu"
            columns={(board.data?.columns ?? []).map((column) => ({
              id: column.key,
              title: column.label,
              emptyText: "Bu aşamada iş yok",
            }))}
            cards={cards.map((card) => ({
              id: card.id,
              columnId: card.column,
              title: card.code,
              subtitle: [card.object, card.account].filter(Boolean).join(" · "),
              meta: `${waited(card.minutes)} bu aşamada`,
            }))}
            onOpen={(id) => navigation.navigate({ view: "work-order", id })}
            testId="workshop-board"
          />
        ) : tab === "calendar" ? (
          <CalendarBoard
            label="Atölye planı"
            // Hour slots (ux/oto-servis.md 1.6): a job is planned in whole hours.
            slotMinutes={60}
            view={view}
            onViewChange={setView}
            date={date}
            onDateChange={setDate}
            today={todayIso()}
            resources={(plan.data?.resources ?? []).map((resource) => ({
              id: resource.id,
              label: resource.name,
            }))}
            events={(plan.data?.items ?? []).map((item) => ({
              id: item.workOrder ?? item.ownerId,
              title: item.title ?? "",
              start: item.startsAt,
              end: item.endsAt,
              resourceId: item.resourceId,
              isLocked: item.workOrder === null,
            }))}
            pool={(plan.data?.pool ?? []).map((card) => ({
              id: card.id,
              title: card.code,
              detail: card.account,
            }))}
            onPoolDrop={(id, slot) => void assign(id, slot)}
            onEventChange={(change) => void assign(change.id, change)}
            onEventOpen={(id) => {
              const item = plan.data?.items.find(
                (each) => (each.workOrder ?? each.ownerId) === id
              );
              if (item?.workOrder != null)
                navigation.navigate({ view: "work-order", id });
              else if (item?.ownerType === APPOINTMENT_HOLDING)
                openAppointment(id);
            }}
            testId="workshop-calendar"
          />
        ) : (
          <DataTable<Appointment>
            label="Randevular"
            rows={appointments.data?.rows ?? []}
            getRowKey={(row) => row.id}
            onRowActivate={(row) => openAppointment(row.id)}
            columns={[
              {
                key: "when",
                label: "Gün ve saat",
                isAlwaysVisible: true,
                render: (row) => formatDateTime(row.starts_at),
              },
              {
                key: "title",
                label: "Konu",
                render: (row) => row.title ?? "–",
              },
              {
                key: "status",
                label: "Durum",
                render: (row) => {
                  const status = appointmentStatus(row.status);
                  return (
                    <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
                  );
                },
              },
            ]}
          />
        )}
      </ListPage>
      {opened === null ? null : (
        <ServiceRecordDialog
          record="appointment"
          fields={APPOINTMENT_FIELDS}
          row={opened}
          title={opened.title ?? "Randevu"}
          submitLabel="Kaydet"
          onClose={() => setOpened(null)}
          onSaved={() => {
            setOpened(null);
            setRound((value) => value + 1);
          }}
        />
      )}
      {isBooking ? (
        <ServiceRecordDialog
          record="appointment"
          fields={APPOINTMENT_FIELDS}
          title="Yeni randevu"
          submitLabel="Randevu ver"
          onClose={() => setBooking(false)}
          onSaved={() => {
            setBooking(false);
            setTab("appointments");
            setRound((value) => value + 1);
          }}
        />
      ) : null}
    </>
  );
};

export { WorkshopPage };
