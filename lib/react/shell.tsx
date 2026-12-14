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
import { isGlyphName, PROGRAMS } from "@handijitcom/program-identity";
import type { GlyphName } from "@handijitcom/program-identity";
import { ProgramLogo } from "@handijitcom/program-identity/react";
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
import { serviceWriteChannels } from "@handijitcom/engine-service-and-work-order";
import { Alert, Button, CommandPalette, Tour } from "@handijitcom/ui";
import type { ComponentProps, ReactElement } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";

import type { ServiceBridge } from "./bridge";
import { operationInvoke, valueOf } from "./bridge";
import { InvoicePanel, PeriodReport } from "./billing";
import { ObjectPlans } from "./plans";
import { SERVICE_RECORD_SCREENS, ServiceRecordScreen } from "./screens";
import { lower, TermsProvider, useTerm } from "./terms";
import type { Term } from "./terms";
import { WorkOrderEditor } from "./work-order";
import { Approvals } from "./approvals";
import { CashClose } from "./cash-close";
import { Commission } from "./commission";
import { PartsWaitingScreen, PurchaseOrdersScreen } from "./part-stock";
import { Compare } from "./compare";
import { Dashboard } from "./dashboard";
import { Feedback } from "./feedback";
import { Recalls } from "./recalls";
import { Reports } from "./reports";
import { Intake } from "./intake";
import { DayPlan, Reschedule, WorkshopBoard } from "./planning";
import { Safekeeping, Uncollected } from "./safekeeping";
import { ServiceSettings } from "./settings";
import { ServiceFirstRun } from "./first-run";
import { Deferred } from "./deferred";
import { Import, pickImportOf } from "./import";

/** A screen of the shell: a record screen's code or `settings`, with a record's id. */
type ServiceRoute = { readonly view: string; readonly id?: string };

/** The layout main composed at start (`service:layout`). */
type Layout = {
  name: string;
  /** The logo's letters (D27, deprecated), drawn only without a pictogram; empty: none. */
  mark: string;
  /** The program's id: its pictogram in program-identity's registry, unless `glyph` names one. */
  product?: string;
  glyph?: string;
  groups: {
    id: string;
    label?: string;
    items: { id: string; label: string }[];
  }[];
  /** The licence's add-ons the program opened with. */
  addons: string[];
  /** The program's modules (a screen asks which are on: the intake's plate with `vehicle`). */
  modules: string[];
  /** The tour's stops (section 8 `tour`): the screen each opens and what it says there. */
  tour: { id: string; screen: string; title: string; text: string }[];
};

/** The logo's pictogram (D35): the one the program names, else the registry's for its id. */
const glyphOf = (layout: Layout): GlyphName | undefined => {
  const glyph =
    layout.glyph ??
    (layout.product === undefined
      ? undefined
      : PROGRAMS[layout.product]?.glyph);
  return glyph !== undefined && isGlyphName(glyph) ? glyph : undefined;
};

/** The sidebar's brand: the D35 logo before the name, the letters only without a pictogram. */
const brandOf = (layout: Layout): ComponentProps<typeof AppShell>["brand"] => {
  const glyph = glyphOf(layout);
  if (glyph !== undefined)
    return {
      name: layout.name,
      logo: (
        <ProgramLogo glyph={glyph} size={22} label={`${layout.name} logosu`} />
      ),
    };
  return layout.mark === ""
    ? { name: layout.name }
    : { name: layout.name, mark: layout.mark };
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

/** The screen a search hit opens: a work order opens in its editor. */
const SCREEN_OF_HIT: Readonly<Record<string, string>> = {
  object: "objects",
  account: "accounts",
  "work-order": "work-order",
  product: "catalog",
};

/** The search hits' kinds in the sector's words. */
const kindLabels = (term: Term): Record<string, string> => ({
  object: term("object"),
  account: term("account"),
  "work-order": term("workOrder"),
  product: term("product"),
});

type DetailTabs = NonNullable<
  ComponentProps<typeof ServiceRecordScreen>["detailTabs"]
>;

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
  written,
}: {
  bridge: ServiceBridge;
  layout: Layout;
  subscription: SubscriptionClient;
  /** How many writes went through: the trial's counters are read again after each. */
  written: number;
}): ReactElement => {
  const navigation = useNavigation<ServiceRoute>();
  const term = useTerm();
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
  }, [bridge, revision, written]);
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
      // A key a screen took (the work order's sheet edits a cell with F2) stays there.
      const target = event.defaultPrevented
        ? undefined
        : SCREEN_KEYS[event.key];
      if (target !== undefined && on.has(target)) navigate({ view: target });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [layout, navigate]);
  const { view } = navigation.route;
  // A record screen's "İçe aktar" reads its file through main (`transfer:read-sheet`).
  const files = useMemo(() => ({ pickImport: pickImportOf(bridge) }), [bridge]);
  // The record screens' own tabs: a work order's editor, an invoice's billing, a plan.
  const plans = (
    object: (row: Record<string, unknown>) => string
  ): DetailTabs => [
    {
      id: "plans",
      // The object's own plan list is its child tab; this one adds the sector's suggestions.
      label: `${term("plan")} önerileri`,
      render: (row) => <ObjectPlans bridge={bridge} object={object(row)} />,
    },
  ];
  const detailTabs: Readonly<Record<string, DetailTabs>> = {
    "work-orders": [
      {
        id: "editor",
        label: term("workOrder"),
        render: (row) => (
          <Button
            onClick={() => navigate({ view: "work-order", id: String(row.id) })}
          >
            {`${term("workOrder")} ${String(row.code)} aç`}
          </Button>
        ),
      },
    ],
    invoices: [
      {
        id: "billing",
        label: "Kes ve tahsil et",
        render: (row) => <InvoicePanel bridge={bridge} id={String(row.id)} />,
      },
    ],
    // A fleet's, an insurer's or a company's period statement (audit N02).
    accounts: [
      {
        id: "period-report",
        label: "Dönem dökümü",
        render: (row) => (
          <PeriodReport bridge={bridge} account={String(row.id)} />
        ),
      },
    ],
    vehicles: plans((row) => String(row.object)),
    objects: plans((row) => String(row.id)),
  };
  return (
    <ReadOnlyProvider notice={readOnlyNoticeOf(state)}>
      <AppShell
        brand={brandOf(layout)}
        // A screen opened outside the menu names itself in the bar (E14, N33).
        {...(view === "work-order"
          ? { title: term("workOrder") }
          : view === "addons"
            ? { title: "Eklentiler" }
            : {})}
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
            kindLabels={kindLabels(term)}
            placeholder={`Plaka, telefon, ${lower(term("workOrder"))} no ya da ad`}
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
          <Intake
            bridge={bridge}
            modules={layout.modules}
            onOpenWorkOrder={(id) => navigate({ view: "work-order", id })}
          />
        ) : view === "work-order" ? (
          // Opened with its id: from the intake, a search hit, its record's tab.
          <WorkOrderEditor
            key={navigation.route.id}
            bridge={bridge}
            id={String(navigation.route.id)}
            modules={layout.modules}
          />
        ) : view === "compare" ? (
          <Compare bridge={bridge} workOrder={navigation.route.id} />
        ) : view === "deferred" ? (
          <Deferred bridge={bridge} />
        ) : view === "import" ? (
          <Import bridge={bridge} />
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
        ) : view === "parts-waiting" ? (
          <PartsWaitingScreen invoke={invoke} />
        ) : view === "purchase-orders" ? (
          <PurchaseOrdersScreen bridge={bridge} />
        ) : view in SERVICE_RECORD_SCREENS ? (
          <ServiceRecordScreen
            key={view}
            screen={view}
            invoke={invoke}
            files={files}
            {...(detailTabs[view] === undefined
              ? {}
              : { detailTabs: detailTabs[view] })}
          />
        ) : (
          <p>Bu ekran sonraki sürümle gelecek.</p>
        )}
      </AppShell>
    </ReadOnlyProvider>
  );
};

