import {
  ListPage,
  RecordPage,
  TableCard,
  useLanding,
  useNavigation,
  WriteFormDialog,
  WriteButton,
} from "@handijitcom/app-kit/react";
import {
  accrualStatus,
  CONTRACT_KIND_OPTIONS,
  contractStatus,
  monthLabel,
  PAYMENT_TERM_OPTIONS,
  VISIT_FREQUENCY_OPTIONS,
  visitStatus,
  workOrderStatus,
  yearlyFee,
} from "@handijitcom/engine-service-and-work-order";
import type { RecordAction } from "@handijitcom/app-kit/react";
import type { ContractShownStatus } from "@handijitcom/engine-service-and-work-order";
import {
  Button,
  Checkbox,
  ChipGroup,
  ConfirmDialog,
  DataTable,
  DateField,
  EmptyState,
  Field,
  FormGrid,
  FormGridItem,
  formatDate,
  formatMoney,
  Input,
  ReadOnlyValue,
  Select,
  StatusBadge,
  Textarea,
  toast,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { StatusTabItem } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import {
  usePageTab,
  DayField,
  DecimalField,
  readSetting,
  Reference,
  sayError,
  todayIso,
  useLoad,
  useOpen,
  useService,
} from "../kit";
import { CustomerField } from "./customer-field";
import type { Load, Page } from "../kit";
import type { ServiceRoute } from "../routes";

/** A row of Sözleşmeler (`contract.list`). */
type ContractRow = {
  readonly id: string;
  readonly version: number;
  readonly code: string;
  readonly account: string;
  readonly customer: string;
  readonly kind: string;
  readonly startsOn: string;
  readonly endsOn: string;
  readonly remainingDays: number;
  readonly amount: number;
  readonly paymentTerms: string;
  readonly status: string;
  readonly shown: ContractShownStatus;
  readonly overdue: number;
  readonly objects: number;
  readonly nextVisit: string | null;
};

/** A contract's page (`contract.get`). */
type ContractDetail = ContractRow & {
  readonly increasePct2: number | null;
  readonly renewalTaskDays: number;
  readonly termStartsOn: string;
  readonly scopeNote: string;
  readonly outOfScopeNote: string;
  readonly terminatedOn: string | null;
  readonly terminationReason: string;
  readonly lostReason: string;
  readonly lostTo: string;
  readonly today: string;
  readonly scope: readonly {
    readonly id: string;
    readonly version: number;
    readonly object: string;
    readonly objectCode: string;
    readonly objectName: string;
    readonly frequency: string | null;
    readonly start: string;
    readonly workType: string;
    readonly note: string;
  }[];
  readonly visits: readonly {
    readonly id: string;
    readonly dueOn: string;
    readonly holiday: boolean;
    readonly status: string;
    readonly doneOn: string | null;
    readonly object: string;
    readonly objectCode: string;
    readonly objectName: string;
    readonly workOrder: {
      readonly id: string;
      readonly code: string;
      readonly status: string;
    } | null;
  }[];
  readonly accruals: readonly {
    readonly id: string;
    readonly period: string;
    readonly label: string;
    readonly date: string;
    readonly dueOn: string;
    readonly amount: number;
    readonly open: number;
  }[];
};

/** A month's accrual run before it is made (`contract.accrual.preview`). */
type Preview = {
  readonly period: string;
  readonly label: string;
  readonly rows: readonly {
    readonly contract: string;
    readonly code: string;
    readonly customer: string;
    readonly period: string;
    readonly amount: number;
  }[];
  readonly total: number;
};

/** An object of the customer's, as the scope's choice lists it. */
type ObjectChoice = {
  readonly id: string;
  readonly code: string;
  readonly name: string;
};

const optionLabel = (
  options: readonly { readonly value: string; readonly label: string }[],
  value: string | null
): string => options.find((option) => option.value === value)?.label ?? "–";

/** Lira as typed ("1.250,50") to kuruş; null when it is not an amount. */
const kurusOf = (text: string): number | null => {
  const cleaned = text.trim().replace(/\./gu, "").replace(",", ".");
  if (cleaned === "" || !/^\d+(\.\d{1,2})?$/u.test(cleaned)) return null;
  return Math.round(Number(cleaned) * 100);
};

/** Kuruş as a field shows it ("1250,50"). */
const liraText = (kurus: number): string =>
  (kurus / 100).toLocaleString("tr-TR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    useGrouping: false,
  });

/** A day a year on, less one: a year's term from `day`. */
const yearAfter = (day: string): string => {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCFullYear(date.getUTCFullYear() + 1);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
};

/** The fee and how often it is charged ("1.000,00 TL · Aylık"). */
/** Under a period's fee, what the customer pays in a year of it. */
const yearlyText = (amount: string, terms: string): string => {
  const fee = kurusOf(amount);
  return fee === null || fee === 0
    ? "Her ödeme döneminde müşterinin borcuna yazılır."
    : `Her ödeme döneminde borca yazılır. Yılda toplam ${formatMoney(yearlyFee(fee, terms))}.`;
};

const feeText = (row: Pick<ContractRow, "amount" | "paymentTerms">): string =>
  row.amount === 0
    ? "Bedelsiz"
    : `${formatMoney(row.amount)} · ${optionLabel(PAYMENT_TERM_OPTIONS, row.paymentTerms)}`;

const StatusOf = ({ shown }: { readonly shown: string }): ReactElement => {
  const status = contractStatus(shown);
  return <StatusBadge tone={status.tone}>{status.label}</StatusBadge>;
};

/** A storage contract (a tyre hotel's fee) covers no objects and plans no visits. */
const isStorage = (kind: string): boolean => kind === "safekeeping";

/** The program's contract kinds (setting `contract.kinds`). */
const useContractKinds = (): Load<readonly string[]> => {
  const { call } = useService();
  return useLoad(
    async () =>
      (await readSetting<readonly string[]>(call, "contract.kinds")) ?? [
        "maintenance",
      ],
    []
  );
};

/**
 * Müşteriler ve cihazlar > Sözleşmeler (ListPage, `ux/service-and-work-order.md` section 2):
 * the customers' contracts, their days left and their state; "Yeni sözleşme" and the month's
 * accrual (K7: "Bedelleri borca yaz") beside the title. Drawn by the Müşteriler page with its own title
 * and tabs.
 */
