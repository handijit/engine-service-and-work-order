import { EVERY_DAY, parsePrice } from "@handijitcom/app-kit";
import type { Period } from "@handijitcom/app-kit";
import {
  ContentCard,
  ListPage,
  Page,
  PatternState,
  RecordPage,
  TableCard,
  useLanding,
  useNavigation,
  WriteButton,
  WriteFormDialog,
  useTabState,
} from "@handijitcom/app-kit/react";
import {
  STAFF_EXPENSE_PAYER_OPTIONS,
  STAFF_EXPENSE_TYPE_OPTIONS,
  STAFF_PAYMENT_KIND_OPTIONS,
  STAFF_PAYMENT_METHOD_OPTIONS,
  monthLabel,
} from "@handijitcom/engine-service-and-work-order";
import {
  Button,
  Checkbox,
  ChipGroup,
  ConfirmDialog,
  DataTable,
  Field,
  FormGrid,
  FormGridItem,
  formatDate,
  formatMoney,
  Input,
  ReadOnlyValue,
  Select,
  StatStrip,
  StatusBadge,
  toast,
  TotalsList,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { StatusTone } from "@handijitcom/ui";
import { textCell } from "@handijitcom/ui/table-cells";
import type { ReactElement } from "react";
import { Fragment, useState } from "react";

import {
  usePageTab,
  DayField,
  isNarrowed,
  periodDays,
  Reference,
  sayError,
  todayIso,
  useCellSave,
  useLoad,
  useOpen,
  useService,
} from "../kit";
import { PeriodFilter } from "../list-filter";
import { ServiceRecordDialog } from "../record-dialog";
import { panelOf, panelTabs } from "../panels";
import type { PagePanel } from "../panels";
import { amountText, filledColumns } from "./job-columns";
import { PrimRulesSection } from "./prim-rules";
import type { ServiceRoute } from "../routes";

/** A row of the list, `personnel.summary`'s. */
type StaffRow = {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly title: string;
  readonly monthlySalary: number | null;
  readonly entitlement: number;
  readonly paid: number;
  readonly remaining: number;
  /** The jobs the person worked on in the month, what that work came to without VAT, and the last. */
  readonly jobs: number;
  readonly work: number;
  readonly lastJobOn: string | null;
};
type Summary = {
  readonly month: string;
  readonly rows: readonly StaffRow[];
  readonly counts: { readonly active: number; readonly left: number };
};

/** A person's page, `personnel.person`'s. */
type Person = {
  readonly card: {
    readonly id: string;
    readonly version: number;
    readonly name: string;
    readonly title: string;
    readonly phone: string;
    readonly skills: readonly { readonly id: string; readonly name: string }[];
    readonly user: string | null;
    readonly status: string;
    readonly hiredOn: string | null;
    readonly leftOn: string | null;
  };
  readonly salaries: readonly {
    readonly id: string;
    readonly version: number;
    readonly validFrom: string;
    readonly amount: number;
    readonly note: string;
  }[];
  readonly monthlySalary: number | null;
  readonly resource: {
    readonly id: string;
    readonly version: number;
    readonly name: string;
    readonly dailyCapacityMin: number | null;
    readonly status: string;
  } | null;
  readonly figures: Figures;
};
type Figures = {
  readonly month: string;
  readonly entitlement: number;
  readonly paid: number;
  readonly businessExpenses: number;
  readonly remaining: number;
  readonly carried: number;
};

/** A movement of the account, `personnel.ledger`'s. */
type Movement = {
  readonly id: string | null;
  readonly version: number | null;
  readonly kind: string;
  readonly kindLabel: string;
  readonly date: string;
  readonly month: string;
  readonly description: string;
  readonly expenseType: string;
  readonly paymentMethod: string | null;
  readonly amount: number;
  readonly signed: number;
  readonly remaining: number;
  readonly isRemovable: boolean;
};
type Ledger = {
  readonly opening: number;
  readonly rows: readonly Movement[];
  readonly totals: {
    readonly entitlement: number;
    readonly paid: number;
    readonly businessExpenses: number;
    readonly remaining: number;
  };
};

/** A person's prim of a period, `personnel.commission`'s. */
type Prim = {
  readonly periodId: string;
  readonly label: string;
  readonly status: string;
  readonly payableAmount: number;
  readonly workOrders: readonly {
    readonly reference: string;
    readonly workOrderId: string | null;
    readonly baseAmount: number;
    readonly amount: number;
  }[];
};

/** A period's status by its meaning: computed and waiting for the approval, approved. */
const PERIOD_STATUS: Readonly<
  Record<string, { label: string; tone: StatusTone }>
> = {
  open: { label: "Hesaplanmadı", tone: "neutral" },
  computed: { label: "Onay bekliyor", tone: "warning" },
  in_approval: { label: "Onay bekliyor", tone: "warning" },
  approved: { label: "Onaylandı", tone: "success" },
  paid: { label: "Onaylandı", tone: "success" },
};
const periodStatus = (status: string): { label: string; tone: StatusTone } =>
  PERIOD_STATUS[status] ?? { label: status, tone: "neutral" };

/** This month (`YYYY-MM`) on the company's wall clock. */
const thisMonth = (): string => todayIso().slice(0, 7);

/** The month `count` months after `month` (before it when negative). */
const shift = (month: string, count: number): string => {
  const [year, number] = month.split("-").map(Number) as [number, number];
  const date = new Date(Date.UTC(year, number - 1 + count, 1));
  return date.toISOString().slice(0, 7);
};

/** The months a picker offers: the last two years up to next month, newest first. */
const monthOptions = (): { value: string; label: string }[] =>
  Array.from({ length: 25 }, (_, index) => shift(thisMonth(), 1 - index)).map(
    (month) => ({ value: month, label: monthLabel(month) })
  );

/** What is left in words: a negative remaining is what the person owes the business. */
const remainingText = (remaining: number): string =>
  remaining < 0 ? `${formatMoney(-remaining)} borç` : formatMoney(remaining);

/** A lira amount typed by the user ("1.250,00") in kuruş, or null. */
const kurusOf = (text: string): number | null => {
  const price = parsePrice(text);
  return price === null ? null : Math.round(price / 100);
};

/** The month picker of the page's header. */
const MonthPicker = ({
  value,
  onChange,
}: {
  readonly value: string;
  readonly onChange: (month: string) => void;
}): ReactElement => (
  // As wide as a filter of the toolbar: "Aralık 2026" is read whole.
  <div className="hd-service-filters">
    <Select<string>
      label="Ay"
      size="sm"
      align="end"
      options={monthOptions()}
      value={value}
      onChange={onChange}
      testId="month-picker"
    />
  </div>
);

/** The dialogs a page of Personel opens. */
type Dialog =
  | { readonly kind: "payment"; readonly staff?: string }
  | { readonly kind: "expense"; readonly staff?: string }
  | { readonly kind: "adjust"; readonly staff: string }
  | { readonly kind: "new" };

/**
 * Personel (ListPage; program-docs `ux/oto-servis.md` section 1.1): the staff of a month, those
 * who work here or those who left, each with the salary in effect, the month's entitlement and
 * payments and what is left (kalan alacak). Ödeme yap is the page's action; ⋯ adds an expense,
 * computes the month's prim (with the commission module) or a new person.
 */
const PersonnelPage = ({
  tab: initial,
}: {
  readonly tab?: string;
}): ReactElement => {
  const { call, has } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const open = useOpen();
  const land = useLanding<ServiceRoute>();
  // After the states: how a job's prim is counted (TASARIM section 2).
  const panels: readonly PagePanel[] = has("commission")
    ? [{ id: "rules", label: "Kurallar", content: <PrimRulesSection /> }]
    : [];
  const panel = panels.find((each) => each.id === initial);
  // The route holds the tab: it changes once unsaved rules are asked about.
  const tab = panel?.id ?? (initial === "left" ? "left" : "active");
  const [month, setMonth] = useState(thisMonth());
  const [search, setSearch] = useTabState("search", "");
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [round, setRound] = useState(0);
  const load = useLoad(
    () =>
      call<Summary>("personnel.summary", {
        month,
        status: tab === "left" ? "left" : "active",
        ...(search.trim() === "" ? {} : { search: search.trim() }),
      }),
    [month, tab, search, round]
  );
  const rows = load.data?.rows ?? [];
  const save = useCellSave("staff.employee", load.reload);
  const saved = (): void => {
    setDialog(null);
    setRound((value) => value + 1);
  };
  const total = rows.reduce(
    (sum, row) => ({
      entitlement: sum.entitlement + row.entitlement,
      paid: sum.paid + row.paid,
      remaining: sum.remaining + row.remaining,
    }),
    { entitlement: 0, paid: 0, remaining: 0 }
  );
  return (
    <>
      <ListPage
        title="Personel"
        // Every tab has the line: the strip under it stays where it is.
        subtitle={
          panel === undefined
            ? `${monthLabel(month)}: her kişinin hak ettiği, aldığı ve kalan alacağı.`
            : "Primin nasıl hesaplandığı."
        }
        {...(panel === undefined
          ? {
              primaryAction: {
                label: "Ödeme yap",
                isNew: true,
                onClick: () => setDialog({ kind: "payment" }),
              },
              actions: (
                <MonthPicker
                  value={month}
                  onChange={(chosen) => setMonth(chosen ?? thisMonth())}
                />
              ),
              moreActions: [
                {
                  id: "expense",
                  label: "Masraf ekle",
                  onSelect: () => setDialog({ kind: "expense" }),
                },
                ...(has("commission")
                  ? [
                      {
                        id: "commission",
                        label: "Ayın primini hesapla",
                        onSelect: () =>
                          navigation.navigate({ view: "commission-month" }),
                      },
                    ]
                  : []),
                {
                  id: "new",
                  label: "Yeni personel",
                  onSelect: () => setDialog({ kind: "new" }),
                },
              ],
            }
          : {})}
        tabs={{
          items: [
            {
              id: "active",
              label: "Çalışanlar",
              count: load.data?.counts.active ?? null,
            },
            {
              id: "left",
              label: "Ayrılanlar",
              count: load.data?.counts.left ?? null,
            },
            ...panelTabs(panels),
          ],
          activeId: tab,
          onChange: (id) => {
            navigation.replace({ view: "staff", tab: id });
          },
        }}
        {...panelOf(panel)}
        search={{
          value: search,
          onChange: setSearch,
          placeholder: "Ad ya da görev",
        }}
        isLoading={load.isLoading && load.data === null}
        error={load.error}
        onRetry={load.reload}
        isEmpty={rows.length === 0}
        isFiltered={search !== ""}
        onClearFilter={() => setSearch("")}
        empty={
          tab === "left"
            ? {
                title: "Ayrılan personel yok.",
                description:
                  "İşten ayrılan kişi Bilgiler'den işaretlenir; kaydı burada kalır.",
              }
            : {
                title: "Personel yok.",
                description:
                  "Personelinizi ve aylık net maaşlarını ekleyin; hesapları burada tutulur.",
                action: {
                  label: "Yeni personel",
                  onClick: () => setDialog({ kind: "new" }),
                },
              }
        }
        footer={{
          count: `${String(rows.length)} kişi · kalan alacak toplamı ${remainingText(total.remaining)}`,
          hint: "Satıra tıklayınca kişinin sayfası açılır.",
        }}
        testId="personnel"
      >
        <DataTable<StaffRow>
          label="Personel"
          rows={rows}
          getRowKey={(row) => row.id}
          onRowActivate={(row) =>
            navigation.navigate({ view: "person", id: row.id })
          }
          columns={filledColumns<StaffRow>(rows, [
            {
              key: "name",
              label: "Ad",
              className: "hd-service-name",
              isAlwaysVisible: true,
              render: (row) => (
                <Reference text={row.name} onOpen={open("person", row.id)} />
              ),
            },
            {
              key: "title",
              label: "Görev",
              render: (row) => row.title,
              edit: textCell({
                placeholder: "Görev yazın",
                value: (row) => row.title,
                onSave: (row, title) => save(row, { title: title || null }),
              }),
            },
            {
              key: "salary",
              label: "Aylık net maaş",
              // A salary has the month it begins in: it is changed on the person's page.
              // "–" without a salary: a numeric column, not a bare amount (qa format.money).
              isNumeric: true,
              readOnly: "page",
              render: (row) =>
                row.monthlySalary === null
                  ? "–"
                  : formatMoney(row.monthlySalary),
            },
            {
              key: "entitlement",
              label: "Bu ay hak edilen",
              isMoney: true,
              readOnly: "computed",
              render: (row) => amountText(row.entitlement),
            },
            {
              key: "paid",
              label: "Bu ay ödenen",
              isMoney: true,
              readOnly: "computed",
              render: (row) => amountText(row.paid),
            },
            {
              key: "remaining",
              label: "Kalan alacak",
              // "X TL borç" when the person owes: words, not a bare amount.
              isNumeric: true,
              readOnly: "computed",
              isAlwaysVisible: true,
              render: (row) => remainingText(row.remaining),
            },
            {
              key: "jobs",
              label: "Bu ay yaptığı iş",
              isNumeric: true,
              readOnly: "computed",
              isFilled: (row) => row.jobs !== 0,
              render: (row) => (row.jobs === 0 ? "–" : String(row.jobs)),
            },
            {
              key: "work",
              isWrapped: true,
              className: "hd-service-words",
              label: "İşçilik (KDV hariç)",
              isNumeric: true,
              readOnly: "computed",
              isFilled: (row) => row.work !== 0,
              render: (row) => (row.work === 0 ? "–" : formatMoney(row.work)),
            },
            {
              key: "last",
              label: "Bu ayki son işi",
              className: "hd-service-nowrap",
              isFilled: (row) => row.lastJobOn !== null,
              render: (row) =>
                row.lastJobOn === null ? "–" : formatDate(row.lastJobOn),
            },
          ])}
        />
      </ListPage>
      <PersonnelDialogs
        dialog={dialog}
        onClose={() => setDialog(null)}
        onSaved={saved}
        onCreated={(id) => {
          setDialog(null);
          land({ view: "person", id });
        }}
      />
    </>
  );
};

/** The dialog open on a page of Personel, if any. */
const PersonnelDialogs = ({
  dialog,
  onClose,
  onSaved,
  onCreated,
}: {
  readonly dialog: Dialog | null;
  readonly onClose: () => void;
  readonly onSaved: () => void;
  readonly onCreated?: (id: string) => void;
}): ReactElement | null => {
  if (dialog === null) return null;
  switch (dialog.kind) {
    case "payment":
      return (
        <PaymentDialog
          {...(dialog.staff === undefined ? {} : { staff: dialog.staff })}
          onClose={onClose}
          onSaved={onSaved}
        />
      );
    case "expense":
      return (
        <ExpenseDialog
          {...(dialog.staff === undefined ? {} : { staff: dialog.staff })}
          onClose={onClose}
          onSaved={onSaved}
        />
      );
    case "adjust":
      return (
        <AdjustDialog
          staff={dialog.staff}
          onClose={onClose}
          onSaved={onSaved}
        />
      );
    case "new":
      return (
        <NewStaffDialog
          onClose={onClose}
          onCreated={onCreated ?? (() => onSaved())}
        />
      );
  }
};

/** The person field of a dialog opened from the list: the staff who work here. */
const StaffField = ({
  value,
  onChange,
}: {
  readonly value: string;
  readonly onChange: (staff: string) => void;
}): ReactElement => {
  const { call } = useService();
  const staff = useLoad(
    () => call<Summary>("personnel.summary", { status: "active" }),
    []
  );
  return (
    <Field label="Personel" isRequired>
      {(props) => (
        <Select<string>
          {...props}
          label="Personel"
          placeholder="Kişiyi seçin"
          options={(staff.data?.rows ?? []).map((row) => ({
            value: row.id,
            label: row.name,
          }))}
          value={value === "" ? null : value}
          onChange={onChange}
        />
      )}
    </Field>
  );
};

/** The chips of a dialog: one choice of a few. */
const Chips = ({
  label,
  options,
  value,
  onChange,
}: {
  readonly label: string;
  readonly options: readonly {
    readonly value: string;
    readonly label: string;
  }[];
  readonly value: string;
  readonly onChange: (value: string) => void;
}): ReactElement => (
  <Field label={label} isRequired>
    {(props) => (
      <ChipGroup<string>
        id={props.id}
        label={label}
        options={options.map((option) => ({
          value: option.value,
          label: option.label,
        }))}
        value={value}
        onChange={(chosen) => {
          if (chosen !== null) onChange(chosen);
        }}
      />
    )}
  </Field>
);

/** An amount field in lira ("1.250,00"). */
const AmountField = ({
  label = "Tutar (TL)",
  value,
  onChange,
  hint,
}: {
  readonly label?: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly hint?: string;
}): ReactElement => (
  <Field label={label} isRequired {...(hint === undefined ? {} : { hint })}>
    {(props) => (
      <Input
        {...props}
        inputMode="decimal"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    )}
  </Field>
);

/**
 * Ödeme yap (FormDialog 480): the person, an advance or partial payment or a salary payment
 * (which suggests what is left), the amount, the day and Nakit (out of the till) or Havale (out of
 * the bank).
 */
const PaymentDialog = ({
  staff: fixed,
  onClose,
  onSaved,
}: {
  readonly staff?: string;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { ask, call } = useService();
  const [staff, setStaff] = useState(fixed ?? "");
  const [kind, setKind] = useState<string>("advance");
  const [typed, setTyped] = useState<string | null>(null);
  const [date, setDate] = useState(todayIso());
  const [method, setMethod] = useState<string>("cash");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  // A salary payment suggests what is left at the end of the payment's month.
  const isSalary = kind === "salary_payment";
  const month = date.slice(0, 7);
  const owed = useLoad(
    () =>
      staff === "" || !isSalary || month === ""
        ? Promise.resolve(null)
        : call<Person>("personnel.person", { staff, month }).then(
            ({ figures }) => figures.remaining
          ),
    [staff, isSalary, month]
  );
  // Never the one of the person, the kind or the month before it.
  const left = owed.isLoading ? null : owed.data;
  const amount =
    typed ??
    (left !== null && left > 0 ? formatMoney(left).replace(/\s*TL$/u, "") : "");
  const submit = async (): Promise<void> => {
    const kurus = kurusOf(amount);
    if (staff === "") {
      setError("Ödeme yapılacak kişiyi seçin.");
      return;
    }
    if (kurus === null || kurus <= 0) {
      setError("Tutarı yazın (ör. 5.000,00).");
      return;
    }
    setSaving(true);
    try {
      const paid = await ask("personnel.payment.record", {
        staff,
        kind,
        amount: kurus,
        date,
        method,
      });
      if (paid === undefined) {
        setSaving(false);
        return;
      }
      toast.success(
        `${formatMoney(kurus)} ödendi; ${method === "cash" ? "Kasa'dan" : "Banka'dan"} çıktı.`
      );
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
      title="Ödeme yap"
      submitLabel="Ödemeyi kaydet"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      reads={[owed]}
      size="compact"
      testId="staff-payment"
    >
      <FormGrid>
        {fixed === undefined ? (
          <FormGridItem span={12}>
            <StaffField value={staff} onChange={setStaff} />
          </FormGridItem>
        ) : null}
        <FormGridItem span={12}>
          <Chips
            label="Tür"
            options={STAFF_PAYMENT_KIND_OPTIONS}
            value={kind}
            onChange={setKind}
          />
        </FormGridItem>
        <FormGridItem span={6}>
          <AmountField
            value={amount}
            onChange={setTyped}
            {...(left !== null
              ? {
                  hint:
                    left < 0
                      ? `Personelin borcu ${formatMoney(-left)}.`
                      : `Kalan alacak ${formatMoney(left)}.`,
                }
              : {})}
          />
        </FormGridItem>
        <FormGridItem span={6}>
          <DayField label="Gün" isRequired value={date} onChange={setDate} />
        </FormGridItem>
        <FormGridItem span={12}>
          <Chips
            label="Ödeme şekli"
            options={STAFF_PAYMENT_METHOD_OPTIONS}
            value={method}
            onChange={setMethod}
          />
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

/**
 * Masraf ekle (FormDialog 480): the person, who paid (the business: a staff cost that leaves what
 * the person is owed as it is, out of the till or the bank; the person out of pocket: owed back),
 * what for, the amount and the day.
 */
const ExpenseDialog = ({
  staff: fixed,
  onClose,
  onSaved,
}: {
  readonly staff?: string;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { ask } = useService();
  const [staff, setStaff] = useState(fixed ?? "");
  const [paidBy, setPaidBy] = useState<string>("business");
  const [type, setType] = useState<string>("meal");
  const [isTypeChosen, setTypeChosen] = useState(false);
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(todayIso());
  const [method, setMethod] = useState<string>("cash");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const isBusiness = paidBy === "business";
  const submit = async (): Promise<void> => {
    const kurus = kurusOf(amount);
    if (staff === "") {
      setError("Masrafın kimin için yapıldığını seçin.");
      return;
    }
    if (kurus === null || kurus <= 0) {
      setError("Tutarı yazın (ör. 400,00).");
      return;
    }
    setSaving(true);
    try {
      const spent = await ask("personnel.expense.record", {
        staff,
        paidBy,
        expenseType: type,
        amount: kurus,
        date,
        ...(isBusiness ? { method } : {}),
        ...(note.trim() === "" ? {} : { description: note.trim() }),
      });
      if (spent === undefined) {
        setSaving(false);
        return;
      }
      toast.success(
        isBusiness
          ? `${formatMoney(kurus)} masraf yazıldı; kalan alacak değişmedi.`
          : `${formatMoney(kurus)} kalan alacağa eklendi.`
      );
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
      title="Masraf ekle"
      submitLabel="Masrafı kaydet"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      size="compact"
      testId="staff-expense"
    >
      <FormGrid>
        {fixed === undefined ? (
          <FormGridItem span={12}>
            <StaffField value={staff} onChange={setStaff} />
          </FormGridItem>
        ) : null}
        <FormGridItem span={12}>
          <Chips
            label="Kim ödedi"
            options={STAFF_EXPENSE_PAYER_OPTIONS}
            value={paidBy}
            onChange={(chosen) => {
              setPaidBy(chosen);
              // What the person pays out of pocket is almost always a job's expense, what the
              // business pays a meal: the type follows the payer until it is chosen (G11).
              if (!isTypeChosen) setType(chosen === "staff" ? "job" : "meal");
            }}
          />
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label="Masraf türü" isRequired>
            {(props) => (
              <Select<string>
                {...props}
                label="Masraf türü"
                options={STAFF_EXPENSE_TYPE_OPTIONS.map((option) => ({
                  value: option.value,
                  label: option.label,
                }))}
                value={type}
                onChange={(chosen) => {
                  setType(chosen);
                  setTypeChosen(true);
                }}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={6}>
          <AmountField value={amount} onChange={setAmount} />
        </FormGridItem>
        <FormGridItem span={6}>
          <DayField label="Gün" isRequired value={date} onChange={setDate} />
        </FormGridItem>
        {isBusiness ? (
          <FormGridItem span={12}>
            <Chips
              label="Ödeme şekli"
              options={STAFF_PAYMENT_METHOD_OPTIONS}
              value={method}
              onChange={setMethod}
            />
          </FormGridItem>
        ) : null}
        <FormGridItem span={12}>
          <Field
            label="Açıklama"
            hint={
              isBusiness
                ? "Kalan alacağı değiştirmez."
                : "Kalan alacağa eklenir."
            }
          >
            {(props) => (
              <Input
                {...props}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

/**
 * Düzelt (FormDialog 480): a month, a signed amount and its reason (a prorated month, an opening
 * balance); it adds to or takes from what the person is owed, no money moves.
 */
const AdjustDialog = ({
  staff,
  onClose,
  onSaved,
}: {
  readonly staff: string;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call } = useService();
  const [month, setMonth] = useState(thisMonth());
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const submit = async (): Promise<void> => {
    const negative = amount.trim().startsWith("-");
    const kurus = kurusOf(amount.trim().replace(/^[-+]\s*/u, ""));
    if (kurus === null || kurus === 0) {
      setError(
        "Tutarı yazın; eksi tutar kalan alacaktan düşer (ör. -2.500,00)."
      );
      return;
    }
    if (note.trim() === "") {
      setError("Düzeltmenin nedenini yazın.");
      return;
    }
    setSaving(true);
    try {
      await call("personnel.adjust", {
        staff,
        month,
        amount: negative ? -kurus : kurus,
        description: note.trim(),
      });
      toast.success("Düzeltme kaydedildi.");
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
      title="Düzelt"
      submitLabel="Düzeltmeyi kaydet"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      size="compact"
      testId="staff-adjust"
    >
      <FormGrid>
        <FormGridItem span={6}>
          <Field label="Ay" isRequired>
            {(props) => (
              <Select<string>
                {...props}
                label="Ay"
                options={monthOptions()}
                value={month}
                onChange={setMonth}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={6}>
          <AmountField
            label="Tutar (TL, artı ya da eksi)"
            value={amount}
            onChange={setAmount}
          />
        </FormGridItem>
        <FormGridItem span={12}>
          <Field
            label="Açıklama"
            isRequired
            hint="Kıst maaş, açılış bakiyesi ya da başka bir düzeltme."
          >
            {(props) => (
              <Input
                {...props}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

/**
 * Yeni personel (FormDialog 640): the name, the phone, the title, the day of joining and the
 * monthly net salary from that month; someone who works on the jobs is an usta in the plan.
 */
const NewStaffDialog = ({
  onClose,
  onCreated,
}: {
  readonly onClose: () => void;
  readonly onCreated: (id: string) => void;
}): ReactElement => {
  const { call, term } = useService();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [title, setTitle] = useState(term("resource"));
  const [hiredOn, setHiredOn] = useState(todayIso());
  const [salary, setSalary] = useState("");
  const [isPlanned, setPlanned] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const submit = async (): Promise<void> => {
    const kurus = salary.trim() === "" ? 0 : kurusOf(salary);
    if (name.trim() === "") {
      setError("Adını ve soyadını yazın.");
      return;
    }
    if (kurus === null || kurus < 0) {
      setError("Aylık net maaşı yazın (ör. 30.000,00).");
      return;
    }
    setSaving(true);
    try {
      const created = await call<{ id: string }>("personnel.staff.create", {
        name: name.trim(),
        ...(phone.trim() === "" ? {} : { phone: phone.trim() }),
        ...(title.trim() === "" ? {} : { title: title.trim() }),
        hiredOn,
        salary: kurus,
        isPlanned,
      });
      toast.success(`${name.trim()} eklendi.`);
      onCreated(created.id);
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="Yeni personel"
      submitLabel="Personeli ekle"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      size="standard"
      testId="staff-new"
    >
      <FormGrid>
        <FormGridItem span={6}>
          <Field label="Ad soyad" isRequired>
            {(props) => (
              <Input
                {...props}
                autoFocus
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={6}>
          <Field label="Telefon">
            {(props) => (
              <Input
                {...props}
                inputMode="tel"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={6}>
          <Field label="Görev">
            {(props) => (
              <Input
                {...props}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={6}>
          <DayField
            label="İşe giriş"
            isRequired
            value={hiredOn}
            onChange={setHiredOn}
          />
        </FormGridItem>
        <FormGridItem span={6}>
          <AmountField
            label="Aylık net maaş (TL)"
            value={salary}
            onChange={setSalary}
            hint="İşe girdiği aydan başlar; ay ortasında girene de tam ay yazılır, fark Düzelt ile girilir."
          />
        </FormGridItem>
        <FormGridItem span={12}>
          <Checkbox
            label={`${term("resource")} olarak çalışır (takvimde planlanır)`}
            checked={isPlanned}
            onChange={(event) => setPlanned(event.target.checked)}
          />
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

/** Maaşı değiştir (FormDialog 480): the new monthly net salary and the month it starts. */
const SalaryDialog = ({
  staff,
  salaries,
  onClose,
  onSaved,
}: {
  readonly staff: string;
  readonly salaries: Person["salaries"];
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call } = useService();
  const [month, setMonth] = useState(thisMonth());
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const submit = async (): Promise<void> => {
    const kurus = kurusOf(amount);
    if (kurus === null || kurus < 0) {
      setError("Aylık net maaşı yazın (ör. 32.000,00).");
      return;
    }
    // The salary already set from that month is replaced.
    const same = salaries.find((salary) => salary.validFrom === month);
    setSaving(true);
    try {
      await call("personnel.pay.set", {
        staff,
        validFrom: month,
        amount: kurus,
        ...(same === undefined ? {} : { version: same.version }),
      });
      toast.success(`Maaş ${monthLabel(month)}'dan başlar.`);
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
      title="Maaşı değiştir"
      submitLabel="Maaşı kaydet"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      size="compact"
      testId="staff-salary"
    >
      <FormGrid>
        <FormGridItem span={6}>
          <AmountField
            label="Aylık net maaş (TL)"
            value={amount}
            onChange={setAmount}
          />
        </FormGridItem>
        <FormGridItem span={6}>
          <Field label="Başladığı ay" isRequired>
            {(props) => (
              <Select<string>
                {...props}
                label="Başladığı ay"
                options={monthOptions()}
                value={month}
                onChange={setMonth}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

/**
 * The staff card's fields Bilgiler edits (`staff.employee`). The user link is shown, not typed:
 * it is the user's id, set where the users are kept.
 */
const CARD_FIELDS = ["name", "title", "phone", "hired_on", "active"] as const;
/** The usta's fields in the plan (`planning.resource`). */
const RESOURCE_FIELDS = ["daily_capacity_min", "status"] as const;

/** The three figures of a month: entitlement, paid and what is left (or the person's debt). */
const FiguresCard = ({
  figures,
}: {
  readonly figures: Figures;
}): ReactElement => (
  <ContentCard title={monthLabel(figures.month)} testId="staff-figures">
    <StatStrip
      variant="page"
      aria-label="Ayın özeti"
      items={[
        { value: formatMoney(figures.entitlement), label: "Hak edilen" },
        { value: formatMoney(figures.paid), label: "Ödenen" },
        figures.remaining < 0
          ? {
              value: formatMoney(-figures.remaining),
              label: "Personelin borcu",
            }
          : {
              value: formatMoney(figures.remaining),
              label: "Kalan alacak",
              ...(figures.carried === 0
                ? {}
                : {
                    hint: `Önceki aylardan devreden ${remainingText(figures.carried)}`,
                  }),
            },
      ]}
    />
  </ContentCard>
);

/** A read-only fact of Bilgiler (ui's `ReadOnlyValue`). */
const Fact = ({
  label,
  children,
}: {
  readonly label: string;
  readonly children: string;
}): ReactElement => (
  <FormGridItem span={4}>
    <ReadOnlyValue label={label} value={children} />
  </FormGridItem>
);

/**
 * A person (RecordPage): the account of a month (Hesap: the three figures, the movements with the
 * running remaining), the prim of each period with its work orders (Prim, with the commission
 * module) and the card, the salaries and the usta (Bilgiler). Ödeme yap is the next step; the
 * statement prints beside it; ⋯ adds an expense, corrects or changes the salary.
 */
const PersonPage = ({
  id,
  tab: initial,
}: {
  readonly id: string;
  readonly tab?: string;
}): ReactElement => {
  const { call, has, print, lower, term } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const open = useOpen();
  const [tab, setTab] = usePageTab({ view: "person", id }, initial, "account");
  // Every day until the user narrows it; the figures are of the month those days end in.
  const [period, setPeriod] = useTabState<Period>("period", EVERY_DAY);
  const month = period.to?.slice(0, 7) ?? thisMonth();
  const [round, setRound] = useState(0);
  const [dialog, setDialog] = useState<
    | Dialog
    | { readonly kind: "salary" }
    | { readonly kind: "card" }
    | { readonly kind: "resource" }
    | { readonly kind: "remove"; readonly row: Movement }
    | null
  >(null);
  const person = useLoad(
    () =>
      call<Person>("personnel.person", {
        staff: id,
        month,
      }),
    [id, month, round]
  );
  const ledger = useLoad(
    () =>
      call<Ledger>("personnel.ledger", { staff: id, ...periodDays(period) }),
    [id, period.from, period.to, round]
  );
  const prim = useLoad(
    () =>
      has("commission")
        ? call<readonly Prim[]>("personnel.commission", { staff: id })
        : Promise.resolve([] as readonly Prim[]),
    [id, round]
  );
  const card = useLoad(
    () =>
      call<Record<string, unknown> & { id: string; version: number }>(
        "staff.employee:get",
        id
      ),
    [id, round]
  );
  const data = person.data;
  const saved = (): void => {
    setDialog(null);
    setRound((value) => value + 1);
  };
  // The newest on top, each with what was left after it.
  const movements = [...(ledger.data?.rows ?? [])].reverse();
  const isLeft = data?.card.status === "left";
  const tabs = [
    {
      id: "account",
      label: "Hesap",
      count: movements.filter((row) => row.id !== null).length,
      frame: "cards" as const,
      content: (
        <>
          {data === null ? null : <FiguresCard figures={data.figures} />}
          <TableCard
            title="Hareketler"
            toolbar={<PeriodFilter value={period} onChange={setPeriod} />}
            totals={
              ledger.data === null ? undefined : (
                <TotalsList
                  items={[
                    {
                      term: "Devreden",
                      description: remainingText(ledger.data.opening),
                    },
                    {
                      term: "Hak edilen",
                      description: formatMoney(ledger.data.totals.entitlement),
                    },
                    {
                      term: "Ödenen",
                      description: formatMoney(ledger.data.totals.paid),
                    },
                    {
                      term: "İşletme masrafı (kalanı değiştirmez)",
                      description: formatMoney(
                        ledger.data.totals.businessExpenses
                      ),
                    },
                    {
                      term:
                        ledger.data.totals.remaining < 0
                          ? "Personelin borcu"
                          : "Kalan alacak",
                      description: formatMoney(
                        Math.abs(ledger.data.totals.remaining)
                      ),
                      isTotal: true,
                    },
                  ]}
                />
              )
            }
            testId="staff-ledger"
          >
            <DataTable<Movement>
              label="Hareketler"
              rows={movements}
              getRowKey={(row) => row.id ?? `salary-${row.month}`}
              emptyMessage={
                isNarrowed(period)
                  ? "Bu tarihlerde hareket yok."
                  : "Henüz hareket yok."
              }
              columns={[
                {
                  key: "date",
                  label: "Gün",
                  render: (row) => formatDate(row.date),
                },
                {
                  key: "kind",
                  label: "Hareket",
                  isAlwaysVisible: true,
                  render: (row) => row.kindLabel,
                },
                {
                  key: "description",
                  isWrapped: true,
                  className: "hd-service-words",
                  label: "Açıklama",
                  render: (row) =>
                    [
                      row.expenseType,
                      row.paymentMethod ?? "",
                      row.description,
                      row.signed === 0 ? "kalanı değiştirmez" : "",
                    ]
                      .filter((part) => part !== "")
                      .join(" · ") || "–",
                },
                {
                  key: "amount",
                  label: "Tutar",
                  isMoney: true,
                  readOnly: "final",
                  // Never signed (TASARIM §9): the movement says owed or paid, the running
                  // remaining shows its effect.
                  render: (row) =>
                    formatMoney(Math.abs(row.signed) || Math.abs(row.amount)),
                },
                {
                  key: "remaining",
                  label: "Kalan alacak",
                  isNumeric: true,
                  readOnly: "computed",
                  isAlwaysVisible: true,
                  render: (row) => remainingText(row.remaining),
                },
                {
                  key: "remove",
                  srLabel: "Kaldır",
                  isPrintHidden: true,
                  // A prim comes from its approved month, the salary is accrued and a cancelled
                  // movement stays with its cancelling: none is removed here.
                  render: (row) =>
                    row.isRemovable ? (
                      <Button
                        type="button"
                        variant={UIVariant.SECONDARY}
                        size={UISize.SMALL}
                        onClick={() => setDialog({ kind: "remove", row })}
                      >
                        Sil
                      </Button>
                    ) : null,
                },
              ]}
            />
          </TableCard>
        </>
      ),
    },
    ...(has("commission")
      ? [
          {
            id: "prim",
            label: "Prim",
            count: (prim.data ?? []).length,
            frame: "cards" as const,
            content: (
              <TableCard
                title={`${term("resource")} primi`}
                footer="Prim, Ayın primini hesapla ile onaylanınca kişinin hesabına alacak olarak geçer."
                testId="staff-prim"
              >
                <DataTable<
                  Prim["workOrders"][number] & {
                    key: string;
                    period: string;
                    status: string;
                  }
                >
                  label={`${term("resource")} primi`}
                  rows={(prim.data ?? []).flatMap((period) =>
                    period.workOrders.map((order, index) => ({
                      ...order,
                      key: `${period.periodId}-${String(index)}`,
                      period: period.label,
                      status: period.status,
                    }))
                  )}
                  getRowKey={(row) => row.key}
                  emptyMessage="Bu kişinin primi henüz hesaplanmadı."
                  columns={[
                    {
                      key: "period",
                      label: "Ay",
                      render: (row) => row.period,
                    },
                    {
                      key: "order",
                      label: term("workOrder"),
                      isAlwaysVisible: true,
                      render: (row) => (
                        <Reference
                          text={row.reference}
                          onOpen={open("work-order", row.workOrderId)}
                        />
                      ),
                    },
                    {
                      key: "base",
                      label: "Primin hesaplandığı tutar",
                      isMoney: true,
                      readOnly: "computed",
                      render: (row) => formatMoney(row.baseAmount),
                    },
                    {
                      key: "amount",
                      label: "Prim",
                      isMoney: true,
                      readOnly: "final",
                      isAlwaysVisible: true,
                      render: (row) => formatMoney(row.amount),
                    },
                    {
                      key: "status",
                      label: "Durum",
                      render: (row) => {
                        const status = periodStatus(row.status);
                        return (
                          <StatusBadge tone={status.tone}>
                            {status.label}
                          </StatusBadge>
                        );
                      },
                    },
                  ]}
                />
              </TableCard>
            ),
          },
        ]
      : []),
    {
      id: "info",
      label: "Bilgiler",
      frame: "cards" as const,
      content:
        data === null ? null : (
          <>
            <ContentCard
              title="Kişi"
              actions={
                <ActionButton
                  label="Düzenle"
                  onClick={() => setDialog({ kind: "card" })}
                />
              }
            >
              <FormGrid>
                <Fact label="Ad soyad">{data.card.name}</Fact>
                <Fact label="Telefon">{data.card.phone || "–"}</Fact>
                <Fact label="Görev">{data.card.title || "–"}</Fact>
                <Fact label="İşe giriş">
                  {data.card.hiredOn === null
                    ? "–"
                    : formatDate(data.card.hiredOn)}
                </Fact>
              </FormGrid>
            </ContentCard>
            <TableCard
              title="Aylık net maaş"
              toolbar={
                <ActionButton
                  label="Maaşı değiştir"
                  onClick={() => setDialog({ kind: "salary" })}
                />
              }
              testId="staff-salaries"
            >
              <DataTable<Person["salaries"][number]>
                label="Aylık net maaş"
                rows={data.salaries}
                getRowKey={(row) => row.id}
                emptyMessage="Maaş girilmedi."
                columns={[
                  {
                    key: "from",
                    label: "Başladığı ay",
                    isAlwaysVisible: true,
                    render: (row) => monthLabel(row.validFrom),
                  },
                  {
                    key: "amount",
                    label: "Aylık net maaş",
                    isMoney: true,
                    readOnly: "final",
                    isAlwaysVisible: true,
                    render: (row) => formatMoney(row.amount),
                  },
                ]}
              />
            </TableCard>
            <ContentCard
              title={`Takvimde ${lower("resource")}`}
              actions={
                data.resource === null ? (
                  <ActionButton
                    label="Takvime ekle"
                    onClick={() => setDialog({ kind: "resource" })}
                  />
                ) : (
                  <ActionButton
                    label="Düzenle"
                    onClick={() => setDialog({ kind: "resource" })}
                  />
                )
              }
            >
              {data.resource === null ? (
                <p>
                  Takvimde yok; {lower("resource")} olarak çalışacaksa takvime
                  ekleyin, Planla ile işe atanabilsin.
                </p>
              ) : (
                <FormGrid>
                  <Fact label="Takvimdeki adı">{data.resource.name}</Fact>
                  <Fact label="Günlük kapasite">
                    {data.resource.dailyCapacityMin === null
                      ? "Çalışma saatleri kadar"
                      : `${String(data.resource.dailyCapacityMin)} dk`}
                  </Fact>
                  <Fact label="Durum">
                    {data.resource.status === "broken"
                      ? "Planlanmaz (izinde, raporlu)"
                      : "Planlanır"}
                  </Fact>
                </FormGrid>
              )}
            </ContentCard>
          </>
        ),
    },
  ];
  return (
    <>
      <RecordPage
        title={data?.card.name ?? "Personel"}
        {...(data === null
          ? {}
          : {
              status: isLeft
                ? { label: "Ayrıldı", tone: "neutral" as const }
                : { label: "Çalışıyor", tone: "success" as const },
              meta: [
                data.card.title,
                data.monthlySalary === null
                  ? ""
                  : `Aylık net maaş ${formatMoney(data.monthlySalary)}`,
                data.card.hiredOn === null
                  ? ""
                  : `İşe giriş ${formatDate(data.card.hiredOn)}`,
              ]
                .filter((part) => part !== "")
                .join(" · "),
            })}
        back={{
          label: "Personel",
          onClick: () => navigation.navigate({ view: "staff" }),
        }}
        {...(isLeft
          ? {}
          : {
              nextStep: {
                label: "Ödeme yap",
                isNew: true,
                onClick: () => setDialog({ kind: "payment", staff: id }),
              },
            })}
        secondaryActions={[
          {
            id: "print",
            label: "Hesap dökümü yazdır",
            onSelect: () =>
              print({
                output: "staff-statement",
                record: id,
                ...(isNarrowed(period) ? { params: periodDays(period) } : {}),
              }),
          },
        ]}
        actions={[
          {
            id: "expense",
            label: "Masraf ekle",
            onSelect: () => setDialog({ kind: "expense", staff: id }),
          },
          {
            id: "adjust",
            label: "Düzelt",
            onSelect: () => setDialog({ kind: "adjust", staff: id }),
          },
          {
            id: "salary",
            label: "Maaşı değiştir",
            onSelect: () => setDialog({ kind: "salary" }),
          },
        ]}
        tabs={tabs}
        activeTabId={tab}
        onTabChange={setTab}
        isLoading={person.isLoading && data === null}
        error={person.error ?? ledger.error}
        onRetry={() => setRound((value) => value + 1)}
        testId="person"
      />
      {dialog?.kind === "payment" ||
      dialog?.kind === "expense" ||
      dialog?.kind === "adjust" ? (
        <PersonnelDialogs
          dialog={dialog}
          onClose={() => setDialog(null)}
          onSaved={saved}
        />
      ) : null}
      {dialog?.kind === "salary" && data !== null ? (
        <SalaryDialog
          staff={id}
          salaries={data.salaries}
          onClose={() => setDialog(null)}
          onSaved={saved}
        />
      ) : null}
      {dialog?.kind === "card" && card.data !== null ? (
        <ServiceRecordDialog
          record="employee"
          fields={CARD_FIELDS}
          row={card.data}
          title="Bilgileri düzenle"
          onClose={() => setDialog(null)}
          onSaved={saved}
        />
      ) : null}
      {dialog?.kind === "resource" && data !== null ? (
        <ResourceDialog
          staff={id}
          name={data.card.name}
          resource={data.resource}
          onClose={() => setDialog(null)}
          onSaved={saved}
        />
      ) : null}
      {dialog?.kind === "remove" ? (
        <ConfirmDialog
          isOpen
          onClose={() => setDialog(null)}
          title={`${dialog.row.kindLabel} silinsin mi?`}
          description={removalText(dialog.row)}
          confirmLabel="Sil"
          variant="destructive"
          onConfirm={async () => {
            try {
              await call("personnel.entry.remove", {
                id: dialog.row.id,
                version: dialog.row.version,
              });
              toast.success(
                `${dialog.row.kindLabel} ${isPast(dialog.row) ? "iptal edildi" : "silindi"}.`
              );
              saved();
            } catch (cause) {
              toast.error(sayError(cause));
            }
          }}
        />
      ) : null}
    </>
  );
};

/** A movement of an earlier day stays on it and is cancelled today; one of today goes. */
const isPast = (row: Movement): boolean => row.date < todayIso();
/** What "Sil" does to a movement and its money. */
const removalText = (row: Movement): string => {
  const kept = isPast(row)
    ? "Hareket kendi gününde kalır, bugüne iptal satırı yazılır"
    : "Hareket hesaptan çıkar";
  return row.paymentMethod === null
    ? `${kept}; kalan alacak buna göre değişir.`
    : `${kept}; tutar ${row.paymentMethod === "Nakit" ? "Kasa'ya" : "Banka'ya"} ters kayıtla geri döner.`;
};

/** A secondary button of a card's heading. */
const ActionButton = ({
  label,
  onClick,
}: {
  readonly label: string;
  readonly onClick: () => void;
}): ReactElement => {
  return (
    <Button type="button" variant={UIVariant.SECONDARY} onClick={onClick}>
      {label}
    </Button>
  );
};

/** The usta of a person in the plan: its record, made for the person when they have none. */
const ResourceDialog = ({
  staff,
  name,
  resource,
  onClose,
  onSaved,
}: {
  readonly staff: string;
  readonly name: string;
  readonly resource: Person["resource"];
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call, lower } = useService();
  const row = useLoad(
    () =>
      resource === null
        ? Promise.resolve(null)
        : call<Record<string, unknown> & { id: string; version: number }>(
            "planning.resource:get",
            resource.id
          ),
    [resource?.id]
  );
  if (resource !== null && row.data === null) return <></>;
  return (
    <ServiceRecordDialog
      record="resource"
      fields={RESOURCE_FIELDS}
      {...(row.data === null ? {} : { row: row.data })}
      title={
        resource === null ? "Takvime ekle" : `Takvimde ${lower("resource")}`
      }
      initial={{ name, employee: staff, status: "in_service" }}
      onClose={onClose}
      onSaved={onSaved}
    />
  );
};

/** A person's prim of a month as `commission.month` answers it. */
type MonthPrim = {
  readonly month: string;
  readonly startsOn: string;
  readonly endsOn: string;
  readonly label: string;
  readonly period: {
    readonly id: string;
    readonly version: number;
    readonly status: string;
  } | null;
  readonly totalAmount: number;
  readonly entries: readonly {
    readonly staffId: string;
    readonly name: string;
    readonly jobs: number;
    readonly baseAmount: number;
    readonly commissionAmount: number;
    readonly deductionAmount: number;
    readonly payableAmount: number;
    readonly workOrders: Prim["workOrders"];
  }[];
};

/**
 * Ayın primini hesapla (Page; Personel's, with the commission module): the month on top (the last
 * one at first), under it each person's prim with the work orders it comes from and the total, and
 * at the foot the approval, which writes each prim to its person's account as owed and locks the
 * month. Choosing a month writes nothing; the approval is refused when the prim is no longer the one
 * shown. An approved month is shown as it was, with its statement to print.
 */
const CommissionMonthPage = (): ReactElement => {
  const { call, print, term } = useService();
  const open = useOpen();
  const [month, setMonth] = useState(shift(thisMonth(), -1));
  const [isSaving, setSaving] = useState(false);
  const load = useLoad(
    () => call<MonthPrim>("commission.month", { month }),
    [month]
  );
  // The month before is never approved while the chosen one is being read.
  const result = load.data?.month === month ? load.data : null;
  const period = result?.period ?? null;
  const isApproved = period !== null && period.status === "approved";
  const entries = result?.entries ?? [];
  const approve = async (): Promise<void> => {
    setSaving(true);
    try {
      await call("commission.period.approve", {
        month,
        expected: entries.map((entry) => ({
          staffId: entry.staffId,
          amount: entry.payableAmount,
        })),
      });
      toast.success(
        `${result?.label ?? ""} primi onaylandı; her kişinin hesabına geçti.`
      );
    } catch (cause) {
      toast.error(sayError(cause));
    }
    // Approved, its statement is there to print; refused, the prim as it stands now.
    setAsked(null);
    load.reload();
    setSaving(false);
  };
  const [asked, setAsked] = useState<"approve" | "reopen" | null>(null);
  const reopen = async (): Promise<void> => {
    if (period === null) return;
    try {
      await call("commission.period.reopen", {
        id: period.id,
        version: period.version,
      });
      toast.success(`${result?.label ?? ""} prim onayı geri alındı.`);
    } catch (cause) {
      toast.error(sayError(cause));
    }
    setAsked(null);
    load.reload();
  };
  /** The month still goes on: a job done after the approval is not in it. */
  const isUnfinished = month >= todayIso().slice(0, 7);
  return (
    <Page
      title="Ayın primini hesapla"
      layout="scroll"
      testId="commission-month"
      toolbar={
        <Select<string>
          label="Ay"
          options={monthOptions()}
          value={month}
          onChange={setMonth}
          testId="commission-month-picker"
        />
      }
      footer={
        <>
          <span data-testid="commission-lock">
            {isApproved
              ? "Bu ayın primi onaylandı ve her kişinin hesabına geçti; sonradan değişen iş primi değiştirmez."
              : "Onaylayınca her kişinin primi hesabına alacak olarak geçer ve ay kilitlenir; ödeme Personel'den Ödeme yap ile yapılır."}
          </span>
          <span className="hd-service-actions">
            {!isApproved || entries.length === 0 ? null : (
              <WriteButton
                isWrite={false}
                type="button"
                variant={UIVariant.SECONDARY}
                onClick={() =>
                  print({
                    output: "commission-statement",
                    record: period.id,
                  })
                }
              >
                Prim dökümünü yazdır
              </WriteButton>
            )}
            {period?.status === "approved" ? (
              <WriteButton
                type="button"
                variant={UIVariant.SECONDARY}
                onClick={() => setAsked("reopen")}
              >
                Onayı geri al
              </WriteButton>
            ) : null}
            {isApproved ? null : (
              <WriteButton
                type="button"
                disabled={entries.length === 0 || isSaving || load.isLoading}
                onClick={() => setAsked("approve")}
              >
                Primi onayla
              </WriteButton>
            )}
          </span>
        </>
      }
    >
      <ConfirmDialog
        isOpen={asked === "approve"}
        title={`${result?.label ?? ""} primi onaylansın mı?`}
        description={`${isUnfinished ? "Bu ay daha bitmedi; onaydan sonra biten işlerin primi bu aya yazılmaz. " : ""}Toplam ${formatMoney(result?.totalAmount ?? 0)} kişilerin hesabına geçer.`}
        confirmLabel="Primi onayla"
        kind="warning"
        onClose={() => setAsked(null)}
        onConfirm={approve}
      />
      <ConfirmDialog
        isOpen={asked === "reopen"}
        title={`${result?.label ?? ""} prim onayı geri alınsın mı?`}
        description="Prim kişilerin hesabından çıkar ve ay işlerden yeniden hesaplanır."
        confirmLabel="Onayı geri al"
        onClose={() => setAsked(null)}
        onConfirm={reopen}
      />
      <TableCard
        title="Kişi başına prim"
        totals={
          <TotalsList
            items={[
              {
                term: "Toplam prim",
                description: formatMoney(result?.totalAmount ?? 0),
                isTotal: true,
              },
            ]}
          />
        }
      >
        <PatternState
          isLoading={result === null && load.error === null}
          error={load.error}
          onRetry={load.reload}
        >
          <DataTable<MonthPrim["entries"][number]>
            label="Kişi başına prim"
            rows={entries}
            getRowKey={(row) => row.staffId}
            emptyMessage={`Bu ay prim doğuran iş yok: biten iş, ${term("resource").toLocaleLowerCase("tr-TR")} seçilmiş işçilik ve Personel > Kurallar'da bir prim kuralı gerekir.`}
            columns={[
              {
                key: "name",
                label: term("resource"),
                isAlwaysVisible: true,
                render: (row) => (
                  <Reference
                    text={row.name}
                    onOpen={open("person", row.staffId)}
                  />
                ),
              },
              {
                key: "payable",
                label: "Prim",
                isMoney: true,
                readOnly: "computed",
                isAlwaysVisible: true,
                render: (row) => formatMoney(row.payableAmount),
              },
              {
                key: "base",
                label: "Primin hesaplandığı tutar",
                isMoney: true,
                readOnly: "computed",
                render: (row) => formatMoney(row.baseAmount),
              },
              {
                key: "deduction",
                label: "Kesinti",
                isMoney: true,
                readOnly: "computed",
                render: (row) => formatMoney(row.deductionAmount),
              },
              {
                // As many as the month has: it goes on under itself, after the amounts.
                key: "orders",
                isWrapped: true,
                label: term("workOrder.plural"),
                render: (row) =>
                  row.workOrders.length === 0
                    ? "–"
                    : row.workOrders.map((order, index) => (
                        <Fragment key={`${order.reference}-${String(index)}`}>
                          {index === 0 ? null : ", "}
                          <Reference
                            text={order.reference}
                            onOpen={open("work-order", order.workOrderId)}
                          />
                          {` (${formatMoney(order.amount)})`}
                        </Fragment>
                      )),
              },
            ]}
          />
        </PatternState>
      </TableCard>
    </Page>
  );
};

export { CommissionMonthPage, PersonnelPage, PersonPage };
