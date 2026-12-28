import {
  ContextualTip,
  HomePage,
  StartChecklist,
  useNavigation,
} from "@handijitcom/app-kit/react";
import { useSeen } from "@handijitcom/app-kit/program-react";
import { safekeepingStatus } from "@handijitcom/engine-service-and-work-order";
import { formatDate, formatMoney } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { homeOf, homeTiles, loadHome } from "../home-tiles";
import { todayIso, useLoad, useService } from "../kit";
import type { Page } from "../kit";
import type { ServiceRoute } from "../routes";
import {
  isFieldProgram,
  listWorkOrders,
  objectText,
  OPEN_STATES,
  workOrderStatus,
} from "../views";
import type { WorkOrderRow } from "../views";
import { bothText, OpenEarlierDialog, useEarlierFile } from "./earlier-records";
import { setText } from "./storage-kit";
import type { StoredItem } from "./storage-kit";

/** How long a job has been here ("3 gündür içeride"); at the customer's, how long it is open. */
const sinceText = (day: string, isField: boolean): string => {
  const days = Math.round((Date.parse(todayIso()) - Date.parse(day)) / 864e5);
  if (days <= 0) return isField ? "bugün açıldı" : "bugün geldi";
  return `${String(days)} gündür ${isField ? "açık" : "içeride"}`;
};

/**
 * Bugün (HomePage): the profile's figures (`profile.home`; by default the jobs under way, those
 * waiting for a part and what the customers owe), its waiting list (the open work orders, those
 * waiting for a part last, or a tyre hotel's sets going out today) and the one main action, the
 * intake.
 */
