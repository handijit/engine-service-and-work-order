import { navCommands } from "@handijitcom/app-kit";
import {
  AppShell,
  GlobalSearch,
  NavigationProvider,
  useCommandPalette,
  useNavigation,
} from "@handijitcom/app-kit/react";
import { CommandPalette } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useEffect, useMemo, useState } from "react";

import type { ServiceBridge } from "./bridge";
import { operationInvoke, valueOf } from "./bridge";
import { SERVICE_RECORD_SCREENS, ServiceRecordScreen } from "./screens";
import { Approvals } from "./approvals";
import { CashClose } from "./cash-close";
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

const Frame = ({
  bridge,
  layout,
}: {
  bridge: ServiceBridge;
  layout: Layout;
}): ReactElement => {
  const navigation = useNavigation<ServiceRoute>();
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
  const commands = [
    ...navCommands(groups, { group: "Git", navigate: navigation.navigate }),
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
  const { navigate } = navigation;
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
    <AppShell
      brand={{ name: layout.name, mark: layout.mark }}
      groups={groups}
      onOpenCommands={palette.open}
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
      {view === "settings" ? (
        <ServiceSettings bridge={bridge} />
      ) : view === "cash-close" ? (
        <CashClose bridge={bridge} />
      ) : view === "intake" ? (
        <Intake bridge={bridge} />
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
      ) : view in SERVICE_RECORD_SCREENS ? (
        <ServiceRecordScreen key={view} screen={view} invoke={invoke} />
      ) : (
        <p>Bu ekran sonraki sürümle gelecek.</p>
      )}
    </AppShell>
  );
};

/**
 * The frame of a service program (engine document section 6, `shell`): the sidebar main composed
 * at start, the global search (Ctrl+K: a plate, a phone, a work order's number, a name), the
 * command palette (Ctrl+Shift+P: every section, a backup now, the Excel file) and the screens:
 * the records, the workshop's hand-made screens and Settings.
 */
const ServiceShell = ({ bridge }: { bridge: ServiceBridge }): ReactElement => {
  const [layout, setLayout] = useState<Layout | null>(null);
  useEffect(() => {
    void bridge
      .invoke("service:layout")
      .then((value) => setLayout(value as Layout));
  }, [bridge]);
  if (layout === null) return <p>Program açılıyor…</p>;
  const first = layout.groups[0]?.items[0]?.id ?? "settings";
  return (
    <NavigationProvider<ServiceRoute> initial={{ view: first }}>
      <Frame bridge={bridge} layout={layout} />
    </NavigationProvider>
  );
};

export type { ServiceRoute };
export { ServiceShell };
