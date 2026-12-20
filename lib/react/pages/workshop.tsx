import {
  CalendarBoard,
  ListPage,
  useNavigation,
} from "@handijitcom/app-kit/react";
import { appointmentStatus } from "@handijitcom/engine-service-and-work-order";
import { DataTable, formatDateTime, StatusBadge, toast } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { sayError, useLoad, useService } from "../kit";
import type { Page } from "../kit";
import { MessageButton, MessageDialog, momentValues } from "../messages";
import type { MessageRecipient } from "../messages";
import { ServiceRecordDialog } from "../record-dialog";
import type { ServiceRoute } from "../routes";
import { usePlanCalendar } from "./plan-calendar";
import {
  boardCards,
  useWorkOrderBoard,
  WorkOrderBoard,
} from "./work-order-board";

type Appointment = {
  readonly id: string;
  readonly version: number;
  readonly title: string | null;
  readonly starts_at: string;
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
  const board = useWorkOrderBoard(round);
  const calendar = usePlanCalendar({
    isShown: tab === "calendar",
    round,
    onChanged: () => setRound((value) => value + 1),
    onAppointmentOpen: openAppointment,
  });
  const plan = calendar.plan;
  const appointments = useLoad(
    () =>
      call<Page<Appointment>>("planning.appointment:list", {
        ...(search === "" ? {} : { search }),
        limit: 200,
      }),
    [search, round]
  );
  const cards = boardCards(board.data, search);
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
          <WorkOrderBoard
            board={board.data}
            cards={cards}
            label="Atölye panosu"
            testId="workshop-board"
          />
        ) : tab === "calendar" ? (
          <CalendarBoard
            label="Atölye planı"
            {...calendar.board}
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
