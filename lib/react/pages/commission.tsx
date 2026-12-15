import {
  ListPage,
  RecordPage,
  useNavigation,
} from "@handijitcom/app-kit/react";
import {
  DataTable,
  DateField,
  Field,
  FormDialog,
  FormGrid,
  FormGridItem,
  formatDate,
  formatMoney,
  Input,
  StatusBadge,
  toast,
} from "@handijitcom/ui";
import type { NextStep, StatusTone } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { sayError, todayIso, useLoad, useService } from "../kit";
import type { Page } from "../kit";
import { ServiceRecordDialog } from "../record-dialog";
import type { ServiceRoute } from "../routes";

type Period = {
  readonly id: string;
  readonly version: number;
  readonly label: string;
  readonly status: string;
  readonly startsOn: string;
  readonly endsOn: string;
  readonly totalAmount: number;
  readonly paidOn?: string | null;
};

type Rule = {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly method: string;
  readonly active: boolean;
};

type Entry = {
  readonly staffId: string;
  readonly name: string;
  readonly jobs: number;
  readonly baseAmount: number;
  readonly commissionAmount: number;
  readonly deductionAmount: number;
  readonly clawbackAmount: number;
  readonly payableAmount: number;
};

/** A period's state by its meaning: computed in progress, approved waiting for payment, paid. */
const STATUS: Readonly<Record<string, { label: string; tone: StatusTone }>> = {
  open: { label: "Açık", tone: "neutral" },
  computed: { label: "Hesaplandı", tone: "info" },
  in_approval: { label: "Onayda", tone: "warning" },
  approved: { label: "Ödeme bekliyor", tone: "warning" },
  paid: { label: "Ödendi", tone: "success" },
};
const statusOf = (status: string): { label: string; tone: StatusTone } =>
  STATUS[status] ?? { label: status, tone: "neutral" };

const METHODS: Readonly<Record<string, string>> = {
  percent: "İşçilikten yüzde",
  fixed: "İş başına tutar",
  stage_share: "Aşama payı",
};

const RULE_FIELDS = [
  "name",
  "method",
  "rate",
  "amount",
  "return_window_days",
  "active",
] as const;

/** This month up to today. */
const monthOf = (): { from: string; to: string } => {
  const today = todayIso();
  return { from: `${today.slice(0, 8)}01`, to: today };
};

/**
 * Usta primi (ListPage; the commission feature): the periods (computed from the work orders,
 * approved, paid) and the rules; a period opens its statement.
 */
