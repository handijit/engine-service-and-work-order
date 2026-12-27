import {
  ContentCard,
  ListPage,
  RecordPage,
  useLanding,
  useNavigation,
  WriteFormDialog,
} from "@handijitcom/app-kit/react";
import {
  REQUEST_GRADES,
  REQUEST_STATUSES,
  REQUEST_WINDOWS,
  triageWarnings,
} from "@handijitcom/engine-service-and-work-order";
import type {
  RequestGrade,
  RequestStatus,
  TriageField,
} from "@handijitcom/engine-service-and-work-order";
import {
  Alert,
  Checkbox,
  ChipGroup,
  ConfirmDialog,
  DataTable,
  Field,
  FormGrid,
  FormGridItem,
  formatDate,
  formatDateTime,
  formatPhone,
  Input,
  ReadOnlyValue,
  Select,
  StatusBadge,
  Textarea,
  toast,
} from "@handijitcom/ui";
import { textCell } from "@handijitcom/ui/table-cells";
import type { ReactElement } from "react";
import { useRef, useState } from "react";

import {
  fieldError,
  Reference,
  sayError,
  sentenceOf,
  todayIso,
  useCellSave,
  useLoad,
  useOpen,
  useRows,
  useService,
  instantOf,
  wallOf,
} from "../kit";
import type { Load, Page } from "../kit";
import { ListFilter } from "../list-filter";
import { panelOf, panelTabs } from "../panels";
import type { PagePanel } from "../panels";
import { usePastDays } from "../past-days";
import { PriorityRulesSection } from "./priority-rules";
import type { ServiceRoute } from "../routes";

/** A call as `request.queue` and `request.get` answer it. */
type Call = {
  readonly id: string;
  readonly version: number;
  readonly code: string;
  readonly receivedAt: string;
  /** The day a call of a past day was entered on. */
  readonly enteredOn: string | null;
  readonly callerName: string;
  readonly phone: string;
  readonly account: { readonly id: string; readonly name: string } | null;
  readonly address: string;
  readonly device: string;
  readonly object: { readonly id: string; readonly code: string } | null;
  readonly description: string;
  readonly window: string;
  readonly status: RequestStatus;
  readonly grade: RequestGrade;
  readonly score: number;
  readonly isOverridden: boolean;
  readonly waitingHours: number;
  readonly callbackDueAt: string | null;
  readonly lostReason: string;
  readonly workOrder: { readonly id: string; readonly code: string } | null;
  /** The quote the call became, its number once given. */
  readonly quote: {
    readonly id: string;
    readonly number: string | null;
  } | null;
};

type Queue = Page<Call> & { readonly counts: Readonly<Record<string, number>> };

/** A call's score explained (`request.priority.explain`). */
type Explained = {
  readonly score: number;
  readonly grade: RequestGrade;
  readonly computedGrade: RequestGrade;
  readonly isOverridden: boolean;
  readonly overrideReason: string;
  readonly rules: readonly {
    readonly description: string;
    readonly points: number;
  }[];
  readonly waitingHours: number;
  readonly waitingPoints: number;
};

/** A known caller (`party.caller.lookup`): the customer, the addresses and the devices. */
type Caller = {
  readonly account: string | undefined;
  readonly name: string;
  readonly locations: readonly {
    readonly id: string;
    readonly label: string;
  }[];
  readonly objects: readonly string[];
};

/** Çağrılar's tabs (ux/service-and-work-order.md 1.2): open first, Tümü last. */
const TABS = [
  { id: "new", label: "Yeni" },
  { id: "callback", label: "Geri aranacak" },
  { id: "awaiting_appointment", label: "Randevu bekleyen" },
  { id: "all", label: "Tümü" },
] as const;

/** After the states: how a call's priority is counted (TASARIM section 2). */
const CALL_PANELS: readonly PagePanel[] = [
  { id: "rules", label: "Kurallar", content: <PriorityRulesSection /> },
];

/** Why a call is lost, offered as chips; "Diğer" asks for the reason. */
const LOST_REASONS = [
  "Fiyatı yüksek buldu",
  "Başka servise gitti",
  "Vazgeçti",
  "Ulaşılamadı",
  "Diğer",
] as const;

const isOpen = (status: RequestStatus): boolean =>
  status === "new" ||
  status === "callback" ||
  status === "awaiting_appointment";

/** How long a call has waited, in the user's words. */
const waitedText = (hours: number): string =>
  hours < 1
    ? "1 saatten az"
    : hours < 24
      ? `${String(hours)} saat`
      : `${String(Math.floor(hours / 24))} gün ${String(hours % 24)} saat`;

/** The time a callback is offered at: two hours on, on the hour. */
const inTwoHours = (): string =>
  `${wallOf(Date.now() + 2 * 60 * 60 * 1000).slice(0, 13)}:00`;