const ContractsTab = ({
  title,
  tabs,
  search,
  onSearch,
  onCounted,
}: {
  readonly title: string;
  readonly tabs: {
    readonly items: readonly StatusTabItem[];
    readonly activeId: string;
    readonly onChange: (id: string) => void;
  };
  /** The page's own search: one box for all of its tabs. */
  readonly search: string;
  readonly onSearch: (text: string) => void;
  /** Tells the page its tab's count after a change (a new contract). */
  readonly onCounted: () => void;
}): ReactElement => {
  const { call } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const land = useLanding<ServiceRoute>();
  const open = useOpen();
  const [round, setRound] = useState(0);
  const [dialog, setDialog] = useState<"new" | "accrual" | null>(null);
  // Visits only where a contract kind covers objects (not a tyre hotel's storage fees).
  const visits =
    useContractKinds().data?.some((kind) => !isStorage(kind)) ?? false;
  const list = useLoad(
    () =>
      call<Page<ContractRow>>("contract.list", {
        ...(search === "" ? {} : { search }),
      }),
    [search, round]
  );
  const rows = list.data?.rows ?? [];
  return (
    <>
      <ListPage
        title={title}
        primaryAction={{
          label: "Yeni sözleşme",
          onClick: () => setDialog("new"),
        }}
        actions={
          <Button
            type="button"
            variant={UIVariant.SECONDARY}
            onClick={() => setDialog("accrual")}
          >
            Bedelleri borca yaz
          </Button>
        }
        tabs={tabs}
        search={{
          value: search,
          onChange: onSearch,
          placeholder: "Sözleşme no ya da müşteri",
        }}
        isLoading={list.isLoading && list.data === null}
        error={list.error}
        onRetry={list.reload}
        isEmpty={rows.length === 0}
        isFiltered={search !== ""}
        onClearFilter={() => onSearch("")}
        empty={{
          title: "Henüz sözleşme yok.",
          description: visits
            ? "Bakım sözleşmesini müşterisi, süresi, bedeli ve kapsamdaki cihazlarıyla açın; ziyaretleri program planlar."
            : "Saklama sözleşmesini müşterisi, süresi ve dönem bedeliyle açın; dönem bedelleri Bedelleri borca yaz düğmesiyle müşterinin borcuna geçer.",
          action: { label: "Yeni sözleşme", onClick: () => setDialog("new") },
        }}
        testId="contracts"
      >
        <DataTable<ContractRow>
          label="Sözleşmeler"
          rows={rows}
          getRowKey={(row) => row.id}
          onRowActivate={(row) =>
            navigation.navigate({ view: "contract", id: row.id })
          }
          columns={[
            {
              key: "code",
              label: "No",
              isAlwaysVisible: true,
              render: (row) => (
                <Reference text={row.code} onOpen={open("contract", row.id)} />
              ),
            },
            {
              key: "customer",
              label: "Müşteri",
              isAlwaysVisible: true,
              render: (row) => (
                <Reference
                  text={row.customer}
                  onOpen={open("customer", row.account)}
                />
              ),
            },
            {
              key: "ends",
              label: "Bitiş",
              render: (row) => formatDate(row.endsOn),
            },
            {
              key: "left",
              label: "Kalan gün",
              isNumeric: true,
              readOnly: "computed",
              render: (row) =>
                row.status === "active" ? String(row.remainingDays) : "–",
            },
            {
              key: "fee",
              label: "Dönem bedeli",
              render: (row) => feeText(row),
            },
            ...(visits
              ? [
                  {
                    key: "next",
                    label: "Sıradaki ziyaret",
                    render: (row: ContractRow) =>
                      row.nextVisit === null ? "–" : formatDate(row.nextVisit),
                  },
                ]
              : []),
            {
              key: "status",
              label: "Durum",
              isAlwaysVisible: true,
              render: (row) => <StatusOf shown={row.shown} />,
            },
          ]}
        />
      </ListPage>
      {dialog === "new" ? (
        <ContractDialog
          onClose={() => setDialog(null)}
          onSaved={(id) => {
            setDialog(null);
            onCounted();
            land({ view: "contract", id });
          }}
        />
      ) : null}
      {dialog === "accrual" ? (
        <AccrualDialog
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            setRound((value) => value + 1);
          }}
        />
      ) : null}
    </>
  );
};

/** The customer's objects (the scope's choices), loaded when the customer is chosen. */
const useCustomerObjects = (
  account: string | null
): {
  readonly objects: readonly ObjectChoice[];
  readonly load: Load<unknown>;
} => {
  const { call } = useService();
  const load = useLoad(
    () =>
      account === null
        ? Promise.resolve({ rows: [] as ObjectChoice[], total: 0 })
        : call<Page<ObjectChoice>>("workorder.view.objects", {
            owner: account,
            limit: 1000,
          }),
    [account]
  );
  return { objects: load.data?.rows ?? [], load };
};

