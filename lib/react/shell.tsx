import { navCommands } from "@handijitcom/app-kit";
import {
  AppShell,
  GlobalSearch,
  NavigationProvider,
  ReadOnlyBanner,
  ReadOnlyProvider,
  useCommandPalette,
  useNavigation,
} from "@handijitcom/app-kit/react";
import { readOnlyNoticeOf } from "@handijitcom/subscription";
import type { SubscriptionState } from "@handijitcom/subscription";
import {
  AddonsScreen,
  SubscriptionActions,
  SubscriptionGate,
  subscriptionClient,
  TrialStatus,
  useSubscription,
} from "@handijitcom/subscription/react";
import type { SubscriptionClient } from "@handijitcom/subscription/react";
import { Alert, Button, CommandPalette, Tour } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";

import type { ServiceBridge } from "./bridge";
import { operationInvoke, valueOf } from "./bridge";
import { SERVICE_RECORD_SCREENS, ServiceRecordScreen } from "./screens";
import { Approvals } from "./approvals";
import { CashClose } from "./cash-close";
import { Commission } from "./commission";
import { Compare } from "./compare";
import { Dashboard } from "./dashboard";
import { Feedback } from "./feedback";
import { Recalls } from "./recalls";
import { Reports } from "./reports";
import { Intake } from "./intake";
import { DayPlan, Reschedule, WorkshopBoard } from "./planning";
import { Safekeeping, Uncollected } from "./safekeeping";
import { ServiceSettings } from "./settings";

/** A screen of the shell: a record screen's code or `settings`, with a record's id. */
type ServiceRoute = { readonly view: string; readonly id?: string };

/** The layout main composed at start (`service:layout`). */
type Layout = {
  name: string;
  mark: string;
  groups: {
    id: string;
    label?: string;
    items: { id: string; label: string }[];
  }[];
  /** The licence's add-ons the program opened with. */
  addons: string[];
  /** The tour's stops (section 8 `tour`): the screen each opens and what it says there. */
  tour: { id: string; screen: string; title: string; text: string }[];
};

/** Where the page remembers that the tour was seen (per computer, a convenience). */
const TOUR_SEEN = "service.tour.seen";

const tourSeen = (): boolean => {
  try {
    return window.localStorage.getItem(TOUR_SEEN) === "1";
  } catch {
    return false;
  }
};

const markTourSeen = (): void => {
  try {
    window.localStorage.setItem(TOUR_SEEN, "1");
  } catch {
    // A blocked storage only means the tour may open again next time.
  }
};

const TOUR_LABELS = {
  next: "İleri",
  back: "Geri",
  finish: "Bitir",
  skip: "Turu geç",
  progress: (current: number, total: number) =>
    `${String(current)} / ${String(total)}`,
};

type Hit = { kind: string; id: string; title: string; subtitle?: string };

/** The screen a search hit opens. */
const SCREEN_OF_HIT: Readonly<Record<string, string>> = {
  object: "objects",
  account: "accounts",
  "work-order": "work-orders",
  product: "catalog",
};

const KIND_LABELS = {
  object: "Nesne",
  account: "Hesap",
  "work-order": "İş emri",
  product: "Ürün",
};

/** The function keys of section 6.1's screens. */
const SCREEN_KEYS: Readonly<Record<string, string>> = {
  F2: "intake",
  F4: "day-plan",
  F8: "approvals",
};

/** The company's day (Istanbul) of an instant, for the day plan's first day. */
const dayOf = (instant: number): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Istanbul" }).format(
    instant
  );

/** One trial counter with its limit (main's `service:trial`), as `TrialStatus` shows it. */
type TrialLine = { key: string; label: string; used: number; max: number };