const GradeBadge = ({
  grade,
}: {
  readonly grade: RequestGrade;
}): ReactElement => (
  <StatusBadge tone={REQUEST_GRADES[grade].tone}>
    {REQUEST_GRADES[grade].label}
  </StatusBadge>
);

/** A call's state in the program's words: a converted call says what it became. */
const statusLabel = (request: Call, workOrderWord: string): string =>
  request.status !== "converted"
    ? REQUEST_STATUSES[request.status].label
    : request.quote !== null
      ? "Teklife döndü"
      : `${workOrderWord}ne döndü`;

const StatusOf = ({ request }: { readonly request: Call }): ReactElement => {
  const { term } = useService();
  return (
    <StatusBadge tone={REQUEST_STATUSES[request.status].tone}>
      {statusLabel(request, term("workOrder"))}
    </StatusBadge>
  );
};

/**
 * Çağrılar (ListPage, ux/service-and-work-order.md 1.2): the calls in their priority's order,
 * counted tabs Yeni, Geri aranacak, Randevu bekleyen, Tümü; "Yeni çağrı" records one; a row opens
 * its call.
 */
const CallsPage = ({
  tab: initial,
  isNew: opensNew = false,
  isUrgent = false,
}: {
  readonly tab?: string;
  /** Opens "Yeni çağrı" at once. */
  readonly isNew?: boolean;
  /** The urgent calls only, until the filter is taken off. */
  readonly isUrgent?: boolean;
}): ReactElement => {
  const { term } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const land = useLanding<ServiceRoute>();
  const open = useOpen();
  const [tab, setTab] = useState(initial ?? "new");
  const panel = CALL_PANELS.find((each) => each.id === tab);
  const [search, setSearch] = useState("");
  const [isNew, setNew] = useState(opensNew);
  const [round, setRound] = useState(0);
  const queue = useRows<Queue["rows"][number], Queue>(
    "request.queue",
    {
      tab: panel === undefined ? tab : "all",
      search,
      ...(isUrgent ? { grade: "urgent" } : {}),
    },
    [round]
  );
  const { rows } = queue;
  const save = useCellSave("request.request", queue.reload);
  const showAll = (): void => navigation.replace({ view: "calls", tab });
  return (
    <>
      <ListPage
        title={term("request.plural")}
        {...(panel === undefined
          ? {
              primaryAction: {
                label: "Yeni çağrı",
                onClick: () => setNew(true),
              },
            }
          : {})}
        tabs={{
          items: [
            ...TABS.map((each) => ({
              id: each.id,
              label: each.label,
              count: queue.data?.counts[each.id] ?? null,
            })),
            ...panelTabs(CALL_PANELS),
          ],
          activeId: tab,
          onChange: (id) => {
            navigation.replace({ view: "calls", tab: id });
          },
        }}
        {...panelOf(panel)}
        search={{
          value: search,
          onChange: setSearch,
          placeholder: "Ad, telefon, adres ya da cihaz",
        }}
        isLoading={queue.isLoading && queue.data === null}
        {...queue.foot}
        error={queue.error}
        onRetry={queue.reload}
        isEmpty={rows.length === 0}
        isFiltered={search !== "" || isUrgent}
        onClearFilter={() => {
          setSearch("");
          if (isUrgent) showAll();
        }}
        empty={{
          title: tab === "all" ? "Henüz çağrı yok." : "Bu sekmede çağrı yok.",
          description:
            "Telefonla ya da dükkâna gelen her isteği Yeni çağrı ile kaydedin; öncelik sırasıyla burada listelenir.",
          action: { label: "Yeni çağrı", onClick: () => setNew(true) },
        }}
        testId="calls"
      >
        {isUrgent ? (
          <ListFilter
            group="Öncelik"
            label={REQUEST_GRADES.urgent.label}
            onRemove={showAll}
          />
        ) : null}
        <DataTable<Call>
          label={term("request.plural")}
          rows={rows}
          getRowKey={(row) => row.id}
          onRowActivate={(row) =>
            navigation.navigate({ view: "call", id: row.id })
          }
          columns={[
            {
              key: "grade",
              label: "Öncelik",
              isAlwaysVisible: true,
              render: (row) =>
                isOpen(row.status) ? <GradeBadge grade={row.grade} /> : "–",
            },
            {
              key: "caller",
              label: "Arayan",
              isAlwaysVisible: true,
              render: (row) =>
                row.account === null ? (
                  row.callerName
                ) : (
                  <Reference
                    text={row.account.name}
                    onOpen={open("customer", row.account.id)}
                  />
                ),
            },
            {
              key: "phone",
              label: "Telefon",
              className: "hd-service-nowrap",
              render: (row) =>
                row.phone === "" ? null : formatPhone(row.phone),
              edit: textCell({
                type: "tel",
                placeholder: "Telefon ekleyin",
                value: (row) => row.phone,
                canEdit: (row) => isOpen(row.status),
                onSave: (row, phone) => save(row, { phone: phone || null }),
              }),
            },
            {
              key: "device",
              label: term("object"),
              render: (row) =>
                row.object === null ? (
                  row.device === "" ? (
                    "–"
                  ) : (
                    row.device
                  )
                ) : (
                  <Reference
                    text={row.device === "" ? row.object.code : row.device}
                    onOpen={open("object", row.object.id)}
                  />
                ),
            },
            {
              key: "description",
              label: "Şikâyet",
              render: (row) => row.description,
              edit: textCell({
                maxLength: 2000,
                value: (row) => row.description,
                // A complaint of several lines is edited on the call's page.
                canEdit: (row) =>
                  isOpen(row.status) && !row.description.includes("\n"),
                onSave: (row, description) =>
                  description === ""
                    ? "Şikâyeti yazın."
                    : save(row, { description }),
              }),
            },
            {
              key: "waited",
              label: "Bekleme",
              render: (row) =>
                isOpen(row.status) ? waitedText(row.waitingHours) : "–",
            },
            {
              key: "status",
              label: "Durum",
              isAlwaysVisible: true,
              render: (row) => <StatusOf request={row} />,
            },
          ]}
        />
      </ListPage>
      {isNew ? (
        <NewCallDialog
          onClose={() => setNew(false)}
          onSaved={({ code, workOrder }) => {
            setNew(false);
            toast.success(`${code} kaydedildi.`);
            // A job already over goes on to its work order, where its lines are written.
            if (workOrder !== null) {
              land({ view: "work-order", id: workOrder });
              return;
            }
            setTab((current) => (current === "all" ? current : "new"));
            setRound((value) => value + 1);
          }}
        />
      ) : null}
    </>
  );
};

