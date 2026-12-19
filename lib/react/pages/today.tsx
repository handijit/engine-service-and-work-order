import {
  ContextualTip,
  HomePage,
  StartChecklist,
  useNavigation,
} from "@handijitcom/app-kit/react";
import { useSeen } from "@handijitcom/app-kit/program-react";
import { formatDate } from "@handijitcom/ui";
import type { ReactElement } from "react";

import { todayIso, useLoad, useService } from "../kit";
import type { ServiceRoute } from "../routes";
import {
  countOf,
  listWorkOrders,
  objectText,
  OPEN_STATES,
  workOrderMeta,
  workOrderStatus,
} from "../views";
import type { WorkOrderRow } from "../views";

/** What the customers owe (`billing.receivables`): Bugün's "Ödenmemiş alacaklar". */
type Receivables = {
  readonly count: number;
  readonly amount: number;
  readonly overdue: { readonly count: number; readonly amount: number };
};

/** The order the waiting work is shown in: what needs the counter first. */
const URGENCY: Readonly<Record<string, number>> = {
  completed: 0,
  awaiting_approval: 1,
  awaiting_parts: 2,
  in_progress: 3,
  planned: 4,
  open: 5,
};

/**
 * Bugün (HomePage): the objects in the shop, those waiting for the customer's approval or a part,
 * those ready to hand back, the waiting work most urgent first and the one main action, the
 * intake.
 */
