import {
  ListPage,
  WriteFormDialog,
  WriteButton,
} from "@handijitcom/app-kit/react";
import {
  Button,
  DataTable,
  DateField,
  Field,
  formatDate,
  formatDateTime,
  formatPhone,
  FormGrid,
  FormGridItem,
  ReadOnlyValue,
  StatusBadge,
  toast,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import { textCell } from "@handijitcom/ui/table-cells";
import type { ReactElement } from "react";
import { useEffect, useState } from "react";

import {
  readSetting,
  sayError,
  todayIso,
  useLoad,
  useOpen,
  usePhoneSave,
  useService,
  WholeNumberInput,
} from "../kit";
import type { Page } from "../kit";
import { MessageButton, MessageDialog, objectValues } from "../messages";
import { ServiceRecordDialog } from "../record-dialog";

/** A row of Bakımı gelenler (`maintenance.due`). */
type DueRow = {
  /** The vehicle's plan; null for a work an earlier version deferred to this day. */
  readonly plan: string | null;
  /** That work's reminder; null for a plan. */
  readonly recall: { readonly id: string; readonly version: number } | null;
  readonly work: string;
  readonly object: string | null;
  readonly plate: string;
  readonly vehicle: string;
  readonly account: string;
  readonly customer: string;
  readonly phone: string | null;
  readonly dueOn: string;
  readonly nextOn: string | null;
  readonly nextKm: number | null;
  readonly forecastOn: string | null;
  readonly currentKm: number | null;
  readonly dailyKm: number | null;
  readonly lastDoneOn: string | null;
  readonly isOverdue: boolean;
  readonly calledAt: string | null;
  readonly isBooked: boolean;
};

/** A vehicle's maintenance interval and where it stands (`maintenance.interval.get`). */
type Interval = {
  readonly plan: string | null;
  readonly months: number;
  readonly km: number;
  readonly nextOn: string | null;
  readonly nextKm: number | null;
  readonly forecastOn: string | null;
  readonly dueOn: string | null;
  readonly dailyKm: number | null;
  readonly lastDoneOn: string | null;
  readonly lastDoneKm: number | null;
};

/** A printable label document (`maintenance.card.render`). */
type Card = {
  readonly title: string;
  readonly html: string;
  readonly widthMm: number;
  readonly heightMm: number;
};

/** What the row's call or booking is written on. */
const subjectOf = (row: DueRow) =>
  row.recall === null ? { plan: row.plan } : { recall: row.recall.id };

/** Kilometres as people write them: "94.250 km". */
const kmText = (km: number | null): string =>
  km === null ? "–" : `${km.toLocaleString("tr-TR")} km`;

/** A day seven days on (Ertele's suggestion). */
const weekLater = (): string => {
  const day = new Date(`${todayIso()}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + 7);
  return day.toISOString().slice(0, 10);
};

/** Bakım kartı yazdır: the vehicle's maintenance card in the document preview. */
const usePrintCard = (): ((object: string) => Promise<boolean>) => {
  const { call, show } = useService();
  return async (object) => {
    try {
      show(await call<Card>("maintenance.card.render", { object }));
      return true;
    } catch (cause) {
      toast.error(sayError(cause));
      return false;
    }
  };
};

/**
 * Whether a work type is a periodic maintenance (setting `maintenance.workTypes`, the sector's):
 * its job, delivered, offers the maintenance card.
 */
const useIsMaintenanceType = (typeId: string | null): boolean => {
  const { call } = useService();
  const [codes, setCodes] = useState<ReadonlyMap<string, string>>(new Map());
  const [wanted, setWanted] = useState<readonly string[]>([]);
  useEffect(() => {
    void readSetting<string[]>(call, "maintenance.workTypes").then(
      (value) => setWanted(value ?? []),
      () => setWanted([])
    );
    void call<Page<{ id: string; code: string }>>("workorder.type:list", {
      limit: 200,
    }).then(
      (page) => setCodes(new Map(page.rows.map((row) => [row.id, row.code]))),
      () => setCodes(new Map())
    );
  }, [call]);
  return typeId !== null && wanted.includes(codes.get(typeId) ?? "");
};

/**
 * Bakımı gelenler (ux/oto-servis.md 1.8): the vehicles whose maintenance falls within 30 days
 * by its day or by the kilometres the visits' readings estimate, or is overdue; the customer's
 * phone on the row; "Randevu ver", "Aradım" (logged) and "Ertele". A vehicle leaves the list when
 * its periodic maintenance job is delivered. A work an earlier version deferred is among them from
 * its day on: called and booked the same way, it goes with "Listeden kaldır" or the vehicle's job.
 */
const MaintenancePage = (): ReactElement => {
  const { call } = useService();
  const open = useOpen();
  const [search, setSearch] = useState("");
  const [round, setRound] = useState(0);
  const [postponing, setPostponing] = useState<DueRow | null>(null);
  const [booking, setBooking] = useState<DueRow | null>(null);
  // The row's "Bakım zamanı" message (WhatsApp'ı metinle aç, ORTAK §13).
  const [writing, setWriting] = useState<DueRow | null>(null);
  // Every vehicle gets its plan first (a write: refused in the read-only mode, the list still reads).
  useEffect(() => {
    void call("maintenance.plans.ensure", {}).then(
      () => setRound((value) => value + 1),
      () => undefined
    );
  }, [call]);
  const due = useLoad(
    () =>
      call<{ rows: DueRow[]; total: number }>("maintenance.due", {
        ...(search === "" ? {} : { search }),
      }),
    [search, round]
  );
  const savePhone = usePhoneSave(due.reload);
  const called = async (row: DueRow): Promise<void> => {
    try {
      await call("maintenance.called", subjectOf(row));
      toast.success(`${row.customer} arandı olarak kaydedildi.`);
    } catch (cause) {
      toast.error(sayError(cause));
    }
    setRound((value) => value + 1);
  };
  const dismiss = async ({ work, recall }: DueRow): Promise<void> => {
    try {
      await call("recall.recall:save", { ...recall, status: "dismissed" });
      toast.success(`${work} listeden kaldırıldı.`);
    } catch (cause) {
      toast.error(sayError(cause));
    }
    setRound((value) => value + 1);
  };
  const rows = due.data?.rows ?? [];
  const hasDeferred = rows.some((row) => row.recall !== null);
  return (
    <>
      <ListPage
        title="Bakımı gelenler"
        search={{
          value: search,
          onChange: setSearch,
          placeholder: "Plaka, müşteri ya da telefon",
        }}
        isLoading={due.isLoading && due.data === null}
        error={due.error}
        onRetry={due.reload}
        isEmpty={rows.length === 0}
        isFiltered={search !== ""}
        onClearFilter={() => setSearch("")}
        empty={{
          title: "Bakımı gelen araç yok.",
          description:
            "Bakım günü 30 gün içinde gelen ya da geçen araçlar burada listelenir.",
        }}
        testId="maintenance"
      >
        <DataTable<DueRow>
          label="Bakımı gelenler"
          rows={rows}
          getRowKey={(row) => row.recall?.id ?? (row.plan as string)}
          onRowActivate={(row) =>
            (row.object === null
              ? open("customer", row.account)
              : open("object", row.object))?.()
          }
          columns={[
            {
              key: "plate",
              label: "Araç",
              isAlwaysVisible: true,
              render: (row) =>
                row.object === null ? (
                  "–"
                ) : (
                  <span className="hd-service-vehicle">
                    <strong>{row.plate}</strong>
                    {row.vehicle === "" ? null : <span>{row.vehicle}</span>}
                  </span>
                ),
            },
            ...(hasDeferred
              ? [
                  {
                    key: "work",
                    label: "İş",
                    render: (row: DueRow) => row.work,
                  },
                ]
              : []),
            {
              key: "customer",
              label: "Müşteri",
              render: (row) => row.customer,
            },
            {
              key: "phone",
              label: "Telefon",
              render: (row) =>
                row.phone === null ? null : formatPhone(row.phone),
              edit: textCell({
                type: "tel",
                placeholder: "Telefon ekleyin",
                value: (row) => row.phone ?? "",
                onSave: (row, phone) =>
                  savePhone(row.account, row.phone, phone),
              }),
            },
            {
              key: "message",
              label: "Mesaj",
              isPrintHidden: true,
              render: (row) =>
                row.phone === null || row.recall !== null ? (
                  "–"
                ) : (
                  <MessageButton onClick={() => setWriting(row)} />
                ),
            },
            {
              key: "due",
              label: "Bakım günü",
              render: (row) => (
                <StatusBadge tone={row.isOverdue ? "danger" : "warning"}>
                  {row.isOverdue
                    ? `${formatDate(row.dueOn)} · gecikti`
                    : formatDate(row.dueOn)}
                </StatusBadge>
              ),
            },
            {
              key: "km",
              label: "Bakım km",
              render: (row) => (
                <span className="hd-service-vehicle">
                  {kmText(row.nextKm)}
                  {row.dailyKm === null ? null : (
                    <span>günde ~{row.dailyKm.toLocaleString("tr-TR")} km</span>
                  )}
                </span>
              ),
            },
            {
              key: "called",
              label: "Son arama",
              render: (row) =>
                row.isBooked
                  ? "Randevu verildi"
                  : row.calledAt === null
                    ? "–"
                    : formatDateTime(row.calledAt),
            },
            {
              key: "actions",
              srLabel: "İşlemler",
              isPrintHidden: true,
              render: (row) => (
                <div className="hd-service-actions hd-service-nowrap">
                  <Button
                    type="button"
                    variant={UIVariant.SECONDARY}
                    size={UISize.SMALL}
                    onClick={() => setBooking(row)}
                  >
                    Randevu ver
                  </Button>
                  <WriteButton
                    type="button"
                    variant={UIVariant.SECONDARY}
                    size={UISize.SMALL}
                    onClick={() => called(row)}
                  >
                    Aradım
                  </WriteButton>
                  {row.recall === null ? (
                    <Button
                      type="button"
                      variant={UIVariant.SECONDARY}
                      size={UISize.SMALL}
                      onClick={() => setPostponing(row)}
                    >
                      Ertele
                    </Button>
                  ) : (
                    <WriteButton
                      type="button"
                      variant={UIVariant.SECONDARY}
                      size={UISize.SMALL}
                      onClick={() => dismiss(row)}
                    >
                      Listeden kaldır
                    </WriteButton>
                  )}
                </div>
              ),
            },
          ]}
        />
      </ListPage>
      {writing === null ? null : (
        <MessageDialog
          recipient={{ name: writing.customer, phone: writing.phone }}
          asks={[
            {
              kind: "maintenance",
              values: {
                tarih: formatDate(writing.dueOn),
                ...objectValues(writing.plate, writing.vehicle),
              },
            },
          ]}
          onClose={() => setWriting(null)}
        />
      )}
      {postponing === null ? null : (
        <PostponeDialog
          row={postponing}
          onClose={() => setPostponing(null)}
          onSaved={() => {
            setPostponing(null);
            setRound((value) => value + 1);
          }}
        />
      )}
      {booking === null ? null : (
        <BookingDialog
          account={booking.account}
          object={booking.object}
          title={booking.work}
          label={booking.plate || booking.customer}
          onClose={() => setBooking(null)}
          onBooked={(appointment) => {
            const row = booking;
            setBooking(null);
            void call("maintenance.booked", {
              ...subjectOf(row),
              appointment,
            }).then(
              () => setRound((value) => value + 1),
              (cause: unknown) => toast.error(sayError(cause))
            );
          }}
        />
      )}
    </>
  );
};

/** Randevu ver: the appointment of a reminder's work, its customer and object filled in. */
const BookingDialog = ({
  account,
  object,
  title,
  label,
  onClose,
  onBooked,
}: {
  readonly account: string;
  readonly object: string | null;
  readonly title: string;
  /** Whom the window's title names. */
  readonly label: string;
  readonly onClose: () => void;
  readonly onBooked: (appointment: string) => void;
}): ReactElement | null => {
  const { call } = useService();
  // An appointment books an usta: the first one is offered (the user changes it).
  const ustas = useLoad(
    () =>
      call<{ rows: { id: string }[] }>("planning.resource:list", {
        filters: { status: ["in_service"] },
        limit: 1,
      }).then(
        (page) => page.rows.map((row) => row.id),
        () => []
      ),
    []
  );
  return ustas.data === null ? null : (
    <ServiceRecordDialog
      record="appointment"
      fields={[
        "starts_at",
        "ends_at",
        "resources",
        "account",
        "object",
        "title",
      ]}
      initial={{ resources: ustas.data, account, object, title }}
      title={`Randevu ver · ${label}`}
      submitLabel="Randevu ver"
      onClose={onClose}
      onSaved={(saved) => onBooked(saved.id)}
    />
  );
};

/** Ertele (FormDialog 480): the day the vehicle comes back on the list. */
const PostponeDialog = ({
  row,
  onClose,
  onSaved,
}: {
  readonly row: DueRow;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call } = useService();
  const [until, setUntil] = useState(weekLater());
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const submit = async (): Promise<void> => {
    if (until === "") {
      setError("Erteleme gününü seçin.");
      return;
    }
    setSaving(true);
    try {
      await call("maintenance.postpone", { plan: row.plan, until });
      toast.success(`${row.plate} ${formatDate(until)} gününe ertelendi.`);
      onSaved();
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={`Ertele · ${row.plate}`}
      description="Araç bu güne dek listede görünmez."
      submitLabel="Ertele"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      size="compact"
      testId="maintenance-postpone"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field label="Erteleme günü" isRequired>
            {(props) => (
              <DateField
                {...props}
                min={todayIso()}
                value={until}
                onChange={(event) => setUntil(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

/**
 * The vehicle page's maintenance block (ux/oto-servis.md 1.8): its interval (default 12 ay / 10.000
 * km, changed here), the next maintenance by day and by kilometres and the daily average the visits
 * give; the page's visible "Bakım kartı yazdır" prints its card.
 */
const VehicleMaintenance = ({
  object,
}: {
  readonly object: string;
}): ReactElement => {
  const { call } = useService();
  const [round, setRound] = useState(0);
  const [isEditing, setEditing] = useState(false);
  const interval = useLoad(
    () => call<Interval>("maintenance.interval.get", { object }),
    [object, round]
  );
  const data = interval.data;
  return (
    <>
      <FormGrid>
        <FormGridItem span={4}>
          <ReadOnlyValue
            label="Bakım aralığı"
            value={
              data === null
                ? "–"
                : `${String(data.months)} ay / ${kmText(data.km)}`
            }
          />
        </FormGridItem>
        <FormGridItem span={4}>
          <ReadOnlyValue
            label="Sonraki bakım"
            value={
              data === null || data.plan === null
                ? "–"
                : [
                    data.nextOn === null ? null : formatDate(data.nextOn),
                    data.nextKm === null
                      ? null
                      : `ya da ${kmText(data.nextKm)}`,
                  ]
                    .filter(Boolean)
                    .join(" ")
            }
          />
        </FormGridItem>
        <FormGridItem span={4}>
          <ReadOnlyValue
            label="Günlük ortalama"
            value={
              data?.dailyKm === null || data?.dailyKm === undefined
                ? "–"
                : `~${String(data.dailyKm)} km`
            }
          />
        </FormGridItem>
        <FormGridItem span={12}>
          <Button
            type="button"
            variant={UIVariant.SECONDARY}
            onClick={() => setEditing(true)}
          >
            Bakım aralığını değiştir
          </Button>
        </FormGridItem>
      </FormGrid>
      {isEditing && data !== null && !interval.isLoading ? (
        <IntervalDialog
          object={object}
          interval={data}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            setRound((value) => value + 1);
          }}
        />
      ) : null}
    </>
  );
};

/** Bakım aralığı (FormDialog 480): months and kilometres, whichever comes first. */
const IntervalDialog = ({
  object,
  interval,
  onClose,
  onSaved,
}: {
  readonly object: string;
  readonly interval: Interval;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call } = useService();
  const [months, setMonths] = useState(String(interval.months));
  const [km, setKm] = useState(interval.km.toLocaleString("tr-TR"));
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const submit = async (): Promise<void> => {
    const everyMonths = Number(months.trim());
    const everyKm = Number(km.replace(/\./g, "").trim());
    const found = {
      ...(Number.isInteger(everyMonths) &&
      everyMonths >= 1 &&
      everyMonths <= 120
        ? {}
        : { months: "Ayı 1 ile 120 arasında bir sayı olarak yazın." }),
      ...(Number.isInteger(everyKm) && everyKm >= 500 && everyKm <= 200_000
        ? {}
        : { km: "Kilometreyi 500 ile 200.000 arasında yazın." }),
    };
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setSaving(true);
    try {
      await call("maintenance.interval.save", {
        object,
        months: everyMonths,
        km: everyKm,
      });
      toast.success("Bakım aralığı kaydedildi.");
      onSaved();
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="Bakım aralığı"
      description="Hangisi önce gelirse bakım o gün gelir."
      submitLabel="Kaydet"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      size="compact"
      testId="maintenance-interval"
    >
      <FormGrid>
        <FormGridItem span={6}>
          <Field label="Her (ay)" error={errors.months} isRequired>
            {(props) => (
              <WholeNumberInput
                {...props}
                value={months}
                onChange={setMonths}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={6}>
          <Field label="Her (km)" error={errors.km} isRequired>
            {(props) => (
              <WholeNumberInput
                {...props}
                unit="km"
                value={km}
                onChange={setKm}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

export {
  BookingDialog,
  MaintenancePage,
  useIsMaintenanceType,
  usePrintCard,
  VehicleMaintenance,
};
export type { DueRow };