const Frame = ({
  bridge,
  layout,
  subscription,
}: {
  bridge: ServiceBridge;
  layout: Layout;
  subscription: SubscriptionClient;
}): ReactElement => {
  const navigation = useNavigation<ServiceRoute>();
  // The gate opens the frame only once main has decided: a state is there.
  const state = useSubscription(subscription) as SubscriptionState;
  // The trial's counters, read again whenever the licence changes (a write may have counted).
  const [usage, setUsage] = useState<TrialLine[]>([]);
  const { revision } = state;
  useEffect(() => {
    void bridge.invoke("service:trial").then(
      (lines) => setUsage(lines as TrialLine[]),
      () => undefined
    );
  }, [bridge, revision]);
  // An add-on the licence opened after the start attaches only at the next start (FAZ4 section 4).
  const added = state.addons.filter((addon) => !layout.addons.includes(addon));
  const palette = useCommandPalette();
  const invoke = useMemo(() => operationInvoke(bridge), [bridge]);
  const groups = useMemo(
    () =>
      layout.groups.map((group) => ({
        ...group,
        items: group.items.map((item) => ({
          ...item,
          route: { view: item.id },
        })),
      })),
    [layout]
  );
  const { navigate } = navigation;
  const [touring, setTouring] = useState(false);
  const startTour = useCallback(() => {
    const first = layout.tour[0];
    if (first === undefined) return;
    navigate({ view: first.screen });
    setTouring(true);
  }, [layout, navigate]);
  // The first start with sample data opens the tour once (section 10).
  useEffect(() => {
    if (layout.tour.length === 0 || tourSeen()) return;
    void valueOf<{ rows: number }>(invoke("sample.status", {})).then(
      (status) => {
        if (status.rows > 0) startTour();
      },
      () => undefined
    );
  }, [invoke, layout, startTour]);
  const commands = [
    ...navCommands(groups, { group: "Git", navigate: navigation.navigate }),
    {
      id: "tour",
      label: "Turu başlat",
      group: "Eylemler",
      onSelect: startTour,
    },
    {
      id: "backup-now",
      label: "Şimdi yedek al",
      group: "Eylemler",
      onSelect: () => void bridge.invoke("backup:create"),
    },
    {
      id: "export-excel",
      label: "Excel'e aktar",
      group: "Eylemler",
      onSelect: () => void bridge.invoke("transfer:export-excel", {}),
    },
  ];
  // Section 6.1's keys: F2 the intake, F4 the day plan, F8 the approvals (when they are on).
  const [today] = useState(() => dayOf(Date.now()));
  useEffect(() => {
    const on = new Set(
      layout.groups.flatMap((group) => group.items.map((item) => item.id))
    );
    const onKey = (event: KeyboardEvent): void => {
      const target = SCREEN_KEYS[event.key];
      if (target !== undefined && on.has(target)) navigate({ view: target });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [layout, navigate]);
  const { view } = navigation.route;
  return (
    <ReadOnlyProvider notice={readOnlyNoticeOf(state)}>
      <AppShell
        brand={{ name: layout.name, mark: layout.mark }}
        groups={groups}
        onOpenCommands={palette.open}
        onOpenAddons={() => navigate({ view: "addons" })}
        banner={
          <>
            <ReadOnlyBanner
              actions={
                <SubscriptionActions
                  client={subscription}
                  onSignIn={() => void bridge.invoke("auth:sign-in")}
                />
              }
            />
            {added.length === 0 ? null : (
              <Alert
                data-testid="restart-notice"
                title="Yeni eklenti açıldı"
                action={
                  <Button onClick={() => void bridge.invoke("service:restart")}>
                    Yeniden başlat
                  </Button>
                }
              >
                Satın aldığınız eklentinin çalışması için programı yeniden
                başlatın. Kayıtlarınız korunur.
              </Alert>
            )}
          </>
        }
        footer={<TrialStatus usage={usage} client={subscription} />}
        search={
          <GlobalSearch<Hit>
            search={(text) => valueOf<Hit[]>(invoke("shell.search", { text }))}
            onOpen={(hit) =>
              navigation.navigate({
                view: SCREEN_OF_HIT[hit.kind] as string,
                id: hit.id,
              })
            }
            kindLabels={KIND_LABELS}
            placeholder="Plaka, telefon, iş emri no ya da ad"
          />
        }
      >
        <CommandPalette
          key={palette.paletteKey}
          {...palette.paletteProps}
          onClose={palette.close}
          items={commands}
          label="Komut paleti"
          searchPlaceholder="Komut ara"
          emptyMessage="Komut bulunamadı."
        />
        <Tour
          steps={layout.tour.map((stop) => ({
            id: stop.id,
            target: null,
            title: stop.title,
            content: stop.text,
          }))}
          isOpen={touring}
          onStepChange={(index) =>
            navigate({
              view: (layout.tour[index] as { screen: string }).screen,
            })
          }
          onClose={() => {
            setTouring(false);
            markTourSeen();
          }}
          labels={TOUR_LABELS}
        />
        {view === "settings" ? (
          <ServiceSettings bridge={bridge} />
        ) : view === "addons" ? (
          <AddonsScreen client={subscription} />
        ) : view === "cash-close" ? (
          <CashClose bridge={bridge} />
        ) : view === "intake" ? (
          <Intake bridge={bridge} />
        ) : view === "compare" ? (
          <Compare bridge={bridge} workOrder={navigation.route.id} />
        ) : view === "approvals" ? (
          <Approvals bridge={bridge} />
        ) : view === "day-plan" ? (
          <DayPlan bridge={bridge} today={today} />
        ) : view === "workshop-board" ? (
          <WorkshopBoard bridge={bridge} />
        ) : view === "reschedule" ? (
          <Reschedule bridge={bridge} today={today} />
        ) : view === "safekeeping" ? (
          <Safekeeping bridge={bridge} invoke={invoke} />
        ) : view === "uncollected" ? (
          <Uncollected bridge={bridge} />
        ) : view === "dashboard" ? (
          <Dashboard
            bridge={bridge}
            onOpen={(target) =>
              // A tile may lead to a report (`reports/<id>`) as well as to a screen.
              navigate(
                target.startsWith("reports/")
                  ? { view: "reports", id: target.slice("reports/".length) }
                  : { view: target }
              )
            }
          />
        ) : view === "reports" ? (
          <Reports
            key={navigation.route.id ?? "reports"}
            bridge={bridge}
            report={navigation.route.id}
          />
        ) : view === "recalls" ? (
          <Recalls bridge={bridge} addons={layout.addons} />
        ) : view === "feedback" ? (
          <Feedback bridge={bridge} />
        ) : view === "commission" ? (
          <Commission bridge={bridge} />
        ) : view in SERVICE_RECORD_SCREENS ? (
          <ServiceRecordScreen key={view} screen={view} invoke={invoke} />
        ) : (
          <p>Bu ekran sonraki sürümle gelecek.</p>
        )}
      </AppShell>
    </ReadOnlyProvider>
  );
};

/**
 * The frame of a service program (engine document section 6, `shell`): the sidebar main composed
 * at start, the global search (Ctrl+K: a plate, a phone, a work order's number, a name), the
 * command palette (Ctrl+Shift+P: every section, a backup now, the Excel file, the tour), the
 * tour (ui `Tour`, opened once on the first start with sample data) and the screens: the
 * dashboard, the records, the workshop's and the follow-up's hand-made screens and Settings.
 *
 * The subscription (`@handijitcom/subscription/react`, ORTAK section 11): the program waits for
 * main's decision (`SubscriptionGate`), then opens writable or read-only (the read-only strip with
 * the ways on; main refuses the writes), the trial's corner with its counters (`service:trial`),
 * the Add-ons screen (the sidebar's "Eklentiler") and, once the licence opens an add-on the start
 * did not attach, the restart notice (`service:restart`).
 */
const ServiceShell = ({
  bridge,
  subscription = subscriptionClient,
}: {
  bridge: ServiceBridge;
  /** The subscription's client; default the page's (over `window.desktop`). */
  subscription?: SubscriptionClient;
}): ReactElement => {
  const [layout, setLayout] = useState<Layout | null>(null);
  useEffect(() => {
    void bridge
      .invoke("service:layout")
      .then((value) => setLayout(value as Layout));
  }, [bridge]);
  if (layout === null) return <p>Program açılıyor…</p>;
  const first = layout.groups[0]?.items[0]?.id ?? "settings";
  return (
    <SubscriptionGate client={subscription}>
      <NavigationProvider<ServiceRoute> initial={{ view: first }}>
        <Frame bridge={bridge} layout={layout} subscription={subscription} />
      </NavigationProvider>
    </SubscriptionGate>
  );
};

export type { ServiceRoute };
export { ServiceShell };