const TodayPage = (): ReactElement => {
  const { call, has, lower, profile, program } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const checklistSeen = useSeen("service.home.checklist");
  const tipSeen = useSeen("service.home.tip");
  const load = useLoad(async () => {
    const [counts, open, company, backups, staff, receivables] =
      await Promise.all([
        call<Record<string, number>>("workorder.view.counts", {}),
        listWorkOrders(call, {
          statuses: [...OPEN_STATES, "completed"],
          limit: 100,
        }),
        call<{ name?: string; phone?: string | null } | null>(
          "shell.company.get",
          {}
        ).catch(() => null),
        program.backups.list().catch(() => []),
        has("personnel")
          ? call<{ counts: { active: number } }>("personnel.summary", {}).then(
              (summary) => summary.counts.active,
              () => 0
            )
          : Promise.resolve(0),
        call<Receivables>("billing.receivables", {}).catch(() => null),
      ]);
    return {
      counts,
      waiting: [...open.rows].sort(
        (a, b) => (URGENCY[a.status] ?? 9) - (URGENCY[b.status] ?? 9)
      ),
      hasCompany:
        company !== null && (company.phone ?? "") !== "" && company.name !== "",
      hasBackup: backups.length > 0,
      hasStaff: staff > 0,
      receivables,
    };
  }, []);
  const counts = load.data?.counts ?? {};
  const intake = (): void => navigation.navigate({ view: "intake" });
  const orders = (tab: string): void =>
    navigation.navigate({ view: "work-orders", tab });
  const checklist = [
    {
      id: "company",
      label: "Firma bilgilerinizi girin",
      hint: "Fişlerde adınız ve telefonunuz yazar.",
      isDone: load.data?.hasCompany === true,
      onSelect: () =>
        navigation.navigate({ view: "settings", section: "company" }),
    },
    {
      id: "intake",
      label: `İlk ${lower("object.acc")} kabul edin`,
      hint: `${profile.intake.title} düğmesiyle.`,
      isDone: (counts.all ?? 0) > 0,
      onSelect: intake,
    },
    // Personel (7.0): the ustas with their net salaries, planned in the calendar.
    ...(has("personnel")
      ? [
          {
            id: "staff",
            label: "Ustalarınızı ekleyin",
            hint: "Personel > Yeni personel: aylık net maaşıyla.",
            isDone: load.data?.hasStaff === true,
            onSelect: () => navigation.navigate({ view: "staff" }),
          },
        ]
      : []),
    {
      id: "backup",
      label: "İlk yedeği alın",
      hint: "Ayarlar > Yedekleme.",
      isDone: load.data?.hasBackup === true,
      onSelect: () =>
        navigation.navigate({ view: "settings", section: "backup" }),
    },
  ];
  const isChecklistShown =
    checklistSeen.isSeen === false && checklist.some((item) => !item.isDone);
  const waiting: readonly WorkOrderRow[] = load.data?.waiting ?? [];
  const receivables = load.data?.receivables ?? null;
  const debtors = (): void =>
    navigation.navigate({ view: "customers", tab: "debtors" });
  return (
    <HomePage
      subtitle={formatDate(todayIso())}
      primaryAction={{ label: profile.intake.title, onClick: intake }}
      tiles={[
        {
          id: "inside",
          label: `İçerideki ${lower("object.plural")}`,
          count: countOf(counts, OPEN_STATES),
          tone: "info",
          onOpen: () => orders("open"),
        },
        {
          id: "approval",
          label: "Onay bekleyen",
          count: counts.awaiting_approval ?? 0,
          tone: "warning",
          onOpen: () => orders("approval"),
        },
        {
          id: "parts",
          label: "Parçası gelen",
          count: counts.arrived ?? 0,
          tone: "info",
          onOpen: () => orders("arrived"),
        },
        {
          id: "ready",
          label: "Teslime hazır",
          count: counts.completed ?? 0,
          tone: "success",
          onOpen: () => orders("ready"),
        },
        // ORTAK §17: the customers who owe, what they owe and a warning for the overdue (red);
        // no reminders.
        ...(receivables === null
          ? []
          : [
              {
                id: "receivables",
                label: "Ödenmemiş alacaklar",
                count: receivables.count,
                tone:
                  receivables.overdue.count > 0
                    ? ("danger" as const)
                    : ("warning" as const),
                // The way on, the overdue said first: the amounts are in Borçlular.
                hint:
                  receivables.overdue.count > 0
                    ? `${String(receivables.overdue.count)} vadesi geçti · Borçlular`
                    : "Borçlular",
                onOpen: debtors,
              },
            ]),
      ]}
      nextUpTitle="Bekleyen işler"
      nextUp={waiting.slice(0, 10).map((row) => ({
        id: row.id,
        title: row.code,
        // TASARIM §6: the vehicle and the customer open their own pages; the title the work order.
        references: [
          ...(row.objectId === null || objectText(row) === ""
            ? []
            : [
                {
                  label: objectText(row),
                  onOpen: () =>
                    navigation.navigate({
                      view: "object",
                      id: row.objectId as string,
                    }),
                },
              ]),
          ...(row.customerId === null || row.customer === ""
            ? []
            : [
                {
                  label: row.customer,
                  onOpen: () =>
                    navigation.navigate({
                      view: "customer",
                      id: row.customerId as string,
                    }),
                },
              ]),
        ],
        meta: workOrderMeta(row),
        status: workOrderStatus(row.status),
        onOpen: () => navigation.navigate({ view: "work-order", id: row.id }),
      }))}
      onShowAll={() => orders("all")}
      emptyNextUp={{
        text: `Bekleyen ${lower("workOrder")} yok. Yeni ${lower("object")} geldiğinde ${profile.intake.title.toLocaleLowerCase("tr-TR")} ile başlayın.`,
      }}
      {...(isChecklistShown
        ? {
            checklist: (
              <StartChecklist
                items={checklist}
                onDismiss={() => void checklistSeen.markSeen()}
              />
            ),
          }
        : {})}
      {...(tipSeen.isSeen !== false
        ? {}
        : {
            tip: (
              <ContextualTip
                title="Kutulara tıklayın"
                onDismiss={() => void tipSeen.markSeen()}
              >
                Her kutu o durumdaki {lower("workOrder.plural")} listesini açar.
              </ContextualTip>
            ),
          })}
      isLoading={load.isLoading}
      error={load.error}
      onRetry={load.reload}
      testId="today-page"
    />
  );
};

export { TodayPage };
