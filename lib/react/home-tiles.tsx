import type { HomeTile } from "@handijitcom/app-kit/react";
import type {
  HomeTileId,
  ServiceProgramProfile,
} from "@handijitcom/engine-service-and-work-order";

import { formatMoney } from "@handijitcom/ui";

import { todayIso } from "./kit";
import type { Service } from "./kit";
import type { StoredItem } from "./pages/storage-kit";
import type { ServiceRoute } from "./routes";
import { countOf, isToGo, OPEN_STATES, WAITING_STATES } from "./views";

/** What the customers owe (`billing.receivables`): Bugün's "Borçlu müşteriler". */
type Receivables = {
  readonly count: number;
  readonly amount: number;
  readonly overdue: { readonly count: number; readonly amount: number };
};

/** A tyre hotel's day (`safekeeping.view.today`). */
type StorageToday = {
  readonly goingOut: readonly StoredItem[];
  readonly appointments: number;
  readonly uncollected: number;
  readonly freeBins: number;
  readonly bins: number;
};

/** The reads Bugün's tiles are drawn from; each read once, only when a tile needs it. */
type HomeData = {
  readonly counts: Readonly<Record<string, number>>;
  /** What the jobs under way come to. */
  readonly inside: { readonly total: number } | null;
  readonly receivables: Receivables | null;
  /** What was taken from the customers today. */
  readonly collected: {
    readonly count: number;
    readonly amount: number;
  } | null;
  /** What the till, the bank and the card machine hold. */
  readonly money: {
    readonly cash: number;
    readonly bank: number;
    readonly pos: number;
  } | null;
  /** How many parts are under their least stock. */
  readonly low: number | null;
  readonly storage: StorageToday | null;
  /** The calls still new, the urgent ones among them and the calls to ring back (`request.today`). */
  readonly calls: {
    readonly new: number;
    readonly urgent: number;
    readonly callbacks: number;
  } | null;
  /** Today's field jobs (`field.day`), the field module's. */
  readonly field: number | null;
  /** The reminder list's rows still to call (`recall.recall:list`: listed, invited). */
  readonly recalls: number | null;
};
type HomeSource = keyof HomeData;

/** What a tile is drawn with: the reads, the way to a screen and the sector's words. */
type TileContext = {
  readonly data: HomeData;
  readonly navigate: (route: ServiceRoute) => void;
  readonly term: (key: string) => string;
  /** The program's jobs are done at the customers'. */
  readonly isField: boolean;
};

/**
 * Bugün's tiles by id (12.0, `profile.home.tiles`): each is its module's, drawn from one read and
 * opening the list it counts. A module adds its tiles here (their read in `loadHome`).
 */
const HOME_TILES: Readonly<
  Record<
    HomeTileId,
    {
      readonly source: HomeSource;
      readonly tile: (context: TileContext) => HomeTile | null;
    }
  >