/**
 * The frame of a service program (engine document section 6, `shell`), in the sector's words
 * (`core.terms.get`, `TermsProvider`): the sidebar main composed at start, the global search
 * (Ctrl+K: a plate, a phone, a work order's number, a name), the command palette (Ctrl+Shift+P: every section, a backup now, the Excel file, the tour), the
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
  // Section 10's first start: asked once the layout is there; a file already started opens.
  const [opening, setOpening] = useState<{
    due: boolean;
    company: { version: number; name: string } | null;
  } | null>(null);
  // Every write that went through counts toward the trial's corner (audit E27).
  const [written, setWritten] = useState(0);
  const watched = useMemo<ServiceBridge>(() => {
    const writes = new Set(serviceWriteChannels());
    return {
      invoke: async (...call: Parameters<ServiceBridge["invoke"]>) => {
        const [channel, input] = call;
        const answer = await bridge.invoke(...call);
        if (
          channel === "service:invoke" &&
          writes.has((input as { channel: string }).channel) &&
          (answer as { ok?: boolean }).ok !== false
        )
          setWritten((count) => count + 1);
        return answer;
      },
    };
  }, [bridge]);
  // The sector's words (`core.terms.get`); the engine's until they come or when none answer.
  const [terms, setTerms] = useState<Readonly<Record<string, string>>>({});
  useEffect(() => {
    void bridge
      .invoke("service:layout")
      .then((value) => setLayout(value as Layout));
    void valueOf<Record<string, string>>(
      operationInvoke(bridge)("core.terms.get", {})
    ).then(
      (value) => setTerms({ ...value }),
      () => undefined
    );
    void valueOf<{
      due: boolean;
      company: { version: number; name: string } | null;
    }>(operationInvoke(bridge)("shell.firstRun", {})).then(
      // A file that cannot say (an older data process) opens as started.
      (value) => setOpening(value ?? { due: false, company: null }),
      () => setOpening({ due: false, company: null })
    );
  }, [bridge]);
  if (layout === null || opening === null) return <p>Program açılıyor…</p>;
  if (opening.due)
    return (
      <ServiceFirstRun
        bridge={watched}
        programName={layout.name}
        {...(glyphOf(layout) === undefined
          ? {}
          : {
              logo: (
                <ProgramLogo
                  glyph={glyphOf(layout) as GlyphName}
                  size={40}
                  label={`${layout.name} logosu`}
                />
              ),
            })}
        company={opening.company}
        onDone={() => setOpening({ due: false, company: null })}
      />
    );
  const first = layout.groups[0]?.items[0]?.id ?? "settings";
  return (
    <TermsProvider terms={terms}>
      <SubscriptionGate client={subscription}>
        <NavigationProvider<ServiceRoute> initial={{ view: first }}>
          <Frame
            bridge={watched}
            layout={layout}
            subscription={subscription}
            written={written}
          />
        </NavigationProvider>
      </SubscriptionGate>
    </TermsProvider>
  );
};

export type { ServiceRoute };
export { ServiceShell };
