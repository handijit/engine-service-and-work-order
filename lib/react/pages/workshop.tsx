import {
  CalendarBoard,
  ListPage,
  useNavigation,
} from "@handijitcom/app-kit/react";
import {
  appointmentStatus,
  findsText,
} from "@handijitcom/engine-service-and-work-order";
import { DataTable, StatusBadge, toast } from "@handijitcom/ui";
import { dateCell, textCell } from "@handijitcom/ui/table-cells";
import type { ReactElement } from "react";
import { useState } from "react";

import { sayError, useCellSave, useRows, useService, wallText } from "../kit";
import { ListFilter } from "../list-filter";
import { MessageButton, MessageDialog, momentValues } from "../messages";
import type { MessageRecipient } from "../messages";
import { ServiceRecordDialog } from "../record-dialog";
import type { ServiceRoute } from "../routes";
import { usePlanCalendar } from "./plan-calendar";

/** A wall time (`2027-01-05T09:30`) moved by minutes. */
const minutesOf = (time: string): number => Date.parse(`${time}Z`) / 60_000;
const movedBy = (time: string, minutes: number): string =>
  new Date((minutesOf(time) + minutes) * 60_000).toISOString().slice(0, 16);

type Appointment = {
  readonly id: string;
  readonly version: number;
  readonly title: string | null;
  readonly starts_at: string;
  readonly ends_at: string;
  readonly status: string;
  /** The customer the appointment is given to, or null. */
  readonly account: string | null;
};

/** An appointment's record as its dialog edits it. */
type AppointmentRow = Readonly<Record<string, unknown>> & {
  readonly id: string;
  readonly version: number;
  readonly title?: string | null;
};

const APPOINTMENT_FIELDS = [
  "starts_at",
  "ends_at",
  // An appointment books an usta (domain-scheduling refuses one without a resource).
  "resources",
  "account",
  "title",
  "note",
] as const;

const TABS = [
  { id: "calendar", label: "Takvim" },
  { id: "appointments", label: "Randevular" },
] as const;

/**
 * Atölye (ListPage with views): Takvim (the ustas by day; an unplanned job dropped on an hour is
 * planned there) and Randevular; the page's action books an appointment.
 */
const WorkshopPage = ({
  tab: initial,
  isToday = false,
}: {
  readonly tab?: string;
  /** Today's appointments only, until the filter is taken off. */
  readonly isToday?: boolean;
}): ReactElement => {
  const { call } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const [tab, setTab] = useState(initial ?? "calendar");
  const [search, setSearch] = useState("");
  const [isBooking, setBooking] = useState(false);
  const [opened, setOpened] = useState<AppointmentRow | null>(null);
  const [round, setRound] = useState(0);
  // An appointment's confirmation and reminder (WhatsApp'ı metinle aç, ORTAK §13).
  const [writing, setWriting] = useState<{
    readonly recipient: MessageRecipient;
    readonly startsAt: string;
  } | null>(null);
  const write = (row: Appointment): void => {
    call<MessageRecipient>("messaging.recipient", {
      account: row.account,
    }).then(
      (recipient) => setWriting({ recipient, startsAt: row.starts_at }),
      (cause: unknown) => toast.error(sayError(cause))
    );
  };
  // An appointment opens in its own dialog (its day, hour, usta and note), never as a work order.
  const openAppointment = (id: string): void => {
    call<AppointmentRow>("planning.appointment:get", id).then(
      setOpened,
      (cause: unknown) => toast.error(sayError(cause))
    );
  };
  const calendar = usePlanCalendar({
    round,
    onChanged: () => setRound((value) => value + 1),
    onAppointmentOpen: openAppointment,
  });
  const plan = calendar.plan;
  const appointments = useRows<Appointment>(
    "planning.appointment:list",
    { search, ...(isToday ? { filters: { today: true } } : {}) },
    [round]
  );
  const counts: Readonly<Record<string, number | null | undefined>> = {
    calendar: plan.data?.items.length,
    appointments: appointments.data?.total,
  };
  const current = tab === "calendar" ? plan : appointments;
  const showAll = (): void => navigation.replace({ view: "workshop", tab });
  const save = useCellSave("planning.appointment", () =>
    setRound((value) => value + 1)
  );
  /** An appointment moved to another time keeps how long it takes. */
  const move = (row: Appointment, startsAt: string): Promise<string | null> => {
    const minutes = minutesOf(startsAt) - minutesOf(row.starts_at);
    return save(row, {
      starts_at: startsAt,
      ends_at: movedBy(row.ends_at, minutes),
    });
  };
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
            count: counts[each.id] ?? null,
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
          placeholder: "Müşteri, iş ya da konu",
        }}
        isLoading={current.isLoading && current.data === null}
        {...("foot" in current ? current.foot : {})}
        error={current.error}
        onRetry={current.reload}
        isEmpty={tab === "appointments" && appointments.rows.length === 0}
        isFiltered={search !== "" || isToday}
        onClearFilter={() => {
          setSearch("");
          if (isToday) showAll();
        }}
        empty={{
          title: "Randevu yok.",
          description: "Yeni randevu ile müşteriye gün ve saat verin.",
          action: { label: "Yeni randevu", onClick: () => setBooking(true) },
        }}
        testId="workshop"
      >
        {tab === "calendar" ? (
          <CalendarBoard
            label="Atölye planı"
            {...calendar.board}
            events={calendar.board.events.filter((event) =>
              findsText([event.title], search)
            )}
            testId="workshop-calendar"
          />
        ) : (
          <>
            {isToday ? (
              <ListFilter group="Gün" label="Bugün" onRemove={showAll} />
            ) : null}
            <DataTable<Appointment>
              label="Randevular"
              rows={appointments.rows}
              getRowKey={(row) => row.id}
              onRowActivate={(row) => openAppointment(row.id)}
              columns={[
                {
                  key: "when",
                  label: "Gün ve saat",
                  className: "hd-service-nowrap",
                  isAlwaysVisible: true,
                  render: (row) => wallText(row.starts_at),
                  edit: dateCell({
                    type: "datetime-local",
                    value: (row) => row.starts_at.slice(0, 16),
                    canEdit: (row) => row.status === "booked",
                    onSave: (row, startsAt) =>
                      startsAt === null
                        ? "Gün ve saati yazın."
                        : move(row, startsAt),
                  }),
                },
                {
                  key: "title",
                  label: "Konu",
                  render: (row) => row.title,
                  edit: textCell({
                    placeholder: "Konu yazın",
                    value: (row) => row.title ?? "",
                    canEdit: (row) => row.status === "booked",
                    onSave: (row, title) => save(row, { title: title || null }),
                  }),
                },
                {
                  key: "status",
                  label: "Durum",
                  render: (row) => {
                    const status = appointmentStatus(row.status);
                    return (
                      <StatusBadge tone={status.tone}>
                        {status.label}
                      </StatusBadge>
                    );
                  },
                },
                {
                  key: "message",
                  label: "Mesaj",
                  isPrintHidden: true,
                  render: (row) =>
                    row.account === null ? (
                      "–"
                    ) : (
                      <MessageButton onClick={() => write(row)} />
                    ),
                },
              ]}
            />
          </>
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
      {writing === null ? null : (
        <MessageDialog
          recipient={writing.recipient}
          asks={(["appointment", "appointmentReminder"] as const).map(
            (kind) => ({ kind, values: momentValues(writing.startsAt) })
          )}
          onClose={() => setWriting(null)}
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