> = {
  // The jobs under way: the workshop's in the sector's word ("Onarımda"), the field's open.
  inside: {
    source: "inside",
    tile: ({ data, navigate, term, isField }) => ({
      id: "inside",
      label: isField ? "Açık işler" : term("workOrder.inProgress"),
      count: countOf(data.counts, OPEN_STATES),
      tone: "info",
      ...((data.inside?.total ?? 0) === 0
        ? {}
        : { hint: `Toplam ${formatMoney(data.inside?.total ?? 0)}` }),
      onOpen: () => navigate({ view: "work-orders", tab: "open" }),
    }),
  },
  // The jobs waiting for a part: the list opens with the waiting ones only.
  parts: {
    source: "counts",
    tile: ({ data, navigate, term }) => ({
      id: "awaiting-parts",
      label: term("part.waiters"),
      count: countOf(data.counts, WAITING_STATES),
      tone: "warning",
      onOpen: () =>
        navigate({ view: "work-orders", tab: "open", isWaiting: true }),
    }),
  },
  // ORTAK §17: the customers who owe, what they owe and a warning for the overdue (red); no
  // reminders.
  receivables: {
    source: "receivables",
    tile: ({ data, navigate }) =>
      data.receivables === null
        ? null
        : {
            id: "receivables",
            label: "Alacak",
            count: formatMoney(data.receivables.amount),
            tone: data.receivables.overdue.count > 0 ? "danger" : "warning",
            hint: [
              `${String(data.receivables.count)} müşteri`,
              ...(data.receivables.overdue.count > 0
                ? [`${String(data.receivables.overdue.count)} gecikmiş`]
                : []),
            ].join(" · "),
            onOpen: () => navigate({ view: "customers", tab: "debtors" }),
          },
  },
  // What the customers paid today; a refund is off it.
  collected: {
    source: "collected",
    tile: ({ data, navigate }) =>
      data.collected === null
        ? null
        : {
            id: "collected",
            label: "Bugün tahsil edilen",
            count: formatMoney(data.collected.amount),
            tone: "success",
            hint: `${String(data.collected.count)} tahsilat`,
            onOpen: () =>
              navigate({ view: "billing", tab: "collections", isToday: true }),
          },
  },
  // What Kasa ve faturalar heads its lists with, summed.
  money: {
    source: "money",
    tile: ({ data, navigate }) =>
      data.money === null
        ? null
        : {
            id: "money",
            label: "Kasa ve banka",
            count: formatMoney(
              data.money.cash + data.money.bank + data.money.pos
            ),
            tone: "info",
            hint: `Kasada ${formatMoney(data.money.cash)}`,
            onOpen: () => navigate({ view: "billing", tab: "money" }),
          },
  },
  // The parts under their least stock, as the list it opens reads them.
  "low-stock": {
    source: "low",
    tile: ({ data, navigate, term }) =>
      data.low === null
        ? null
        : {
            id: "low-stock",
            label: term("part.low"),
            count: data.low,
            tone: data.low > 0 ? "warning" : "success",
            onOpen: () =>
              navigate({ view: "parts", tab: "products", isLow: true }),
          },
  },
  "storage.out": {
    source: "storage",
    tile: ({ data, navigate }) => ({
      id: "storage-out",
      label: "Bugün çıkacak",
      count: data.storage?.goingOut.length ?? 0,
      tone: "info",
      onOpen: () => navigate({ view: "storage", tab: "out" }),
    }),
  },
  "storage.appointments": {
    source: "storage",
    tile: ({ data, navigate }) => ({
      id: "storage-appointments",
      label: "Bugünkü randevular",
      count: data.storage?.appointments ?? 0,
      tone: "info",
      onOpen: () =>
        navigate({ view: "workshop", tab: "appointments", isToday: true }),
    }),
  },
  "storage.uncollected": {
    source: "storage",
    tile: ({ data, navigate }) => ({
      id: "storage-uncollected",
      label: "Teslim alınmayanlar",
      count: data.storage?.uncollected ?? 0,
      tone: (data.storage?.uncollected ?? 0) > 0 ? "danger" : "success",
      onOpen: () => navigate({ view: "storage", tab: "uncollected" }),
    }),
  },
  "storage.free": {
    source: "storage",
    tile: ({ data, navigate }) => ({
      id: "storage-free",
      // The free bins, under the name of the screen that shows them.
      label: "Raf doluluğu",
      count: data.storage?.freeBins ?? 0,
      tone: (data.storage?.freeBins ?? 0) === 0 ? "warning" : "success",
      hint: `${String(data.storage?.bins ?? 0)} gözden boş olan`,
      onOpen: () => navigate({ view: "storage", tab: "grid" }),
    }),
  },
  // The request module's: the calls not handled yet, in Çağrılar's priority order.
  "calls.new": {
    source: "calls",
    tile: ({ data, navigate }) =>
      data.calls === null
        ? null
        : {
            id: "calls-new",
            label: "Yeni çağrılar",
            count: data.calls.new,
            tone: "info",
            onOpen: () => navigate({ view: "calls", tab: "new" }),
          },
  },
  // The urgent new calls (a gas smell first; kombi servis): red while there is one.
  "calls.urgent": {
    source: "calls",
    tile: ({ data, navigate }) =>
      data.calls === null
        ? null
        : {
            id: "calls-urgent",
            label: "Acil çağrılar",
            count: data.calls.urgent,
            tone: data.calls.urgent > 0 ? "danger" : "success",
            onOpen: () =>
              navigate({ view: "calls", tab: "new", isUrgent: true }),
          },
  },
  "calls.callback": {
    source: "calls",
    tile: ({ data, navigate }) =>
      data.calls === null
        ? null
        : {
            id: "calls-callback",
            label: "Geri aranacaklar",
            count: data.calls.callbacks,
            tone: data.calls.callbacks > 0 ? "warning" : "success",
            onOpen: () => navigate({ view: "calls", tab: "callback" }),
          },
  },
  // The reminder list (the recall module's: the maintenance due).
  recalls: {
    source: "recalls",
    tile: ({ data, navigate, term }) =>
      data.recalls === null
        ? null
        : {
            id: "recalls",
            label: term("recall.plural"),
            count: data.recalls,
            tone: "info",
            onOpen: () => navigate({ view: "customers", tab: "recalls" }),
          },
  },
  // The field module's: the technicians' jobs at the customers today (Gün planı).
  "field.today": {
    source: "field",
    tile: ({ data, navigate }) =>
      data.field === null
        ? null
        : {
            id: "field-today",
            label: "Bugünkü saha işleri",
            count: data.field,
            tone: "info",
            hint: "Gün planı",
            onOpen: () => navigate({ view: "day-plan", tab: "calendar" }),
          },
  },
};