const TodayPage = (): ReactElement => {
  const { call, has, lower, profile, program, term } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const checklistSeen = useSeen("service.home.checklist");
  const tipSeen = useSeen("service.home.tip");
  const earlierSeen = useSeen("service.home.earlier-file");
  const earlier = useEarlierFile();
  const [isAsking, setAsking] = useState(false);
  const home = homeOf(profile);
  const isStorage = home.nextUp === "storage";
  const load = useLoad(async () => {
    const [data, open, deferred, company, backups, staff, sets] =
      await Promise.all([
        loadHome(call, profile),
        isStorage
          ? Promise.resolve({ rows: [] as WorkOrderRow[], total: 0 })
          : listWorkOrders(call, {
              statuses: OPEN_STATES,
              limit: 100,
            }),
        // A program without reminders says the works an earlier version deferred to a day come.
        isStorage || profile.customerTabs.includes("recalls")
          ? Promise.resolve(0)
          : call<{ due: number }>("workorder.deferred.list", {}).then(
              ({ due }) => due,
              () => 0
            ),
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
          : call<Page<unknown>>("staff.employee:list", { limit: 1 }).then(
              (page) => page.total,
              () => 0
            ),
        isStorage
          ? call<Page<unknown>>("safekeeping.view.list", {
              statuses: ["received", "stored", "out", "released"],
              limit: 1,
            }).then(
              (page) => page.total,
              () => 0
            )
          : Promise.resolve(0),
      ]);
    return {
      data,
      deferred,
      waiting: [...open.rows].sort(
        (a, b) =>
          Number(a.status === "awaiting_parts") -
          Number(b.status === "awaiting_parts")
      ),
      hasCompany:
        company !== null && (company.phone ?? "") !== "" && company.name !== "",
      hasBackup: backups.length > 0,
      hasStaff: staff > 0,
      hasSets: sets > 0,
    };
  }, []);
  const counts = load.data?.data.counts ?? {};
  // The one main action: the intake, else (a program whose job starts with a call) a new call.
  const start =
    profile.intake === undefined
      ? {
          label: "Yeni çağrı",
          onClick: () => navigation.navigate({ view: "calls", isNew: true }),
        }
      : {
          label: profile.intake.title,
          isNew: true,
          onClick: () => navigation.navigate({ view: "intake" }),
        };
  const checklist = [
    {
      id: "company",
      label: "Firma bilgilerinizi girin",
      hint: "Fişlerde adınız ve telefonunuz yazar.",
      isDone: load.data?.hasCompany === true,
      onSelect: () =>
        navigation.navigate({ view: "settings", section: "company" }),
    },
    // A tyre hotel places its sets in its racks: the layout comes first.
    ...(isStorage
      ? [
          {
            id: "racks",
            label: "Raf düzeninizi tanımlayın",
            hint: `${profile.labels?.storage ?? term("custody.plural")} > Raf düzeni: bloklar, raflar ve gözler.`,
            isDone: (load.data?.data.storage?.bins ?? 0) > 0,
            onSelect: () =>
              navigation.navigate({ view: "storage", tab: "racks" }),
          },
          {
            id: "intake",
            label: "İlk takımı rafa koyun",
            hint: `${start.label} düğmesiyle.`,
            isDone: load.data?.hasSets === true,
            onSelect: start.onClick,
          },
        ]
      : [
          {
            id: "intake",
            // A program whose job starts with a call opens its first job from a call.
            label:
              profile.intake === undefined
                ? `İlk ${lower("workOrder.acc")} açın`
                : `İlk ${lower("object.acc")} kabul edin`,
            hint:
              profile.intake === undefined
                ? `${start.label} düğmesiyle; çağrının sayfasından ${lower("workOrder")} açılır.`
                : `${start.label} düğmesiyle.`,
            isDone: (counts.all ?? 0) > 0,
            onSelect: start.onClick,
          },
        ]),
    // The staff, planned in the calendar: the page Personel's.
    {
      id: "staff",
      label: "Çalışanlarınızı ekleyin",
      hint: has("personnel")
        ? "Personel > Yeni personel: aylık net maaşıyla."
        : "Personel > Yeni personel.",
      isDone: load.data?.hasStaff === true,
      onSelect: () => navigation.navigate({ view: "staff" }),
    },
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
  const deferred = load.data?.deferred ?? 0;
  const goingOut: readonly StoredItem[] =
    load.data?.data.storage?.goingOut ?? [];
  const tiles =
    load.data === null
      ? []
      : homeTiles(profile, {
          data: load.data.data,
          navigate: (route) => navigation.navigate(route),
          term,
          isField: isFieldProgram(profile),
        });
  return (
    <HomePage
      subtitle={formatDate(todayIso())}
      primaryAction={start}
      tiles={tiles}
      nextUpTitle={isStorage ? "Bugün çıkacak" : "Bekleyen işler"}
      nextUp={
        isStorage
          ? goingOut.slice(0, 10).map((item) => ({
              id: item.id,
              title: item.label,
              references: [
                // The row is the set: its vehicle's plate opens the vehicle, as in Lastik deposu.
                ...(item.objectId === null || item.objectCode === ""
                  ? []
                  : [
                      {
                        label: item.objectCode,
                        onOpen: () =>
                          navigation.navigate({
                            view: "object",
                            id: item.objectId as string,
                          }),
                      },
                    ]),
                {
                  label: item.account,
                  onOpen: () =>
                    navigation.navigate({
                      view: "customer",
                      id: item.accountId,
                    }),
                },
              ],
              meta: [setText(item), item.bin === null ? "" : `Göz ${item.bin}`]
                .filter(Boolean)
                .join(" · "),
              status: safekeepingStatus(item.status),
              onOpen: () =>
                navigation.navigate({ view: "storage-item", id: item.id }),
            }))
          : [
              ...(deferred === 0
                ? []
                : [
                    {
                      id: "deferred",
                      title: "Ertelenen işler",
                      meta: `${String(deferred)} işin günü geldi`,
                      status: { label: term("recall"), tone: "warning" },
                      onOpen: () =>
                        navigation.navigate({
                          view: "customers",
                          tab: "recalls",
                        }),
                    } as const,
                  ]),
              ...waiting.slice(0, 10).map((row) => ({
                id: row.id,
                // The job is known by what came in; its number says one without an object.
                title: objectText(row) || row.code,
                references: [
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
                meta: [
                  row.work ?? "",
                  sinceText(row.openedOn, isFieldProgram(profile)),
                  row.total === null || row.total === 0
                    ? ""
                    : formatMoney(row.total),
                ]
                  .filter(Boolean)
                  .join(" · "),
                status: workOrderStatus(row.status, term, row.flow),
                onOpen: () =>
                  navigation.navigate({ view: "work-order", id: row.id }),
              })),
            ]
      }
      {...(isStorage
        ? {}
        : {
            onShowAll: () =>
              navigation.navigate({ view: "work-orders", tab: "all" }),
          })}
      emptyNextUp={{
        text: isStorage
          ? "Bugün çıkacak takım yok. Sezon davetinden randevu verdiğiniz takımlar o gün burada görünür."
          : profile.intake === undefined
            ? `Bekleyen ${lower("workOrder")} yok. Yeni iş geldiğinde ${start.label.toLocaleLowerCase("tr-TR")} ile başlayın.`
            : `Bekleyen ${lower("workOrder")} yok. Yeni ${lower("object")} geldiğinde ${start.label.toLocaleLowerCase("tr-TR")} ile başlayın.`,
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
      {...(earlier !== null && earlierSeen.isSeen === false
        ? {
            // Said before any other tip: records the user has in the file beside this one.
            tip: (
              <ContextualTip
                title="Önceki sürümün kayıtları duruyor"
                action={{
                  label: "Önceki kayıtlara geç",
                  onClick: () => setAsking(true),
                }}
                onDismiss={() => void earlierSeen.markSeen()}
              >
                {`${bothText(earlier, lower("workOrder"))} Sonra da geçebilirsiniz: Ayarlar > Yedekleme.`}
                {isAsking ? (
                  <OpenEarlierDialog
                    found={earlier}
                    onClose={() => setAsking(false)}
                  />
                ) : null}
              </ContextualTip>
            ),
          }
        : tipSeen.isSeen !== false
          ? {}
          : {
              tip: (
                <ContextualTip
                  title="Kutulara tıklayın"
                  onDismiss={() => void tipSeen.markSeen()}
                >
                  {/* A tile counts calls, jobs, reminders or sets: each opens its own list. */}
                  Her kutu saydığı listeyi açar.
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
