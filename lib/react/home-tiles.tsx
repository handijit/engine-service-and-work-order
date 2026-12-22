import type { HomeTile } from "@handijitcom/app-kit/react";
import type {
  HomeTileId,
  ServiceProgramProfile,
} from "@handijitcom/engine-service-and-work-order";
import { hasModule } from "@handijitcom/engine-service-and-work-order";

import { todayIso } from "./kit";
import type { Service } from "./kit";
import type { StoredItem } from "./pages/storage-kit";
import type { ServiceRoute } from "./routes";
import { countOf, OPEN_STATES } from "./views";

/** What the customers owe (`billing.receivables`): Bugün's "Ödenmemiş alacaklar". */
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
  readonly receivables: Receivables | null;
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
  readonly lower: (key: string) => string;
  readonly term: (key: string) => string;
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
  inside: {
    source: "counts",
    tile: ({ data, navigate, lower }) => ({
      id: "inside",
      label: `İçerideki ${lower("object.plural")}`,
      count: countOf(data.counts, OPEN_STATES),
      tone: "info",
      onOpen: () => navigate({ view: "work-orders", tab: "open" }),
    }),
  },
  approval: {
    source: "counts",
    tile: ({ data, navigate }) => ({
      id: "approval",
      label: "Onay bekleyen",
      count: data.counts.awaiting_approval ?? 0,
      tone: "warning",
      onOpen: () => navigate({ view: "work-orders", tab: "approval" }),
    }),
  },
  // The work orders waiting for a part (a phone repair's Bugün: "parça bekleyen").
  parts: {
    source: "counts",
    tile: ({ data, navigate }) => ({
      id: "awaiting-parts",
      label: "Parça bekleyen",
      count: data.counts.awaiting_parts ?? 0,
      tone: "warning",
      onOpen: () => navigate({ view: "work-orders", tab: "parts" }),
    }),
  },
  arrived: {
    source: "counts",
    tile: ({ data, navigate }) => ({
      id: "parts",
      label: "Parçası gelen",
      count: data.counts.arrived ?? 0,
      tone: "info",
      onOpen: () => navigate({ view: "work-orders", tab: "arrived" }),
    }),
  },
  ready: {
    source: "counts",
    tile: ({ data, navigate }) => ({
      id: "ready",
      label: "Teslime hazır",
      count: data.counts.completed ?? 0,
      tone: "success",
      onOpen: () => navigate({ view: "work-orders", tab: "ready" }),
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
            label: "Ödenmemiş alacaklar",
            count: data.receivables.count,
            tone: data.receivables.overdue.count > 0 ? "danger" : "warning",
            // The way on, the overdue said first: the amounts are in Borçlular.
            hint:
              data.receivables.overdue.count > 0
                ? `${String(data.receivables.overdue.count)} vadesi geçti · Borçlular`
                : "Borçlular",
            onOpen: () => navigate({ view: "customers", tab: "debtors" }),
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
      onOpen: () => navigate({ view: "workshop", tab: "appointments" }),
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
            onOpen: () => navigate({ view: "calls", tab: "new" }),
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
  // The reminder list (the recall module's: the maintenance due, the deferred jobs near).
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
            // The screen it opens by its name; what it counts in its hint.
            label: "Gün planı",
            count: data.field,
            tone: "info",
            hint: "Bugünkü saha işi",
            onOpen: () => navigate({ view: "day-plan", tab: "calendar" }),
          },
  },
};

/** Bugün as a profile without its own draws it: the workshop's figures and work orders. */
const homeOf = (
  profile: ServiceProgramProfile
): NonNullable<ServiceProgramProfile["home"]> =>
  profile.home ?? {
    tiles: [
      "inside",
      ...(hasModule(profile, "approval") ? (["approval"] as const) : []),
      "arrived",
      "ready",
      "receivables",
    ],
    nextUp: "work-orders",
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
  const [counts, receivables, storage, calls, field, recalls] =
    await Promise.all([
      call<Record<string, number>>("workorder.view.counts", {}),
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
        ? call<{ jobs: readonly unknown[] }>("field.day", {
            day: todayIso(),
          }).then(
            (day) => day.jobs.length,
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
  return { counts, receivables, storage, calls, field, recalls };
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