/** One of a few choices as chips; one is always chosen. */
const ChoiceField = ({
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
  readonly value: string | null;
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

/**
 * Yeni sözleşme (FormDialog 640): the customer, its term, its period fee and how it is paid,
 * how often its objects are visited and which of them it covers (all of them chosen; a storage
 * contract has neither). A storage contract is in force once saved; one with visits is a draft whose
 * page puts it in force after its objects are seen to.
 */
const ContractDialog = ({
  account: fixed,
  onClose,
  onSaved,
}: {
  /** The customer, when the dialog opens from the customer's page. */
  readonly account?: string;
  readonly onClose: () => void;
  readonly onSaved: (id: string) => void;
}): ReactElement => {
  const { call, term } = useService();
  const kindsRead = useContractKinds();
  const kinds = kindsRead.data ?? [];
  const [picked, setPicked] = useState<string | null>(null);
  const kind = picked ?? kinds[0] ?? null;
  const [account, setAccount] = useState<string | null>(fixed ?? null);
  const [startsOn, setStartsOn] = useState(todayIso());
  const [endsOn, setEndsOn] = useState(yearAfter(todayIso()));
  const [amount, setAmount] = useState("");
  const [paymentTerms, setPaymentTerms] = useState("yearly");
  const [frequency, setFrequency] = useState("yearly");
  const { objects, load: objectsRead } = useCustomerObjects(account);
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const submit = async (): Promise<void> => {
    if (kind === null) return;
    if (account === null) {
      setError("Müşteriyi seçin.");
      return;
    }
    const fee = kurusOf(amount === "" ? "0" : amount);
    if (fee === null) {
      setError("Dönem bedelini tutar olarak yazın (ör. 1.250,00).");
      return;
    }
    setSaving(true);
    try {
      const saved = await call<{ id: string; version: number }>(
        "contract.save",
        {
          account,
          kind,
          startsOn,
          endsOn,
          amount: fee,
          paymentTerms,
          ...(isStorage(kind)
            ? {}
            : {
                frequency,
                objects: objects
                  .filter((object) => !left.has(object.id))
                  .map((object) => object.id),
              }),
        }
      );
      if (isStorage(kind))
        await call("contract.activate", {
          id: saved.id,
          version: saved.version,
        });
      toast.success(
        isStorage(kind) ? "Sözleşme yürürlükte." : "Sözleşme kaydedildi."
      );
      onSaved(saved.id);
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="Yeni sözleşme"
      submitLabel="Sözleşmeyi kaydet"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      reads={[kindsRead, objectsRead]}
      testId="contract-dialog"
    >
      <FormGrid>
        {fixed === undefined ? (
          <FormGridItem span={kinds.length > 1 ? 6 : 12}>
            <CustomerField
              value={account}
              onChange={(value) => {
                setAccount(value);
                setLeft(new Set());
              }}
            />
          </FormGridItem>
        ) : null}
        {kinds.length > 1 ? (
          <FormGridItem span={6}>
            <ChoiceField
              label="Tür"
              options={CONTRACT_KIND_OPTIONS.filter((option) =>
                kinds.includes(option.value)
              )}
              value={kind}
              onChange={setPicked}
            />
          </FormGridItem>
        ) : null}
        <FormGridItem span={6}>
          <Field label="Başlangıç" isRequired>
            {(props) => (
              <DateField
                {...props}
                value={startsOn}
                onChange={(event) => {
                  setStartsOn(event.target.value);
                  setEndsOn(yearAfter(event.target.value));
                }}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={6}>
          <DayField
            label="Bitiş"
            isRequired
            value={endsOn}
            onChange={setEndsOn}
          />
        </FormGridItem>
        <FormGridItem span={6}>
          <Field
            label="Dönem bedeli (TL)"
            hint={yearlyText(amount, paymentTerms)}
          >
            {(props) => (
              <Input
                {...props}
                inputMode="decimal"
                value={amount}
                placeholder="0,00"
                onChange={(event) => setAmount(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={6}>
          <ChoiceField
            label="Ödeme düzeni"
            options={PAYMENT_TERM_OPTIONS}
            value={paymentTerms}
            onChange={setPaymentTerms}
          />
        </FormGridItem>
        {kind === null || isStorage(kind) ? null : (
          <FormGridItem span={6}>
            <ChoiceField
              label="Bakım sıklığı"
              options={VISIT_FREQUENCY_OPTIONS}
              value={frequency}
              onChange={setFrequency}
            />
          </FormGridItem>
        )}
        {kind === null || isStorage(kind) ? null : (
          <FormGridItem span={12}>
            <Field
              label={`Kapsamdaki ${term("object.plural").toLocaleLowerCase("tr-TR")}`}
              hint={
                account === null
                  ? `Müşteriyi seçince ${term("object.plural").toLocaleLowerCase("tr-TR")} burada listelenir.`
                  : objects.length === 0
                    ? `Bu müşterinin kayıtlı ${term("object").toLocaleLowerCase("tr-TR")} kaydı yok; sözleşmenin sayfasından eklenir.`
                    : "İşaretli olanlar bakım ziyaretine girer."
              }
            >
              {() => (
                <div className="hd-contract-objects">
                  {objects.map((object) => (
                    <Checkbox
                      key={object.id}
                      label={[object.code, object.name]
                        .filter(Boolean)
                        .join(" · ")}
                      checked={!left.has(object.id)}
                      onChange={(event) => {
                        const next = new Set(left);
                        if (event.target.checked) next.delete(object.id);
                        else next.add(object.id);
                        setLeft(next);
                      }}
                    />
                  ))}
                </div>
              )}
            </Field>
          </FormGridItem>
        )}
      </FormGrid>
    </WriteFormDialog>
  );
};

/**
 * Bedelleri borca yaz (FormDialog 640, a table of the month's lines): the month's fees of the contracts
 * in force, each once (K7); a month done says so and charges nothing again.
 */
const AccrualDialog = ({
  onClose,
  onDone,
}: {
  readonly onClose: () => void;
  readonly onDone: () => void;
}): ReactElement => {
  const { call } = useService();
  const [period, setPeriod] = useState(todayIso().slice(0, 7));
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const preview = useLoad(
    () => call<Preview>("contract.accrual.preview", { period }),
    [period]
  );
  const months = [-2, -1, 0, 1].map((shift) => {
    const date = new Date(`${todayIso().slice(0, 7)}-15T00:00:00Z`);
    date.setUTCMonth(date.getUTCMonth() + shift);
    const value = date.toISOString().slice(0, 7);
    return { value, label: monthLabel(value) };
  });
  const rows = preview.data?.rows ?? [];
  const submit = async (): Promise<void> => {
    setSaving(true);
    try {
      const done = await call<{ created: number; total: number }>(
        "contract.accrual.run",
        { period }
      );
      toast.success(
        `${String(done.created)} sözleşmenin bedeli borca yazıldı: ${formatMoney(done.total)}.`
      );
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
      title="Sözleşme bedelleri"
      submitLabel="Borca yaz"
      onSubmit={submit}
      isSubmitting={isSaving}
      reads={[preview]}
      isSubmitDisabled={rows.length === 0}
      submitDisabledReason="Bu ayın bedelleri yazılmış; yazılacak bedel yok."
      error={error}
      // A table of the month's lines beside its one field: the standard width (640).
      size="standard"
      testId="accrual-dialog"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field label="Ay" isRequired>
            {(props) => (
              <Select<string>
                id={props.id}
                label="Ay"
                options={months}
                value={period}
                onChange={(value) => {
                  if (value !== null) setPeriod(value);
                }}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          {rows.length === 0 ? (
            <EmptyState
              title={`${preview.data?.label ?? monthLabel(period)} için yazılacak bedel yok.`}
              description="Yürürlükteki sözleşmelerin bu ayın bedeli borca yazılmış."
            />
          ) : (
            <DataTable<Preview["rows"][number]>
              label="Borca yazılacak bedeller"
              rows={rows}
              getRowKey={(row) => `${row.contract}:${row.period}`}
              columns={[
                {
                  key: "code",
                  label: "Sözleşme",
                  isAlwaysVisible: true,
                  render: (row) => row.code,
                },
                {
                  key: "customer",
                  label: "Müşteri",
                  render: (row) => row.customer,
                },
                {
                  key: "period",
                  label: "Dönem",
                  render: (row) => monthLabel(row.period),
                },
                {
                  key: "amount",
                  label: "Tutar",
                  isNumeric: true,
                  isMoney: true,
                  readOnly: "final",
                  render: (row) => formatMoney(row.amount),
                },
              ]}
            />
          )}
        </FormGridItem>
        {rows.length === 0 ? null : (
          <FormGridItem span={12}>
            <ReadOnlyValue
              label="Toplam"
              value={formatMoney(preview.data?.total ?? 0)}
            />
          </FormGridItem>
        )}
      </FormGrid>
    </WriteFormDialog>
  );
};

/**
 * A contract (RecordPage, section 2): Özet, Kapsam, Ziyaretler, Borca yazılanlar (a storage contract:
 * Özet and Borca yazılanlar). Its next step follows its state: a draft comes into force, a renewal due or
 * an ended one is renewed, a late fee is collected, one in force takes another object into its
 * scope.
 */
const ContractPage = ({
  id,
  tab: initialTab,
}: {
  readonly id: string;
  readonly tab?: string;
}): ReactElement => {
  const { call, term, lower } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const land = useLanding<ServiceRoute>();
  const open = useOpen();
  const [tab, setTab] = usePageTab(
    { view: "contract", id },
    initialTab,
    "summary"
  );
  const [round, setRound] = useState(0);
  const [dialog, setDialog] = useState<
    | "edit"
    | "notes"
    | "scope"
    | "renew"
    | "terminate"
    | "lost"
    | "remove"
    | null
  >(null);
  const [debt, setDebt] = useState<ContractDetail["accruals"][number] | null>(
    null
  );
  const [isActivating, setActivating] = useState(false);
  const load = useLoad(
    () => call<ContractDetail>("contract.get", { id }),
    [id, round]
  );
  const contract = load.data;
  const reload = (): void => {
    setDialog(null);
    setRound((value) => value + 1);
  };
  const activate = async (): Promise<void> => {
    if (contract === null) return;
    setActivating(true);
    try {
      const done = await call<{ visits: number }>("contract.activate", {
        id: contract.id,
        version: contract.version,
      });
      toast.success(
        done.visits === 0
          ? "Sözleşme yürürlüğe alındı."
          : `Sözleşme yürürlüğe alındı; ${String(done.visits)} ziyaret planlandı.`
      );
      setTab(done.visits === 0 ? "summary" : "visits");
      reload();
    } catch (cause) {
      toast.error(sayError(cause));
    } finally {
      setActivating(false);
    }
  };
  const remove = async (): Promise<void> => {
    if (contract === null) return;
    try {
      await call("contract.remove", {
        id: contract.id,
        version: contract.version,
      });
      toast.success(`${contract.code} silindi.`);
      land({ view: "customers", tab: "contracts" }, "replace");
    } catch (cause) {
      toast.error(sayError(cause));
      setDialog(null);
    }
  };
  const removeDebt = async (): Promise<void> => {
    if (debt === null) return;
    try {
      await call("contract.accrual.remove", { id: debt.id });
      toast.success(`${debt.label} borcu silindi.`);
      reload();
    } catch (cause) {
      toast.error(sayError(cause));
    } finally {
      setDebt(null);
    }
  };
  /** What the contract wrote on the customer's debt and nobody paid any of. */
  const unpaidDebt = (contract?.accruals ?? [])
    .filter((line) => line.open === line.amount)
    .reduce((sum, line) => sum + line.open, 0);
  const isDraft = contract?.shown === "draft";
  const isInForce = contract?.status === "active";
  const canRenew =
    contract !== null &&
    (contract.status === "active" || contract.status === "ended");
  const nextStep =
    contract === null
      ? undefined
      : isDraft
        ? {
            label: "Yürürlüğe al",
            onClick: () => activate(),
            isLoading: isActivating,
          }
        : contract.shown === "overdue"
          ? {
              label: "Tahsil et",
              onClick: () =>
                navigation.navigate({
                  view: "customer",
                  id: contract.account,
                  tab: "account",
                }),
            }
          : contract.shown === "renewal_due" || contract.status === "ended"
            ? { label: "Yenile", onClick: () => setDialog("renew") }
            : isInForce && !isStorage(contract.kind)
              ? {
                  label: `Kapsama ${lower("object")} ekle`,
                  onClick: () => setDialog("scope"),
                }
              : undefined;
  const actions: RecordAction[] =
    contract === null
      ? []
      : [
          ...(isDraft || isInForce
            ? [
                {
                  id: "edit",
                  label: "Düzenle",
                  onSelect: () => setDialog("edit"),
                },
              ]
            : []),
          {
            id: "notes",
            label: "Kapsam notları",
            onSelect: () => setDialog("notes"),
          },
          ...(canRenew && contract.shown !== "renewal_due"
            ? [
                {
                  id: "renew",
                  label: "Yenile",
                  onSelect: () => setDialog("renew"),
                },
              ]
            : []),
          ...(isInForce
            ? [
                {
                  id: "terminate",
                  label: "Feshet",
                  onSelect: () => setDialog("terminate"),
                },
                {
                  id: "lost",
                  label: "Yenilenmedi olarak işaretle",
                  onSelect: () => setDialog("lost"),
                },
              ]
            : []),
          ...(isDraft
            ? [
                {
                  id: "remove",
                  label: "Sil",
                  isDanger: true,
                  onSelect: () => setDialog("remove"),
                },
              ]
            : []),
        ];
  const status = contract === null ? null : contractStatus(contract.shown);
  return (
    <>
      <RecordPage
        title={
          contract === null
            ? "Sözleşme"
            : `${contract.code} · ${contract.customer}`
        }
        reference={contract?.code ?? "Sözleşme"}
        {...(status === null ? {} : { status })}
        {...(contract === null
          ? {}
          : {
              meta: [
                optionLabel(CONTRACT_KIND_OPTIONS, contract.kind),
                `${formatDate(contract.startsOn)} – ${formatDate(contract.endsOn)}`,
                feeText(contract),
              ].join(" · "),
            })}
        back={{
          label: "Sözleşmeler",
          onClick: () =>
            navigation.navigate({ view: "customers", tab: "contracts" }),
        }}
        {...(nextStep === undefined ? {} : { nextStep })}
        actions={actions}
        activeTabId={tab}
        onTabChange={setTab}
        isLoading={load.isLoading && load.data === null}
        error={load.error}
        onRetry={load.reload}
        testId="contract"
        tabs={[
          {
            id: "summary",
            label: "Özet",
            content:
              contract === null ? null : (
                <FormGrid>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label="Müşteri"
                      value={contract.customer}
                      onOpen={open("customer", contract.account)}
                    />
                  </FormGridItem>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label="Tür"
                      value={optionLabel(CONTRACT_KIND_OPTIONS, contract.kind)}
                    />
                  </FormGridItem>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label="Süre"
                      value={`${formatDate(contract.termStartsOn)} – ${formatDate(contract.endsOn)}`}
                    />
                  </FormGridItem>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label="Dönem bedeli"
                      value={feeText(contract)}
                    />
                  </FormGridItem>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label="Yenilemede artış"
                      value={
                        contract.increasePct2 === null
                          ? "–"
                          : `%${(contract.increasePct2 / 100).toLocaleString("tr-TR")}`
                      }
                    />
                  </FormGridItem>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label="Yenileme hatırlatması"
                      value={`Bitişten ${String(contract.renewalTaskDays)} gün önce`}
                    />
                  </FormGridItem>
                  {isStorage(contract.kind) ? null : (
                    <FormGridItem span={4}>
                      <ReadOnlyValue
                        label="Sıradaki ziyaret"
                        value={
                          contract.nextVisit === null
                            ? "–"
                            : formatDate(contract.nextVisit)
                        }
                      />
                    </FormGridItem>
                  )}
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label="Gecikmiş bedel"
                      value={
                        contract.overdue === 0
                          ? "–"
                          : formatMoney(contract.overdue)
                      }
                    />
                  </FormGridItem>
                  {contract.status === "terminated" ? (
                    <FormGridItem span={4}>
                      <ReadOnlyValue
                        label="Fesih"
                        value={`${formatDate(contract.terminatedOn ?? contract.endsOn)} · ${contract.terminationReason}`}
                      />
                    </FormGridItem>
                  ) : null}
                  {contract.status === "not_renewed" ? (
                    <FormGridItem span={4}>
                      <ReadOnlyValue
                        label="Yenilenmeme nedeni"
                        value={`${contract.lostReason} · ${contract.lostTo}`}
                      />
                    </FormGridItem>
                  ) : null}
                  <FormGridItem span={6}>
                    <ReadOnlyValue
                      label="Kapsamda olanlar"
                      value={contract.scopeNote || "–"}
                    />
                  </FormGridItem>
                  <FormGridItem span={6}>
                    <ReadOnlyValue
                      label="Kapsam dışı"
                      value={contract.outOfScopeNote || "–"}
                    />
                  </FormGridItem>
                </FormGrid>
              ),
          },
          ...(contract !== null && isStorage(contract.kind)
            ? []
            : [
                {
                  id: "scope",
                  frame: "cards" as const,
                  label: "Kapsam",
                  count: contract?.scope.length ?? 0,
                  content: (
                    <TableCard
                      toolbar={
                        contract !== null &&
                        (isDraft || isInForce) &&
                        nextStep?.label !==
                          `Kapsama ${lower("object")} ekle` ? (
                          <Button
                            type="button"
                            variant={UIVariant.SECONDARY}
                            onClick={() => setDialog("scope")}
                          >
                            {`Kapsama ${lower("object")} ekle`}
                          </Button>
                        ) : undefined
                      }
                    >
                      <DataTable<ContractDetail["scope"][number]>
                        label="Kapsam"
                        rows={contract?.scope ?? []}
                        getRowKey={(row) => row.id}
                        emptyMessage={`Kapsamda ${lower("object")} yok.`}
                        onRowActivate={(row) =>
                          navigation.navigate({
                            view: "object",
                            id: row.object,
                          })
                        }
                        columns={[
                          {
                            key: "object",
                            label: term("object"),
                            className: "hd-service-nowrap",
                            isAlwaysVisible: true,
                            render: (row) =>
                              [row.objectCode, row.objectName]
                                .filter(Boolean)
                                .join(" · "),
                          },
                          {
                            key: "type",
                            label: "Ziyaret işi",
                            render: (row) => row.workType,
                          },
                          {
                            key: "frequency",
                            label: "Sıklık",
                            render: (row) =>
                              optionLabel(
                                VISIT_FREQUENCY_OPTIONS,
                                row.frequency
                              ),
                          },
                          {
                            key: "start",
                            label: "İlk ziyaret",
                            render: (row) => formatDate(row.start),
                          },
                          {
                            key: "note",
                            isWrapped: true,
                            className: "hd-service-words",
                            label: "Not",
                            render: (row) => row.note || "–",
                          },
                          ...(isDraft || isInForce
                            ? [
                                {
                                  key: "remove",
                                  srLabel: "İşlemler",
                                  render: (
                                    row: ContractDetail["scope"][number]
                                  ) => (
                                    <WriteButton
                                      type="button"
                                      variant={UIVariant.SECONDARY}
                                      size={UISize.SMALL}
                                      onClick={() =>
                                        call("contract.scope.remove", {
                                          id: row.id,
                                          version: row.version,
                                        }).then(
                                          () => {
                                            toast.success(
                                              "Kapsamdan çıkarıldı."
                                            );
                                            reload();
                                          },
                                          (cause: unknown) => {
                                            toast.error(sayError(cause));
                                          }
                                        )
                                      }
                                    >
                                      Kapsamdan çıkar
                                    </WriteButton>
                                  ),
                                },
                              ]
                            : []),
                        ]}
                      />
                    </TableCard>
                  ),
                },
                {
                  id: "visits",
                  frame: "cards" as const,
                  label: "Ziyaretler",
                  count:
                    contract?.visits.filter(
                      (visit) => visit.status === "planned"
                    ).length ?? 0,
                  content: (
                    <TableCard>
                      <DataTable<ContractDetail["visits"][number]>
                        label="Ziyaretler"
                        rows={contract?.visits ?? []}
                        getRowKey={(row) => row.id}
                        emptyMessage={
                          isDraft
                            ? "Sözleşme yürürlüğe alınınca önümüzdeki 90 günün ziyaretleri planlanır."
                            : "Önümüzdeki 90 günde ziyaret yok."
                        }
                        onRowActivate={(row) => {
                          if (row.workOrder !== null)
                            navigation.navigate({
                              view: "work-order",
                              id: row.workOrder.id,
                            });
                        }}
                        columns={[
                          {
                            key: "day",
                            label: "Gün",
                            className: "hd-service-nowrap",
                            isAlwaysVisible: true,
                            render: (row) =>
                              row.holiday
                                ? `${formatDate(row.dueOn)} (tatilden kaydı)`
                                : formatDate(row.dueOn),
                          },
                          {
                            key: "object",
                            label: term("object"),
                            className: "hd-service-nowrap",
                            render: (row) => (
                              <Reference
                                text={[row.objectCode, row.objectName]
                                  .filter(Boolean)
                                  .join(" · ")}
                                onOpen={open("object", row.object)}
                              />
                            ),
                          },
                          {
                            key: "order",
                            label: term("workOrder"),
                            render: (row) =>
                              row.workOrder === null ? (
                                "–"
                              ) : (
                                <Reference
                                  text={row.workOrder.code}
                                  onOpen={open("work-order", row.workOrder.id)}
                                />
                              ),
                          },
                          {
                            key: "orderStatus",
                            label: `${term("workOrder")} durumu`,
                            render: (row) => {
                              if (row.workOrder === null) return "–";
                              const shown = workOrderStatus(
                                row.workOrder.status,
                                term
                              );
                              return (
                                <StatusBadge tone={shown.tone}>
                                  {shown.label}
                                </StatusBadge>
                              );
                            },
                          },
                          {
                            key: "status",
                            label: "Durum",
                            isAlwaysVisible: true,
                            render: (row) => {
                              const shown = visitStatus(row.status);
                              return (
                                <StatusBadge tone={shown.tone}>
                                  {shown.label}
                                </StatusBadge>
                              );
                            },
                          },
                        ]}
                      />
                    </TableCard>
                  ),
                },
              ]),
          {
            id: "accruals",
            frame: "cards",
            label: "Borca yazılanlar",
            count: contract?.accruals.length ?? 0,
            content: (
              <TableCard>
                <DataTable<ContractDetail["accruals"][number]>
                  label="Borca yazılanlar"
                  rows={contract?.accruals ?? []}
                  getRowKey={(row) => row.id}
                  emptyMessage="Henüz borca yazılmış bedel yok; ay başında Sözleşmeler sayfasındaki Bedelleri borca yaz düğmesiyle yazılır."
                  columns={[
                    {
                      key: "period",
                      label: "Dönem",
                      isAlwaysVisible: true,
                      render: (row) => row.label,
                    },
                    {
                      key: "due",
                      label: "Vade",
                      render: (row) => formatDate(row.dueOn),
                    },
                    {
                      key: "amount",
                      label: "Tutar",
                      isNumeric: true,
                      isMoney: true,
                      readOnly: "final",
                      render: (row) => formatMoney(row.amount),
                    },
                    {
                      key: "open",
                      label: "Kalan",
                      isNumeric: true,
                      isMoney: true,
                      readOnly: "computed",
                      // A money column reads as money: a paid line's remainder is 0,00 TL.
                      render: (row) => formatMoney(row.open),
                    },
                    {
                      key: "status",
                      label: "Durum",
                      isAlwaysVisible: true,
                      render: (row) => {
                        const shown = accrualStatus({
                          open: row.open,
                          dueOn: row.dueOn,
                          today: contract?.today ?? todayIso(),
                        });
                        return (
                          <StatusBadge tone={shown.tone}>
                            {shown.label}
                          </StatusBadge>
                        );
                      },
                    },
                    {
                      key: "remove",
                      srLabel: "İşlemler",
                      render: (row) => (
                        <WriteButton
                          type="button"
                          variant={UIVariant.SECONDARY}
                          size={UISize.SMALL}
                          onClick={() => setDebt(row)}
                        >
                          Borcu sil
                        </WriteButton>
                      ),
                    },
                  ]}
                />
              </TableCard>
            ),
          },
        ]}
      />
      {contract !== null && dialog === "edit" ? (
        <ContractEditDialog
          contract={contract}
          onClose={() => setDialog(null)}
          onSaved={reload}
        />
      ) : null}
      {contract !== null && dialog === "notes" ? (
        <NotesDialog
          contract={contract}
          onClose={() => setDialog(null)}
          onSaved={reload}
        />
      ) : null}
      {contract !== null && dialog === "scope" ? (
        <ScopeDialog
          contract={contract}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setTab("scope");
            reload();
          }}
        />
      ) : null}
      {contract !== null && dialog === "renew" ? (
        <RenewDialog
          contract={contract}
          onClose={() => setDialog(null)}
          onSaved={reload}
        />
      ) : null}
      {contract !== null && dialog === "terminate" ? (
        <ReasonDialog
          title="Sözleşmeyi feshet"
          submitLabel="Feshet"
          withDay
          unpaidDebt={unpaidDebt}
          onClose={() => setDialog(null)}
          onSubmit={async ({ reason, day, removesDebt }) => {
            await call("contract.terminate", {
              id: contract.id,
              version: contract.version,
              reason,
              on: day,
              ...(removesDebt ? { removeDebt: true } : {}),
            });
            toast.success("Sözleşme feshedildi.");
            reload();
          }}
        />
      ) : null}
      {contract !== null && dialog === "lost" ? (
        <ReasonDialog
          title="Yenilenmedi olarak işaretle"
          submitLabel="Yenilenmedi olarak işaretle"
          withLostTo
          onClose={() => setDialog(null)}
          onSubmit={async ({ reason, lostTo }) => {
            await call("contract.markLost", {
              id: contract.id,
              version: contract.version,
              reason,
              lostTo,
            });
            toast.success("Sözleşme yenilenmedi olarak işaretlendi.");
            reload();
          }}
        />
      ) : null}
      <ConfirmDialog
        isOpen={debt !== null}
        title="Sözleşme borcu silinsin mi?"
        description={
          debt === null
            ? ""
            : `${debt.label} için yazılan ${formatMoney(debt.amount)} müşterinin borcundan düşülür.${debt.open < debt.amount ? " Ödediği tutar hesabında alacağı olarak kalır." : ""}`
        }
        confirmLabel="Borcu sil"
        variant="destructive"
        onClose={() => setDebt(null)}
        onConfirm={removeDebt}
      />
      <ConfirmDialog
        isOpen={dialog === "remove"}
        title="Sözleşme silinsin mi?"
        description={`${contract?.code ?? ""} ve kapsam satırları silinir. Bu işlem geri alınamaz.`}
        confirmLabel="Sil"
        variant="destructive"
        onClose={() => setDialog(null)}
        onConfirm={remove}
      />
    </>
  );
};

/**
 * Düzenle (FormDialog 640): a draft's term too; one in force keeps its term (Yenile, Feshet move
 * it) and changes its fee, how it is paid, its renewal's increase and reminder.
 */
const ContractEditDialog = ({
  contract,
  onClose,
  onSaved,
}: {
  readonly contract: ContractDetail;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call } = useService();
  const isDraft = contract.status !== "active";
  const [startsOn, setStartsOn] = useState(contract.startsOn);
  const [endsOn, setEndsOn] = useState(contract.endsOn);
  const [amount, setAmount] = useState(liraText(contract.amount));
  const [paymentTerms, setPaymentTerms] = useState(contract.paymentTerms);
  const [increase, setIncrease] = useState(
    contract.increasePct2 === null
      ? ""
      : (contract.increasePct2 / 100).toLocaleString("tr-TR")
  );
  const [reminder, setReminder] = useState(String(contract.renewalTaskDays));
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const submit = async (): Promise<void> => {
    const fee = kurusOf(amount === "" ? "0" : amount);
    const pct = increase.trim() === "" ? null : kurusOf(increase);
    const days = Number(reminder);
    if (fee === null) {
      setError("Dönem bedelini tutar olarak yazın (ör. 1.250,00).");
      return;
    }
    if (increase.trim() !== "" && pct === null) {
      setError("Artış oranını sayı olarak yazın (ör. 25).");
      return;
    }
    if (!Number.isInteger(days) || days < 0 || days > 365) {
      setError("Yenileme hatırlatmasını 0 ile 365 gün arasında yazın.");
      return;
    }
    setSaving(true);
    try {
      await call("contract.save", {
        id: contract.id,
        version: contract.version,
        account: contract.account,
        kind: contract.kind,
        startsOn,
        endsOn,
        amount: fee,
        paymentTerms,
        increasePct2: pct,
        renewalTaskDays: days,
        scopeNote: contract.scopeNote,
        outOfScopeNote: contract.outOfScopeNote,
      });
      toast.success("Kaydedildi.");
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
      title={`Sözleşmeyi düzenle · ${contract.code}`}
      submitLabel="Kaydet"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      testId="contract-edit-dialog"
    >
      <FormGrid>
        {isDraft ? (
          <>
            <FormGridItem span={6}>
              <DayField
                label="Başlangıç"
                isRequired
                value={startsOn}
                onChange={setStartsOn}
              />
            </FormGridItem>
            <FormGridItem span={6}>
              <DayField
                label="Bitiş"
                isRequired
                value={endsOn}
                onChange={setEndsOn}
              />
            </FormGridItem>
          </>
        ) : null}
        <FormGridItem span={6}>
          <DecimalField
            label="Dönem bedeli (TL)"
            hint={yearlyText(amount, paymentTerms)}
            value={amount}
            onChange={setAmount}
          />
        </FormGridItem>
        <FormGridItem span={6}>
          <ChoiceField
            label="Ödeme düzeni"
            options={PAYMENT_TERM_OPTIONS}
            value={paymentTerms}
            onChange={setPaymentTerms}
          />
        </FormGridItem>
        <FormGridItem span={6}>
          <DecimalField
            label="Yenilemede artış (%)"
            value={increase}
            onChange={setIncrease}
          />
        </FormGridItem>
        <FormGridItem span={6}>
          <Field
            label="Yenileme hatırlatması (gün)"
            hint="Bitişten bu kadar gün önce yenileme görevi açılır."
          >
            {(props) => (
              <Input
                {...props}
                inputMode="numeric"
                value={reminder}
                onChange={(event) => setReminder(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

/** Kapsam notları (FormDialog 480): what the contract covers and what it does not. */
const NotesDialog = ({
  contract,
  onClose,
  onSaved,
}: {
  readonly contract: ContractDetail;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call } = useService();
  const [scopeNote, setScopeNote] = useState(contract.scopeNote);
  const [outOfScope, setOutOfScope] = useState(contract.outOfScopeNote);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const submit = async (): Promise<void> => {
    setSaving(true);
    try {
      await call("contract.save", {
        id: contract.id,
        version: contract.version,
        account: contract.account,
        kind: contract.kind,
        startsOn: contract.startsOn,
        endsOn: contract.endsOn,
        amount: contract.amount,
        paymentTerms: contract.paymentTerms,
        increasePct2: contract.increasePct2,
        renewalTaskDays: contract.renewalTaskDays,
        scopeNote,
        outOfScopeNote: outOfScope,
      });
      toast.success("Kaydedildi.");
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
      title="Kapsam notları"
      submitLabel="Kaydet"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      testId="contract-notes-dialog"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field label="Kapsamda olanlar">
            {(props) => (
              <Textarea
                {...props}
                value={scopeNote}
                rows={3}
                onChange={(event) => setScopeNote(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label="Kapsam dışı">
            {(props) => (
              <Textarea
                {...props}
                value={outOfScope}
                rows={3}
                onChange={(event) => setOutOfScope(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

/** Kapsama ekle (FormDialog 480): an object of the customer, how often, from which day. */
const ScopeDialog = ({
  contract,
  onClose,
  onSaved,
}: {
  readonly contract: ContractDetail;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call, term, lower } = useService();
  const covered = new Set(contract.scope.map((line) => line.object));
  const { objects: owned, load: objectsRead } = useCustomerObjects(
    contract.account
  );
  const objects = owned.filter((object) => !covered.has(object.id));
  const [object, setObject] = useState<string | null>(null);
  const [frequency, setFrequency] = useState("yearly");
  const [start, setStart] = useState(
    contract.termStartsOn > todayIso() ? contract.termStartsOn : todayIso()
  );
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const submit = async (): Promise<void> => {
    if (object === null) {
      setError(`${term("object")} seçin.`);
      return;
    }
    setSaving(true);
    try {
      await call("contract.scope.add", {
        contract: contract.id,
        object,
        frequency,
        start,
      });
      toast.success("Kapsama eklendi.");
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
      title={`Kapsama ${lower("object")} ekle`}
      submitLabel="Kapsama ekle"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      reads={[objectsRead]}
      testId="contract-scope-dialog"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field
            label={term("object")}
            isRequired
            {...(objects.length === 0
              ? {
                  hint: `Müşterinin kapsam dışında ${lower("object")} yok; önce ${lower("object.acc")} müşterinin sayfasından ekleyin.`,
                }
              : {})}
          >
            {(props) => (
              <Select<string>
                id={props.id}
                label={term("object")}
                placeholder={`${term("object")} seçin`}
                options={objects.map((each) => ({
                  value: each.id,
                  label: [each.code, each.name].filter(Boolean).join(" · "),
                }))}
                value={object}
                onChange={setObject}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <ChoiceField
            label="Bakım sıklığı"
            options={VISIT_FREQUENCY_OPTIONS}
            value={frequency}
            onChange={setFrequency}
          />
        </FormGridItem>
        <FormGridItem span={12}>
          <DayField
            label="İlk ziyaret"
            isRequired
            value={start}
            onChange={setStart}
          />
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

/** Yenile (FormDialog 480): the new end and the new fee, the increase suggested. */
const RenewDialog = ({
  contract,
  onClose,
  onSaved,
}: {
  readonly contract: ContractDetail;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call } = useService();
  const suggested = Math.round(
    (contract.amount * (10_000 + (contract.increasePct2 ?? 0))) / 10_000
  );
  const [endsOn, setEndsOn] = useState(
    yearAfter(
      new Date(Date.parse(`${contract.endsOn}T00:00:00Z`) + 86_400_000)
        .toISOString()
        .slice(0, 10)
    )
  );
  const [amount, setAmount] = useState(liraText(suggested));
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const submit = async (): Promise<void> => {
    const fee = kurusOf(amount === "" ? "0" : amount);
    if (fee === null) {
      setError("Dönem bedelini tutar olarak yazın (ör. 1.250,00).");
      return;
    }
    setSaving(true);
    try {
      await call("contract.renew", { id: contract.id, endsOn, amount: fee });
      toast.success("Sözleşme yenilendi.");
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
      title={`Sözleşmeyi yenile · ${contract.code}`}
      submitLabel="Yenile"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      testId="contract-renew-dialog"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <DayField
            label="Yeni bitiş"
            isRequired
            value={endsOn}
            onChange={setEndsOn}
          />
        </FormGridItem>
        <FormGridItem span={12}>
          <Field
            label="Yeni dönem bedeli (TL)"
            hint={
              contract.increasePct2 === null
                ? "Bugünkü bedel önerildi."
                : `Bugünkü bedele %${(contract.increasePct2 / 100).toLocaleString("tr-TR")} artış eklendi.`
            }
          >
            {(props) => (
              <Input
                {...props}
                inputMode="decimal"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

/** Feshet, Yenilenmedi (FormDialog 480): the reason, and the day or the firm it went to. */
const ReasonDialog = ({
  title,
  submitLabel,
  withDay = false,
  withLostTo = false,
  unpaidDebt = 0,
  onClose,
  onSubmit,
}: {
  readonly title: string;
  readonly submitLabel: string;
  readonly withDay?: boolean;
  readonly withLostTo?: boolean;
  /** What was written on the customer's debt and not paid (kuruş): whether it goes too is asked. */
  readonly unpaidDebt?: number;
  readonly onClose: () => void;
  readonly onSubmit: (values: {
    reason: string;
    day: string;
    lostTo: string;
    removesDebt: boolean;
  }) => Promise<void>;
}): ReactElement => {
  const [reason, setReason] = useState("");
  const [day, setDay] = useState(todayIso());
  const [lostTo, setLostTo] = useState("");
  const [removesDebt, setRemovesDebt] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const submit = async (): Promise<void> => {
    if (reason.trim() === "" || (withLostTo && lostTo.trim() === "")) {
      setError(
        withLostTo ? "Nedeni ve geçilen firmayı yazın." : "Nedenini yazın."
      );
      return;
    }
    setSaving(true);
    try {
      await onSubmit({
        reason: reason.trim(),
        day,
        lostTo: lostTo.trim(),
        removesDebt,
      });
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={title}
      submitLabel={submitLabel}
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      testId="contract-reason-dialog"
    >
      <FormGrid>
        {withDay ? (
          <FormGridItem span={12}>
            <DayField
              label="Fesih günü"
              isRequired
              value={day}
              onChange={setDay}
            />
          </FormGridItem>
        ) : null}
        {unpaidDebt > 0 ? (
          <FormGridItem span={12}>
            <Checkbox
              label={`Yazılmış ${formatMoney(unpaidDebt)} borç da silinsin`}
              checked={removesDebt}
              onChange={(event) => setRemovesDebt(event.target.checked)}
            />
          </FormGridItem>
        ) : null}
        <FormGridItem span={12}>
          <Field label="Neden" isRequired>
            {(props) => (
              <Input
                {...props}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        {withLostTo ? (
          <FormGridItem span={12}>
            <Field label="Geçilen firma" isRequired>
              {(props) => (
                <Input
                  {...props}
                  value={lostTo}
                  onChange={(event) => setLostTo(event.target.value)}
                />
              )}
            </Field>
          </FormGridItem>
        ) : null}
      </FormGrid>
    </WriteFormDialog>
  );
};

export { ContractDialog, ContractPage, ContractsTab, CustomerField };