/**
 * Yeni çağrı (FormDialog 640, ux/service-and-work-order.md section 2): the phone first (a known
 * customer is found by it), the name, the address, the device, what is wrong, the program's triage
 * as chips and flags (a warning said while it holds) and when a visit suits. A call of a past day
 * whose job is over is saved with its finished work order, so its work type is asked too.
 */
const NewCallDialog = ({
  onClose,
  onSaved,
}: {
  readonly onClose: () => void;
  readonly onSaved: (saved: SavedCall) => void;
}): ReactElement => {
  const { call, term } = useService();
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [device, setDevice] = useState("");
  const [description, setDescription] = useState("");
  // What was answered; a choice nobody touched is on its first option (the calmest: "Normal").
  const [answers, setAnswers] = useState<Record<string, string | boolean>>({});
  const [window, setWindow] = useState("");
  const [caller, setCaller] = useState<Caller | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [isSaving, setSaving] = useState(false);
  const past = usePastDays({
    label: "Çağrı tarihi",
    overLabel: "Bu iş tamamlandı",
    overDayLabel: "Tamamlanma tarihi",
    isClose: true,
    error,
  });
  const isOver = past.days.deliveredOn !== undefined;
  const { types, type, setType, load: typesRead } = useWorkTypes();
  const triageRead = useLoad(
    () => call<readonly TriageField[]>("request.triage", {}),
    []
  );
  const triageFields = triageRead.data ?? [];
  const triage = {
    ...Object.fromEntries(
      triageFields.flatMap((field) =>
        field.kind === "choice" && field.options?.[0] !== undefined
          ? [[field.key, field.options[0].value]]
          : []
      )
    ),
    ...answers,
  };
  // What the last caller found filled in: another phone's caller takes its place, typed words stay.
  const filled = useRef({ name: "", address: "" });
  const lookUps = useRef(0);
  /**
   * The caller by the phone as it is now, with the name and the address the call is saved with;
   * null once another look-up was started.
   */
  const lookUp = async (): Promise<{
    readonly account: string | undefined;
    readonly name: string;
    readonly address: string;
  } | null> => {
    lookUps.current += 1;
    const turn = lookUps.current;
    const found =
      phone.replace(/\D/g, "").length < 10
        ? undefined
        : (await call<readonly Caller[]>("party.caller.lookup", { phone }))[0];
    if (turn !== lookUps.current) return null;
    const before = filled.current;
    const next = {
      name: found?.name ?? "",
      address: found?.locations[0]?.label ?? "",
    };
    const taken = (typed: string, last: string, now: string): string =>
      typed === "" || typed === last ? now : typed;
    filled.current = next;
    setCaller(found ?? null);
    setName((typed) => taken(typed, before.name, next.name));
    setAddress((typed) => taken(typed, before.address, next.address));
    return {
      account: found?.account,
      name: taken(name, before.name, next.name),
      address: taken(address, before.address, next.address),
    };
  };
  const warnings = triageWarnings(triageFields, triage);
  const submit = async (): Promise<void> => {
    if (past.problem !== null) {
      setError(new Error(past.problem));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      // Enter in the phone's field saves before it is left: the caller is this phone's, never the
      // one of the phone written before it.
      const known = await lookUp();
      if (known === null) {
        setSaving(false);
        return;
      }
      const saved = await call<SavedCall>("request.create", {
        phone,
        name: known.name,
        ...(known.account === undefined ? {} : { account: known.account }),
        address: known.address,
        device,
        description,
        triage,
        window,
        ...past.days,
        ...(isOver && type !== null ? { type } : {}),
      });
      onSaved(saved);
    } catch (cause) {
      setError(cause);
      setSaving(false);
    }
  };
  const message = error === null ? null : sayError(error);
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="Yeni çağrı"
      submitLabel="Çağrıyı kaydet"
      onSubmit={submit}
      isSubmitting={isSaving}
      isDirty={
        phone !== "" || name !== "" || description !== "" || past.isTouched
      }
      error={fieldError(error, "") === null ? message : null}
      reads={[triageRead, typesRead]}
      testId="new-call"
    >
      <FormGrid>
        <FormGridItem span={12}>{past.fields}</FormGridItem>
        {isOver ? (
          <FormGridItem span={12}>
            <WorkTypeField
              types={types}
              value={type}
              onChange={setType}
              error={fieldError(error, "type")}
            />
          </FormGridItem>
        ) : null}
        <FormGridItem span={6}>
          <Field label="Telefon" error={fieldError(error, "phone")}>
            {(props) => (
              <Input
                {...props}
                type="tel"
                placeholder="0532 123 45 67"
                value={phone}
                onChange={(event) => {
                  setPhone(event.target.value);
                  setCaller(null);
                }}
                // An unreadable phone is said when the call is saved.
                onBlur={() => void lookUp().catch(() => setCaller(null))}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={6}>
          <Field
            label="Ad"
            isRequired
            error={fieldError(error, "name")}
            {...(caller === null
              ? {}
              : {
                  hint: `Kayıtlı ${term("account").toLocaleLowerCase("tr-TR")}: ${caller.name}`,
                })}
          >
            {(props) => (
              <Input
                {...props}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label="Adres" error={fieldError(error, "address")}>
            {(props) => (
              <Input
                {...props}
                placeholder="Mahalle, sokak, no, ilçe"
                value={address}
                onChange={(event) => setAddress(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label={term("object")} error={fieldError(error, "device")}>
            {(props) => (
              <Input
                {...props}
                placeholder="Marka, model ya da cihazın türü"
                value={device}
                onChange={(event) => setDevice(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field
            label="Şikâyet"
            isRequired
            error={fieldError(error, "description")}
          >
            {(props) => (
              <Textarea
                {...props}
                rows={2}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        {/* A job already over needs no urgency and no time to come. */}
        {(isOver ? [] : triageFields).map((field) => (
          <FormGridItem key={field.key} span={field.kind === "flag" ? 6 : 12}>
            {field.kind === "flag" ? (
              <Checkbox
                label={field.label}
                checked={triage[field.key] === true}
                onChange={(event) =>
                  setAnswers((current) => ({
                    ...current,
                    [field.key]: event.target.checked,
                  }))
                }
              />
            ) : (
              <Field label={field.label}>
                {(props) => (
                  <ChipGroup
                    id={props.id}
                    label={field.label}
                    options={(field.options ?? []).map((option) => ({
                      value: option.value,
                      label: option.label,
                    }))}
                    value={String(triage[field.key] ?? "")}
                    onChange={(value) =>
                      setAnswers((current) => ({
                        ...current,
                        [field.key]: value ?? "",
                      }))
                    }
                  />
                )}
              </Field>
            )}
          </FormGridItem>
        ))}
        {(isOver ? [] : warnings).map((warning) => (
          <FormGridItem key={warning} span={12}>
            <Alert tone="danger">{warning}</Alert>
          </FormGridItem>
        ))}
        {isOver ? null : (
          <FormGridItem span={12}>
            <Field label="Uygun zaman">
              {(props) => (
                <ChipGroup
                  id={props.id}
                  label="Uygun zaman"
                  options={REQUEST_WINDOWS.map((option) => ({
                    value: option.value,
                    label: option.label,
                  }))}
                  value={window}
                  onChange={(value) => setWindow(value ?? "")}
                />
              )}
            </Field>
          </FormGridItem>
        )}
      </FormGrid>
    </WriteFormDialog>
  );
};

/** A work type the conversion offers (`workorder.type:list`). */
type WorkType = {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly flow: string;
};

/** What `request.create` answers; the work order only of a past call whose job is over. */
type SavedCall = { readonly code: string; readonly workOrder: string | null };

/** The work types, on the usual job of the business's calls (`workorder.type.usual`). */
const useWorkTypes = (): {
  readonly types: readonly WorkType[];
  readonly type: string | null;
  readonly setType: (type: string | null) => void;
  readonly load: Load<unknown>;
} => {
  const { call } = useService();
  const [picked, setPicked] = useState<{ readonly type: string | null }>();
  const load = useLoad(
    () =>
      Promise.all([
        call<Page<WorkType>>("workorder.type:list", { limit: 200 }),
        call<{ type: string | null }>("workorder.type.usual", { from: "call" }),
      ]),
    []
  );
  const [found, usual] = load.data ?? [null, null];
  return {
    types: found?.rows ?? [],
    type: picked === undefined ? (usual?.type ?? null) : picked.type,
    setType: (type) => setPicked({ type }),
    load,
  };
};

const WorkTypeField = ({
  types,
  value,
  onChange,
  error,
}: {
  readonly types: readonly WorkType[];
  readonly value: string | null;
  readonly onChange: (type: string | null) => void;
  readonly error?: string | undefined;
}): ReactElement => (
  <Field label="İş türü" isRequired error={error}>
    {(props) => (
      <Select<string>
        id={props.id}
        label="İş türü"
        placeholder="Seçin"
        options={types.map((each) => ({ value: each.id, label: each.name }))}
        value={value}
        onChange={onChange}
      />
    )}
  </Field>
);

/** A technician the plan may take (`planning.resource:list`). */
type Technician = { readonly id: string; readonly name: string };

/** Tomorrow at ten on the wall clock: a field job's first offer. */
const tomorrowAtTen = (): string => {
  const today = todayIso();
  const next = new Date(`${today}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return `${next.toISOString().slice(0, 10)}T10:00`;
};

/**
 * Servis fişine çevir (FormDialog): the work type, and for a field job the technician, the start
 * and the hours; the service slip opens planned.
 */
const ConvertDialog = ({
  request,
  onClose,
  onConverted,
}: {
  readonly request: Call;
  readonly onClose: () => void;
  readonly onConverted: (workOrder: string) => void;
}): ReactElement => {
  const { call, term, lower } = useService();
  const [picked, setPicked] = useState<string | null>(null);
  const [startsAt, setStartsAt] = useState(tomorrowAtTen);
  const [hours, setHours] = useState("1");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const { types, type, setType, load: typesRead } = useWorkTypes();
  const people = useLoad(
    () =>
      call<Page<Technician>>("planning.resource:list", {
        filters: { status: ["in_service"] },
        limit: 200,
      }),
    []
  );
  const technicians = people.data?.rows ?? [];
  // The first one is offered until another is picked.
  const technician = picked ?? technicians[0]?.id ?? null;
  const chosen = types.find((each) => each.id === type);
  const isField = chosen?.flow === "field";
  const technicianWord = term("resource");
  const submit = async (): Promise<void> => {
    if (type === null) {
      setError("Bir iş türü seçin.");
      return;
    }
    const wholeHours = Number(hours);
    if (isField) {
      if (technician === null) {
        setError(`Bir ${technicianWord.toLocaleLowerCase("tr-TR")} seçin.`);
        return;
      }
      if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(startsAt)) {
        setError("Gidilecek günü ve saati seçin.");
        return;
      }
      if (!Number.isInteger(wholeHours) || wholeHours < 1 || wholeHours > 12) {
        setError("Süreyi tam saat yazın; en çok 12 saat.");
        return;
      }
    }
    setSaving(true);
    try {
      const done = await call<{ workOrder: { id: string; code: string } }>(
        "request.convert",
        {
          id: request.id,
          version: request.version,
          type,
          ...(isField && technician !== null
            ? {
                plan: {
                  resource: technician,
                  startsAt,
                  durationMin: wholeHours * 60,
                },
              }
            : {}),
        }
      );
      toast.success(`${done.workOrder.code} açıldı.`);
      onConverted(done.workOrder.id);
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={`${sentenceOf(lower("workOrder.dat"))} çevir`}
      submitLabel={`${term("workOrder")} aç`}
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      reads={[typesRead, people]}
      testId="convert-call"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <WorkTypeField types={types} value={type} onChange={setType} />
        </FormGridItem>
        {isField ? (
          <>
            <FormGridItem span={12}>
              <Field label={technicianWord} isRequired>
                {(props) => (
                  <Select<string>
                    id={props.id}
                    label={technicianWord}
                    placeholder="Seçin"
                    options={technicians.map((each) => ({
                      value: each.id,
                      label: each.name,
                    }))}
                    value={technician}
                    onChange={setPicked}
                  />
                )}
              </Field>
            </FormGridItem>
            <FormGridItem span={6}>
              <Field label="Gidilecek gün ve saat" isRequired>
                {(props) => (
                  <Input
                    {...props}
                    type="datetime-local"
                    step={3600}
                    value={startsAt}
                    onChange={(event) =>
                      setStartsAt(event.target.value.slice(0, 16))
                    }
                  />
                )}
              </Field>
            </FormGridItem>
            <FormGridItem span={6}>
              <Field label="Süre (saat)" isRequired>
                {(props) => (
                  <Input
                    {...props}
                    inputMode="numeric"
                    value={hours}
                    onChange={(event) =>
                      setHours(event.target.value.replace(/\D/g, ""))
                    }
                  />
                )}
              </Field>
            </FormGridItem>
          </>
        ) : null}
      </FormGrid>
    </WriteFormDialog>
  );
};

/** Geri aranacak (FormDialog 480): when to call back. */
const CallbackDialog = ({
  request,
  onClose,
  onDone,
}: {
  readonly request: Call;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): ReactElement => {
  const { call } = useService();
  const [at, setAt] = useState(inTwoHours);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const submit = async (): Promise<void> => {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(at)) {
      setError("Geri aranacak günü ve saati seçin.");
      return;
    }
    setSaving(true);
    try {
      await call("request.callback.add", {
        id: request.id,
        version: request.version,
        dueAt: new Date(instantOf(at)).toISOString(),
      });
      toast.success("Geri aranacaklara eklendi.");
      onDone();
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="Geri aranacak"
      submitLabel="Kaydet"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      testId="callback-call"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field label="Ne zaman aranacak" isRequired>
            {(props) => (
              <Input
                {...props}
                type="datetime-local"
                value={at}
                onChange={(event) => setAt(event.target.value.slice(0, 16))}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

/** Kaybedildi (FormDialog 480): why, from the usual reasons or in the user's words. */
const LostDialog = ({
  request,
  onClose,
  onDone,
}: {
  readonly request: Call;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): ReactElement => {
  const { call } = useService();
  const [reason, setReason] = useState<string>(LOST_REASONS[0]);
  const [other, setOther] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const submit = async (): Promise<void> => {
    const said = reason === "Diğer" ? other.trim() : reason;
    if (said === "") {
      setError("Nedenini yazın.");
      return;
    }
    setSaving(true);
    try {
      await call("request.markLost", {
        id: request.id,
        version: request.version,
        reason: said,
      });
      toast.success("Çağrı kaybedildi olarak kapatıldı.");
      onDone();
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="Çağrı kaybedildi"
      submitLabel="Kaybedildi olarak kapat"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      testId="lost-call"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field label="Neden" isRequired>
            {(props) => (
              <ChipGroup
                id={props.id}
                label="Neden"
                options={LOST_REASONS.map((each) => ({
                  value: each,
                  label: each,
                }))}
                value={reason}
                onChange={(value) => setReason(value ?? LOST_REASONS[0])}
              />
            )}
          </Field>
        </FormGridItem>
        {reason === "Diğer" ? (
          <FormGridItem span={12}>
            <Field label="Nedeni" isRequired>
              {(props) => (
                <Input
                  {...props}
                  value={other}
                  onChange={(event) => setOther(event.target.value)}
                />
              )}
            </Field>
          </FormGridItem>
        ) : null}
      </FormGrid>
    </WriteFormDialog>
  );
};

/** Önceliği değiştir (FormDialog 480): a grade by hand with its reason, or the score's again. */
const PriorityDialog = ({
  request,
  onClose,
  onDone,
}: {
  readonly request: Call;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): ReactElement => {
  const { call } = useService();
  const [grade, setGrade] = useState<string>(
    request.isOverridden ? request.grade : "high"
  );
  const [reason, setReason] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [isSaving, setSaving] = useState(false);
  const isComputed = grade === "computed";
  const submit = async (): Promise<void> => {
    setSaving(true);
    setError(null);
    try {
      await call("request.priority.override", {
        id: request.id,
        version: request.version,
        grade: isComputed ? null : grade,
        reason,
      });
      toast.success("Öncelik değiştirildi.");
      onDone();
    } catch (cause) {
      setError(cause);
      setSaving(false);
    }
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="Önceliği değiştir"
      submitLabel="Önceliği kaydet"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={
        error === null || fieldError(error, "reason") !== null
          ? null
          : sayError(error)
      }
      testId="priority-call"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field label="Öncelik" isRequired>
            {(props) => (
              <ChipGroup
                id={props.id}
                label="Öncelik"
                options={[
                  ...(["urgent", "high", "normal", "low"] as const).map(
                    (each) => ({
                      value: each,
                      label: REQUEST_GRADES[each].label,
                    })
                  ),
                  ...(request.isOverridden
                    ? [{ value: "computed", label: "Puandan hesaplansın" }]
                    : []),
                ]}
                value={grade}
                onChange={(value) => setGrade(value ?? grade)}
              />
            )}
          </Field>
        </FormGridItem>
        {isComputed ? null : (
          <FormGridItem span={12}>
            <Field
              label="Gerekçe"
              isRequired
              error={fieldError(error, "reason")}
            >
              {(props) => (
                <Textarea
                  {...props}
                  rows={2}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              )}
            </Field>
          </FormGridItem>
        )}
      </FormGrid>
    </WriteFormDialog>
  );
};

type CallDialog =
  "convert" | "callback" | "lost" | "priority" | "remove" | null;

/**
 * A call's page (RecordPage): who called, where, which device, what is wrong, when a visit suits;
 * its priority explained. The next step is "Servis fişine çevir" (its service slip once converted);
 * Geri aranacak beside it; Randevu bekliyor, Önceliği değiştir, Kaybedildi and Sil under Diğer
 * işlemler.
 */
const CallPage = ({ id }: { readonly id: string }): ReactElement => {
  const { call, term, profile } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const land = useLanding<ServiceRoute>();
  const open = useOpen();
  const [round, setRound] = useState(0);
  const [dialog, setDialog] = useState<CallDialog>(null);
  const load = useLoad(
    () =>
      Promise.all([
        call<Call>("request.get", { id }),
        call<Explained>("request.priority.explain", { id }),
      ]),
    [id, round]
  );
  const [request, explained] = load.data ?? [null, null];
  const reload = (): void => {
    setDialog(null);
    setRound((value) => value + 1);
  };
  const awaitAppointment = async (): Promise<void> => {
    if (request === null) return;
    try {
      await call("request.awaitAppointment", {
        id: request.id,
        version: request.version,
      });
      toast.success("Randevu bekleyenlere alındı.");
      reload();
    } catch (cause) {
      toast.error(sayError(cause));
    }
  };
  // A call that asks for a price first becomes a quote (the sales module's).
  const hasQuotes = profile.customerTabs.includes("quotes");
  const toQuote = async (): Promise<void> => {
    if (request === null) return;
    try {
      const made = await call<{ quote: string }>("request.quote", {
        id: request.id,
        version: request.version,
      });
      toast.success("Teklif hazırlandı; kalemlerini ekleyin.");
      land({ view: "quote", id: made.quote });
    } catch (cause) {
      toast.error(sayError(cause));
    }
  };
  const remove = async (): Promise<void> => {
    if (request === null) return;
    try {
      await call("request.request:remove", {
        id: request.id,
        version: request.version,
      });
      toast.success(`${request.code} silindi.`);
      land({ view: "calls" });
    } catch (cause) {
      toast.error(sayError(cause));
      setDialog(null);
    }
  };
  const active = request !== null && isOpen(request.status);
  const workOrderWord = term("workOrder");
  const summary =
    request === null || explained === null ? null : (
      <>
        <ContentCard title="Çağrı">
          <FormGrid>
            <FormGridItem span={4}>
              <ReadOnlyValue
                label="Arayan"
                value={request.account?.name ?? request.callerName}
                {...(request.account === null
                  ? {}
                  : { onOpen: open("customer", request.account.id) })}
              />
            </FormGridItem>
            <FormGridItem span={4}>
              <ReadOnlyValue
                label="Telefon"
                value={request.phone === "" ? "–" : formatPhone(request.phone)}
              />
            </FormGridItem>
            <FormGridItem span={4}>
              <ReadOnlyValue
                label="Uygun zaman"
                value={
                  REQUEST_WINDOWS.find((each) => each.value === request.window)
                    ?.label ?? "Fark etmez"
                }
              />
            </FormGridItem>
            <FormGridItem span={12}>
              <ReadOnlyValue label="Adres" value={request.address} />
            </FormGridItem>
            <FormGridItem span={12}>
              {request.object === null ? (
                // The caller's words, no record of the program: no link to open.
                <ReadOnlyValue
                  label={`${term("object")} bilgisi`}
                  value={request.device === "" ? "–" : request.device}
                />
              ) : (
                <ReadOnlyValue
                  label={term("object")}
                  value={
                    request.device === "" ? request.object.code : request.device
                  }
                  onOpen={open("object", request.object.id)}
                />
              )}
            </FormGridItem>
            <FormGridItem span={12}>
              <ReadOnlyValue label="Şikâyet" value={request.description} />
            </FormGridItem>
            {request.callbackDueAt === null ? null : (
              <FormGridItem span={6}>
                <ReadOnlyValue
                  label="Geri aranacak"
                  value={formatDateTime(request.callbackDueAt)}
                />
              </FormGridItem>
            )}
            {request.lostReason === "" ? null : (
              <FormGridItem span={6}>
                <ReadOnlyValue
                  label="Kayıp nedeni"
                  value={request.lostReason}
                />
              </FormGridItem>
            )}
            {request.workOrder === null ? null : (
              <FormGridItem span={6}>
                <ReadOnlyValue
                  label={workOrderWord}
                  value={request.workOrder.code}
                  onOpen={open("work-order", request.workOrder.id)}
                />
              </FormGridItem>
            )}
            {request.quote === null ? null : (
              <FormGridItem span={6}>
                <ReadOnlyValue
                  label="Teklif"
                  value={request.quote.number ?? "Taslak"}
                  onOpen={open("quote", request.quote.id)}
                />
              </FormGridItem>
            )}
          </FormGrid>
        </ContentCard>
        <ContentCard title="Öncelik">
          <FormGrid>
            <FormGridItem span={4}>
              <ReadOnlyValue
                label="Derece"
                value={<GradeBadge grade={explained.grade} />}
              />
            </FormGridItem>
            <FormGridItem span={4}>
              <ReadOnlyValue label="Puan" value={String(explained.score)} />
            </FormGridItem>
            <FormGridItem span={4}>
              <ReadOnlyValue
                label="Bekleme"
                value={`${waitedText(explained.waitingHours)} (${String(explained.waitingPoints)} puan)`}
              />
            </FormGridItem>
            <FormGridItem span={12}>
              <ReadOnlyValue
                label="Kurallar"
                value={
                  explained.rules.length === 0
                    ? "Eşleşen kural yok"
                    : explained.rules
                        .map(
                          (rule) =>
                            `${rule.description} (${String(rule.points)} puan)`
                        )
                        .join(", ")
                }
              />
            </FormGridItem>
            {explained.isOverridden ? (
              <FormGridItem span={12}>
                <ReadOnlyValue
                  label="Elle verilen derecenin gerekçesi"
                  value={explained.overrideReason}
                />
              </FormGridItem>
            ) : null}
          </FormGrid>
        </ContentCard>
      </>
    );
  return (
    <>
      <RecordPage
        title={
          request === null
            ? term("request")
            : `${request.account?.name ?? request.callerName} · ${request.description}`
        }
        reference={request?.code ?? term("request")}
        back={{
          label: term("request.plural"),
          onClick: () => navigation.navigate({ view: "calls" }),
        }}
        {...(request === null
          ? {}
          : {
              meta:
                request.enteredOn === null
                  ? `${request.code} · ${formatDateTime(request.receivedAt)}`
                  : `${request.code} · ${formatDate(request.receivedAt)} · ${formatDate(request.enteredOn)} tarihinde girildi`,
              status: {
                label: statusLabel(request, workOrderWord),
                tone: REQUEST_STATUSES[request.status].tone,
              },
              nextStep:
                request.quote !== null
                  ? {
                      label: "Teklifi aç",
                      onClick: () =>
                        navigation.navigate({
                          view: "quote",
                          id: (request.quote as { id: string }).id,
                        }),
                    }
                  : request.workOrder !== null
                    ? {
                        label: `${workOrderWord}ni aç`,
                        onClick: () =>
                          navigation.navigate({
                            view: "work-order",
                            id: (request.workOrder as { id: string }).id,
                          }),
                      }
                    : {
                        label: `${workOrderWord}ne çevir`,
                        onClick: () => setDialog("convert"),
                        isDisabled: !active,
                        disabledReason: `Kaybedilen çağrı ${workOrderWord.toLocaleLowerCase("tr-TR")}ne çevrilmez.`,
                      },
            })}
        secondaryActions={
          active
            ? [
                {
                  id: "callback",
                  label: "Geri aranacak",
                  onSelect: () => setDialog("callback"),
                },
              ]
            : []
        }
        actions={[
          ...(active
            ? [
                {
                  id: "appointment",
                  label: "Randevu bekliyor",
                  onSelect: () => awaitAppointment(),
                },
                ...(hasQuotes
                  ? [
                      {
                        id: "quote",
                        label: "Teklif hazırla",
                        onSelect: () => toQuote(),
                      },
                    ]
                  : []),
                {
                  id: "priority",
                  label: "Önceliği değiştir",
                  onSelect: () => setDialog("priority"),
                },
                {
                  id: "lost",
                  label: "Kaybedildi",
                  onSelect: () => setDialog("lost"),
                },
              ]
            : []),
          {
            id: "remove",
            label: "Çağrıyı sil",
            isDanger: true,
            onSelect: () => setDialog("remove"),
          },
        ]}
        isLoading={load.isLoading && load.data === null}
        error={load.error}
        onRetry={load.reload}
        testId="call"
        tabs={[
          { id: "summary", label: "Özet", content: summary, frame: "cards" },
        ]}
      />
      {request !== null && dialog === "convert" ? (
        <ConvertDialog
          request={request}
          onClose={() => setDialog(null)}
          onConverted={(workOrder) =>
            land({ view: "work-order", id: workOrder })
          }
        />
      ) : null}
      {request !== null && dialog === "callback" ? (
        <CallbackDialog
          request={request}
          onClose={() => setDialog(null)}
          onDone={reload}
        />
      ) : null}
      {request !== null && dialog === "lost" ? (
        <LostDialog
          request={request}
          onClose={() => setDialog(null)}
          onDone={reload}
        />
      ) : null}
      {request !== null && dialog === "priority" ? (
        <PriorityDialog
          request={request}
          onClose={() => setDialog(null)}
          onDone={reload}
        />
      ) : null}
      {request !== null && dialog === "remove" ? (
        <ConfirmDialog
          isOpen
          title="Çağrı silinsin mi?"
          description={`${request.code} çağrılardan kalkar.`}
          confirmLabel="Çağrıyı sil"
          variant="destructive"
          onClose={() => setDialog(null)}
          onConfirm={remove}
        />
      ) : null}
    </>
  );
};

export { CallPage, CallsPage };