const CommissionPage = ({
  tab: initial,
}: {
  readonly tab?: string;
}): ReactElement => {
  const { call, term } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const [tab, setTab] = useState(initial ?? "periods");
  const [search, setSearch] = useState("");
  const [dialog, setDialog] = useState<
    { kind: "period" } | { kind: "rule"; row?: Rule } | null
  >(null);
  const [round, setRound] = useState(0);
  const periods = useLoad(
    () => call<Period[]>("commission.period.list", {}),
    [round]
  );
  const rules = useLoad(
    () => call<Page<Rule>>("commission.rule:list", { limit: 200 }),
    [round]
  );
  const query = search.trim().toLocaleLowerCase("tr-TR");
  const periodRows = (periods.data ?? []).filter(
    (row) =>
      query === "" || row.label.toLocaleLowerCase("tr-TR").includes(query)
  );
  const ruleRows = (rules.data?.rows ?? []).filter(
    (row) => query === "" || row.name.toLocaleLowerCase("tr-TR").includes(query)
  );
  const current = tab === "periods" ? periods : rules;
  const saved = (): void => {
    setDialog(null);
    setRound((value) => value + 1);
  };
  return (
    <>
      <ListPage
        title={`${term("employee")} primi`}
        primaryAction={
          tab === "periods"
            ? {
                label: "Dönem hesapla",
                onClick: () => setDialog({ kind: "period" }),
              }
            : {
                label: "Yeni prim kuralı",
                onClick: () => setDialog({ kind: "rule" }),
              }
        }
        tabs={{
          items: [
            {
              id: "periods",
              label: "Dönemler",
              count: periods.data === null ? null : periods.data.length,
            },
            {
              id: "rules",
              label: "Prim kuralları",
              count: rules.data === null ? null : rules.data.total,
            },
          ],
          activeId: tab,
          onChange: (id) => {
            setTab(id);
            navigation.replace({ view: "commission", tab: id });
          },
        }}
        search={{
          value: search,
          onChange: setSearch,
          placeholder: tab === "periods" ? "Dönem adı" : "Kural adı",
        }}
        isLoading={current.isLoading && current.data === null}
        error={current.error}
        onRetry={current.reload}
        isEmpty={
          tab === "periods" ? periodRows.length === 0 : ruleRows.length === 0
        }
        isFiltered={search !== ""}
        onClearFilter={() => setSearch("")}
        empty={
          tab === "periods"
            ? {
                title: "Hesaplanmış dönem yok.",
                description:
                  "Dönem hesapla ile ayın primini iş emirlerinden hesaplayın.",
                action: {
                  label: "Dönem hesapla",
                  onClick: () => setDialog({ kind: "period" }),
                },
              }
            : {
                title: "Prim kuralı yok.",
                description:
                  "Ustaların işçilikten alacağı payı bir kuralla tanımlayın.",
                action: {
                  label: "Yeni prim kuralı",
                  onClick: () => setDialog({ kind: "rule" }),
                },
              }
        }
        testId="commission"
      >
        {tab === "periods" ? (
          <DataTable<Period>
            label="Dönemler"
            rows={periodRows}
            getRowKey={(row) => row.id}
            onRowActivate={(row) =>
              navigation.navigate({ view: "commission-period", id: row.id })
            }
            columns={[
              {
                key: "label",
                label: "Dönem",
                isAlwaysVisible: true,
                render: (row) => row.label,
              },
              {
                key: "from",
                label: "İlk gün",
                render: (row) => formatDate(row.startsOn),
              },
              {
                key: "to",
                label: "Son gün",
                render: (row) => formatDate(row.endsOn),
              },
              {
                key: "status",
                label: "Durum",
                render: (row) => {
                  const status = statusOf(row.status);
                  return (
                    <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
                  );
                },
              },
              {
                key: "total",
                label: "Toplam prim",
                isMoney: true,
                isAlwaysVisible: true,
                render: (row) => formatMoney(row.totalAmount),
              },
            ]}
          />
        ) : (
          <DataTable<Rule>
            label="Prim kuralları"
            rows={ruleRows}
            getRowKey={(row) => row.id}
            onRowActivate={(row) => setDialog({ kind: "rule", row })}
            columns={[
              {
                key: "name",
                label: "Ad",
                isAlwaysVisible: true,
                render: (row) => row.name,
              },
              {
                key: "method",
                label: "Tür",
                render: (row) => METHODS[row.method] ?? "–",
              },
              {
                key: "active",
                label: "Durum",
                render: (row) => (
                  <StatusBadge tone={row.active ? "success" : "neutral"}>
                    {row.active ? "Etkin" : "Kapalı"}
                  </StatusBadge>
                ),
              },
            ]}
          />
        )}
      </ListPage>
      {dialog?.kind === "period" ? (
        <PeriodDialog onClose={() => setDialog(null)} onSaved={saved} />
      ) : null}
      {dialog?.kind === "rule" ? (
        <ServiceRecordDialog
          record="commission_rule"
          fields={RULE_FIELDS}
          {...(dialog.row === undefined ? {} : { row: dialog.row })}
          title={
            dialog.row === undefined ? "Yeni prim kuralı" : dialog.row.name
          }
          onClose={() => setDialog(null)}
          onSaved={saved}
        />
      ) : null}
    </>
  );
};

