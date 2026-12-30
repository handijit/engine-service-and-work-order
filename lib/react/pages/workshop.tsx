import {
  CalendarBoard,
  ListPage,
  useNavigation,
  useTabState,
} from "@handijitcom/app-kit/react";
import {
  appointmentStatus,
  findsText,
} from "@handijitcom/engine-service-and-work-order";
import {
  ConfirmDialog,
  DataTable,
  formatPhone,
  StatusBadge,
  toast,
} from "@handijitcom/ui";
import { dateCell, textCell } from "@handijitcom/ui/table-cells";
import type { ReactElement } from "react";
import { useState } from "react";

import {
  minutesBetween,
  Reference,
  sayError,
  useCellSave,
  useOpen,
  useRows,
  usePageTab,
  useService,
  wallText,
} from "../kit";
import type { Page } from "../kit";
import { ListFilter } from "../list-filter";
import { MessageButton, MessageDialog, momentValues } from "../messages";
import type { MessageRecipient } from "../messages";
import type { ServiceRoute } from "../routes";
import { RowActions } from "../row-parts";
import { AppointmentDialog } from "./appointment-dialog";
import type { AppointmentStart } from "./appointment-dialog";
import { usePlanCalendar } from "./plan-calendar";

type Appointment = {
  readonly id: string;
  readonly version: number;
  readonly title: string | null;
  readonly starts_at: string;
  readonly ends_at: string;
  readonly status: string;
  /** The customer the appointment is given to, or null. */
  readonly account: string | null;
  readonly object: string | null;
  readonly resources: readonly string[];
  readonly note: string | null;
  readonly customer: string;
  readonly phone: string;
  readonly plate: string;
  readonly resourceNames: string;
};

/** An appointment as its dialog starts with it. */
const startOf = (row: Appointment): AppointmentStart => ({
  id: row.id,
  version: row.version,
  startsAt: row.starts_at,
  minutes: minutesBetween(row.starts_at, row.ends_at),
  resource: row.resources[0] ?? null,
  whose:
    row.object !== null
      ? {
          kind: "object",
          id: row.object,
          account: row.account,
          label: row.plate,
        }
      : row.account !== null
        ? { kind: "customer", id: row.account, label: row.customer }
        : null,
  title: row.title ?? "",
  note: row.note ?? "",
});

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
  const { ask, call, term } = useService();
  const openRecord = useOpen();
  const navigation = useNavigation<ServiceRoute>();
  const [tab, setTab] = usePageTab({ view: "workshop" }, initial, "calendar");
  const [search, setSearch] = useTabState("search", "");
  const [booking, setBooking] = useState<AppointmentStart | null>(null);
  const [removing, setRemoving] = useState<Appointment | null>(null);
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
    call<Page<Appointment>>("planning.appointments", { id }).then(
      ({ rows: [row] }) => {
        if (row !== undefined) setBooking(startOf(row));
      },
      (cause: unknown) => toast.error(sayError(cause))
    );
  };
  const calendar = usePlanCalendar({
    round,
    onChanged: () => setRound((value) => value + 1),
    onAppointmentOpen: openAppointment,
    onSlot: (slot) => setBooking(slot),
  });
  const plan = calendar.plan;
  const appointments = useRows<Appointment>(
    "planning.appointments",
    { search, ...(isToday ? { today: true } : {}) },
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
  const move = async (
    row: Appointment,
    startsAt: string
  ): Promise<string | null> => {
    try {
      await ask("planning.appointment.move", { id: row.id, startsAt });
      return null;
    } catch (cause) {
      return sayError(cause);
    } finally {
      setRound((value) => value + 1);
    }
  };
  const remove = async (row: Appointment): Promise<void> => {
    try {
      await call("planning.appointment:remove", {
        id: row.id,
        version: row.version,
      });
      toast.success("Randevu silindi.");
    } catch (cause) {
      toast.error(sayError(cause));
    }
    setRemoving(null);
    setRound((value) => value + 1);
  };
  return (
    <>
      <ListPage
        title="Atölye"
        primaryAction={{
          label: "Yeni randevu",
          onClick: () => setBooking({}),
        }}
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
          action: { label: "Yeni randevu", onClick: () => setBooking({}) },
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
                  key: "customer",
                  label: term("account"),
                  render: (row) =>
                    row.account === null ? (
                      "–"
                    ) : (
                      <Reference
                        text={row.customer}
                        onOpen={openRecord("customer", row.account)}
                      />
                    ),
                },
                {
                  key: "object",
                  label: term("object"),
                  className: "hd-service-nowrap",
                  render: (row) =>
                    row.plate === "" ? (
                      "–"
                    ) : (
                      <Reference
                        text={row.plate}
                        onOpen={openRecord("object", row.object)}
                      />
                    ),
                },
                {
                  key: "phone",
                  label: "Telefon",
                  className: "hd-service-nowrap",
                  render: (row) =>
                    row.phone === "" ? "–" : formatPhone(row.phone),
                },
                {
                  key: "title",
                  label: "Ne için",
                  render: (row) => row.title,
                  edit: textCell({
                    placeholder: "Ne için geleceğini yazın",
                    value: (row) => row.title ?? "",
                    canEdit: (row) => row.status === "booked",
                    onSave: (row, title) => save(row, { title: title || null }),
                  }),
                },
                {
                  key: "resource",
                  label: term("resource"),
                  render: (row) => row.resourceNames || "Seçilmedi",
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
                  key: "actions",
                  srLabel: "İşlemler",
                  isPrintHidden: true,
                  render: (row) => (
                    <div className="hd-service-actions hd-service-nowrap">
                      {row.account === null ? null : (
                        <MessageButton onClick={() => write(row)} />
                      )}
                      <RowActions
                        of={row.customer || (row.title ?? "Randevu")}
                        actions={[]}
                        more={[
                          {
                            label: "Düzelt",
                            onPress: () => setBooking(startOf(row)),
                          },
                          { label: "Sil", onPress: () => setRemoving(row) },
                        ]}
                      />
                    </div>
                  ),
                },
              ]}
            />
          </>
        )}
      </ListPage>
      {writing === null ? null : (
        <MessageDialog
          recipient={writing.recipient}
          asks={(["appointment", "appointmentReminder"] as const).map(
            (kind) => ({ kind, values: momentValues(writing.startsAt) })
          )}
          onClose={() => setWriting(null)}
        />
      )}
      {booking === null ? null : (
        <AppointmentDialog
          start={booking}
          title={booking.id === undefined ? "Yeni randevu" : "Randevuyu düzelt"}
          submitLabel={booking.id === undefined ? "Randevu ver" : "Kaydet"}
          onClose={() => setBooking(null)}
          onSaved={() => {
            setBooking(null);
            setRound((value) => value + 1);
          }}
        />
      )}
      {removing === null ? null : (
        <ConfirmDialog
          isOpen
          variant="destructive"
          title="Randevu silinsin mi?"
          description={`${wallText(removing.starts_at)} ${removing.customer}`.trim()}
          confirmLabel="Sil"
          onConfirm={() => remove(removing)}
          onClose={() => setRemoving(null)}
        />
      )}
    </>
  );
};

export { WorkshopPage };