/** Bugün as a profile without its own draws it: the workshop's figures and work orders. */
const homeOf = (
  profile: ServiceProgramProfile
): NonNullable<ServiceProgramProfile["home"]> => {
  const { tiles, nextUp } = profile.home ?? {
    tiles: ["inside", "parts"],
    nextUp: "work-orders",
  };
  // The trade's own first, then the money and the stock of every program.
  const own = new Set<HomeTileId>([
    ...tiles,
    "receivables",
    "collected",
    "money",
    ...(profile.menu.includes("parts") ? (["low-stock"] as const) : []),
  ]);
  return { tiles: [...own], nextUp };
};

/** The reads Bugün needs for its tiles and list, each once; a failed one reads as none. */
const loadHome = async (
  call: Service["call"],
  profile: ServiceProgramProfile
): Promise<HomeData> => {
  const home = homeOf(profile);
  const needs = new Set<HomeSource>(
    home.tiles.map((id) => HOME_TILES[id].source)
  );
  if (home.nextUp === "storage") needs.add("storage");
  // The checklist counts the work orders whatever the tiles.
  needs.add("counts");
  const read = <Answer,>(
    source: HomeSource,
    channel: string,
    input: object = {}
  ): Promise<Answer | null> =>
    needs.has(source)
      ? call<Answer>(channel, input).catch(() => null)
      : Promise.resolve(null);
  const today = todayIso();
  const [
    counts,
    inside,
    collected,
    money,
    low,
    receivables,
    storage,
    calls,
    field,
    recalls,
  ] = await Promise.all([
    call<Record<string, number>>("workorder.view.counts", {}),
    read<{ total: number }>("inside", "workorder.view.totals", {
      statuses: OPEN_STATES,
    }),
    read<NonNullable<HomeData["collected"]>>(
      "collected",
      "workorder.view.collectionTotals",
      { from: today, to: today }
    ),
    read<NonNullable<HomeData["money"]>>("money", "billing.cash.balances"),
    read<{ total: number }>("low", "catalog.product:list", {
      filters: { kind: ["stock"], "low-stock": true },
      limit: 1,
    }).then((page) => page?.total ?? null),
    needs.has("receivables")
      ? call<Receivables>("billing.receivables", {}).catch(() => null)
      : Promise.resolve(null),
    needs.has("storage")
      ? call<StorageToday>("safekeeping.view.today", {}).catch(() => null)
      : Promise.resolve(null),
    needs.has("calls")
      ? call<NonNullable<HomeData["calls"]>>("request.today", {}).catch(
          () => null
        )
      : Promise.resolve(null),
    needs.has("field")
      ? call<{ jobs: readonly Parameters<typeof isToGo>[0][] }>("field.day", {
          day: todayIso(),
        }).then(
          (day) => day.jobs.filter(isToGo).length,
          () => null
        )
      : Promise.resolve(null),
    needs.has("recalls")
      ? call<{ total: number }>("recall.recall:list", {
          filters: { status: ["listed", "invited"] },
          limit: 1,
        }).then(
          (page) => page.total,
          () => null
        )
      : Promise.resolve(null),
  ]);
  return {
    counts,
    inside,
    collected,
    money,
    low,
    receivables,
    storage,
    calls,
    field,
    recalls,
  };
};

/** The profile's tiles drawn over the reads, in its order. */
const homeTiles = (
  profile: ServiceProgramProfile,
  context: TileContext
): HomeTile[] =>
  homeOf(profile).tiles.flatMap((id) => {
    const drawn = HOME_TILES[id].tile(context);
    return drawn === null ? [] : [drawn];
  });

export type { HomeData, StorageToday };
export { HOME_TILES, homeOf, homeTiles, loadHome };