/** Dönem hesapla (FormDialog 480): the period's first and last day, this month by default. */
const PeriodDialog = ({
  onClose,
  onSaved,
}: {
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call } = useService();
  const month = monthOf();
  const [from, setFrom] = useState(month.from);
  const [to, setTo] = useState(month.to);
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const submit = async (): Promise<void> => {
    if (from === "" || to === "" || from > to) {
      setError("İlk ve son günü seçin; ilk gün son günden sonra olamaz.");
      return;
    }
    setSaving(true);
    try {
      const done = await call<{ period: Period; warnings: unknown[] }>(
        "commission.period.compute",
        {
          startsOn: from,
          endsOn: to,
          ...(label.trim() === "" ? {} : { label: label.trim() }),
        }
      );
      toast.success(
        `${done.period.label} hesaplandı: ${formatMoney(done.period.totalAmount)}.`
      );
      onSaved();
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  return (
    <FormDialog
      isOpen
      onClose={onClose}
      title="Dönem hesapla"
      submitLabel="Hesapla"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      size="compact"
      testId="period-dialog"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field label="İlk gün" isRequired>
            {(props) => (
              <DateField
                {...props}
                value={from}
                onChange={(event) => setFrom(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label="Son gün" isRequired>
            {(props) => (
              <DateField
                {...props}
                value={to}
                onChange={(event) => setTo(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label="Dönem adı" hint="Boş bırakılırsa günlerden yazılır.">
            {(props) => (
              <Input
                {...props}
                value={label}
                onChange={(event) => setLabel(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </FormDialog>
  );
};

/**
 * A commission period (RecordPage): each technician's jobs, base and payable amount; its next
 * step (Onayla, Ödendi olarak işaretle) and its statement printed.
 */
const CommissionPeriodPage = ({
  id,
}: {
  readonly id: string;
}): ReactElement => {
  const { call, term, print } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const [round, setRound] = useState(0);
  const [isBusy, setBusy] = useState(false);
  const load = useLoad(
    () =>
      call<{ period: Period; entries: Entry[]; totalAmount: number }>(
        "commission.statement",
        { id }
      ),
    [id, round]
  );
  const statement = load.data;
  const period = statement?.period ?? null;
  const act = async (
    channel: string,
    input: Record<string, unknown>,
    said: string
  ): Promise<void> => {
    setBusy(true);
    try {
      await call(channel, input);
      toast.success(said);
    } catch (error) {
      toast.error(sayError(error));
    }
    setBusy(false);
    setRound((value) => value + 1);
  };
  const nextStep = ((): NextStep | undefined => {
    if (period === null) return undefined;
    const ref = { id: period.id, version: period.version };
    if (period.status === "computed")
      return {
        label: "Onayla",
        isLoading: isBusy,
        onClick: () =>
          void act("commission.period.approve", ref, "Dönem onaylandı."),
      };
    if (period.status === "approved")
      return {
        label: "Ödendi olarak işaretle",
        isLoading: isBusy,
        onClick: () =>
          void act(
            "commission.period.markPaid",
            ref,
            "Prim ödendi olarak işaretlendi."
          ),
      };
    return undefined;
  })();
  return (
    <RecordPage
      title={period?.label ?? "Prim dönemi"}
      {...(period === null
        ? {}
        : {
            status: statusOf(period.status),
            meta: `${formatDate(period.startsOn)} – ${formatDate(period.endsOn)} · ${formatMoney(statement?.totalAmount ?? 0)}`,
          })}
      back={{
        label: `${term("employee")} primi`,
        onClick: () => navigation.back(),
      }}
      {...(nextStep === undefined ? {} : { nextStep })}
      actions={
        period === null
          ? []
          : [
              {
                id: "print",
                label: "Dökümü yazdır",
                onSelect: () =>
                  void print({
                    output: "commission-statement",
                    record: period.id,
                  }),
              },
              ...(period.status === "open" || period.status === "computed"
                ? [
                    {
                      id: "recompute",
                      label: "Yeniden hesapla",
                      onSelect: () =>
                        void act(
                          "commission.period.compute",
                          { id: period.id, version: period.version },
                          "Dönem yeniden hesaplandı."
                        ),
                    },
                  ]
                : []),
            ]
      }
      isLoading={load.isLoading && statement === null}
      error={load.error}
      onRetry={load.reload}
      testId="commission-period"
      tabs={[
        {
          id: "staff",
          label: term("employee.plural"),
          count: statement?.entries.length ?? 0,
          content: (
            <DataTable<Entry>
              label={term("employee.plural")}
              rows={statement?.entries ?? []}
              getRowKey={(row) => row.staffId}
              emptyMessage="Bu dönemde prim doğuran iş yok."
              columns={[
                {
                  key: "name",
                  label: "Ad",
                  isAlwaysVisible: true,
                  render: (row) => row.name,
                },
                {
                  key: "jobs",
                  label: "İş",
                  isNumeric: true,
                  render: (row) => String(row.jobs),
                },
                {
                  key: "base",
                  label: "Matrah",
                  isMoney: true,
                  render: (row) => formatMoney(row.baseAmount),
                },
                {
                  key: "commission",
                  label: "Prim",
                  isMoney: true,
                  render: (row) => formatMoney(row.commissionAmount),
                },
                {
                  key: "deduction",
                  label: "Kesinti",
                  isMoney: true,
                  render: (row) =>
                    formatMoney(row.deductionAmount + row.clawbackAmount),
                },
                {
                  key: "payable",
                  label: "Ödenecek",
                  isMoney: true,
                  isAlwaysVisible: true,
                  render: (row) => formatMoney(row.payableAmount),
                },
              ]}
            />
          ),
        },
      ]}
    />
  );
};

export { CommissionPage, CommissionPeriodPage };
