import { findsText } from "@handijitcom/engine-service-and-work-order";
import {
  ListPage,
  RulesPanel,
  useNavigation,
  useTabState,
} from "@handijitcom/app-kit/react";
import {
  intakeOf,
  recallStatus,
} from "@handijitcom/engine-service-and-work-order";
import type { ServiceStatus } from "@handijitcom/engine-service-and-work-order";
import {
  Button,
  DataTable,
  formatDateTime,
  StatusBadge,
  TableCheckbox,
  toast,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { ListMoreAction } from "@handijitcom/app-kit/react";
import type { ReactElement, ReactNode } from "react";
import { useEffect, useState } from "react";

import {
  minutesBetween,
  Reference,
  sayError,
  todayIso,
  useListReset,
  useLoad,
  useOpen,
  usePhoneSave,
  useRows,
  useService,
  wallText,
} from "../kit";
import type { Page } from "../kit";
import { AppointmentDialog } from "./appointment-dialog";
import { customerPhoneColumn, RowActions } from "../row-parts";
import { panelOf, panelTabs } from "../panels";
import type { PagePanel } from "../panels";
import { useSetColumns } from "./storage-columns";
import { RacksSection, useSeasonSection } from "./settings-sections";
import type { ServiceRoute } from "../routes";
import { InviteTextDialog, NoticeDialog } from "./storage-dialogs";
import type { StoredItem } from "./storage-kit";

/** A season row of the recall list (`recall.recall:list`, reason `season`). */
type SeasonRow = {
  readonly id: string;
  readonly version: number;
  readonly account: string;
  readonly customer: string;
  readonly phone: string | null;
  readonly object: string | null;
  readonly plate: string;
  readonly source: string;
  readonly title: string;
  readonly due_on: string;
  readonly status: string;
  /** The appointment's day and time. */
  readonly booked_for: string | null;
};

/** A row of `safekeeping.uncollected.list`. */
type UncollectedRow = {
  readonly item: {
    readonly id: string;
    readonly label: string;
    readonly account: string;
    readonly object: string | null;
    readonly size: string | null;
    readonly description: string | null;
  };
  readonly owner: string;
  readonly phone: string | null;
  readonly waitingDays: number;
  readonly notices: number;
  readonly lastNoticeAt: string | null;
  readonly noticeDue: boolean;
};

/** The occupancy grid (`safekeeping.occupancy`) and the layout's blocks (`safekeeping.layout`). */
type Occupancy = {
  readonly bins: number;
  readonly occupied: number;
  readonly free: number;
  readonly cells: readonly {
    readonly id: string;
    readonly code: string;
    readonly zone: string;
    readonly shelf: string | null;
    readonly item: {
      readonly id: string;
      readonly label: string;
      /** The plate; "" without a car. */
      readonly object: string;
    } | null;
  }[];
  readonly flow: readonly {
    readonly weekStart: string;
    readonly intakes: number;
    readonly releases: number;
  }[];
};

/** The page's tabs (ux/service-and-work-order.md 1.1, Lastik deposu). */
const TABS = ["sets", "out", "grid", "season", "uncollected"] as const;
type TabId = (typeof TABS)[number];
const TAB_LABELS: Readonly<Record<TabId, string>> = {
  sets: "Takımlar",
  out: "Bugün çıkacak",
  grid: "Raflar",
  season: "Sezon daveti",
  uncollected: "Teslim alınmayanlar",
};
type PageTabId = TabId | "racks";

/** A season row's state in the hotel's words (the set handed back ends it). */
const seasonStatus = (status: string): ServiceStatus =>
  status === "converted"
    ? { label: "Takıldı", tone: "success" }
    : recallStatus(status);

/** A set waiting this many days is not collected (domain-safekeeping's first notice step). */
const UNCOLLECTED_DAYS = 7;

/** The rows still to work on, in the order they are worked: to call, called, booked. */
const SEASON_OPEN = ["listed", "invited", "booked"];

/** The season's rows to call first (the list's top), then the called, then the booked. */
const bySeasonStep = (rows: readonly SeasonRow[]): SeasonRow[] =>
  [...rows].sort(
    (left, right) =>
      SEASON_OPEN.indexOf(left.status) - SEASON_OPEN.indexOf(right.status)
  );

/**
 * Lastik deposu (ListPage, ux/service-and-work-order.md 1.1): the sets kept (their owner,
 * vehicle, bin and the replacement advice), the racks' occupancy (each block's shelves and bins,
 * the free ones first said), the season's invitations (call, ready text, appointment by the day's
 * capacity) and the sets not collected (their notices). Takım kabul is the page's one primary.
 */
const StoragePage = ({
  tab: initial,
}: {
  readonly tab?: string;
}): ReactElement => {
  const { call, term, profile, print } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const open = useOpen();
  // After the lists: the racks' layout with the season's rules under it (TASARIM section 2).
  const rules = useSeasonSection();
  const panels: readonly PagePanel[] = [
    {
      id: "racks",
      label: "Raf ve kurallar",
      content: (
        <>
          <RacksSection />
          <RulesPanel
            sections={[{ id: "season", label: "Sezon ve eşikler", ...rules }]}
          />
        </>
      ),
    },
  ];
  // The route holds the tab: it changes once unsaved rules are asked about.
  const pageTab: PageTabId = [...TABS, "racks"].includes(initial ?? "")
    ? (initial as PageTabId)
    : "sets";
  const panel = panels.find((each) => each.id === pageTab);
  const tab: TabId = panel === undefined ? (pageTab as TabId) : "sets";
  const [search, setSearch] = useTabState("search", "");
  const [round, setRound] = useState(0);
  const [inviting, setInviting] = useState<SeasonRow | null>(null);
  const [booking, setBooking] = useState<{
    row: SeasonRow;
    startsAt: string;
    endsAt: string;
  } | null>(null);
  const [usta, setUsta] = useState<string | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [noticeFor, setNoticeFor] = useState<readonly UncollectedRow[] | null>(
    null
  );
  const reload = (): void => setRound((value) => value + 1);
  useListReset(pageTab, () => {
    setSearch("");
    setSelected(new Set());
  });

  const counts = useLoad(async () => {
    const [sets, out, grid, season, uncollected] = await Promise.all([
      call<Page<unknown>>("safekeeping.view.list", { limit: 1 }),
      call<Page<unknown>>("safekeeping.view.list", {
        plannedOut: todayIso(),
        limit: 1,
      }),
      call<Occupancy>("safekeeping.occupancy", { weeks: 1 }),
      call<Page<unknown>>("recall.recall:list", {
        filters: { reason: ["season"], status: ["listed", "invited"] },
        limit: 1,
      }).catch(() => ({ rows: [], total: 0 })),
      call<readonly UncollectedRow[]>("safekeeping.uncollected.list", {
        minDays: UNCOLLECTED_DAYS,
      }),
    ]);
    return {
      sets: sets.total,
      out: out.total,
      grid: grid.occupied,
      season: season.total,
      uncollected: uncollected.length,
    };
  }, [round]);
  // What is searched for is found among the sets handed back too.
  const asked = { search };
  // Saklanan takımlar, or the sets planned to go out today (Bugün çıkacak).
  const sets = useRows<StoredItem>(
    "safekeeping.view.list",
    tab === "sets"
      ? { ...asked, withReleased: search.trim() !== "" }
      : tab === "out"
        ? { ...asked, plannedOut: todayIso() }
        : null,
    [round]
  );
  const grid = useLoad(
    () =>
      tab === "grid"
        ? call<Occupancy>("safekeeping.occupancy", { weeks: 1 })
        : Promise.resolve(null),
    [tab, round]
  );
  const season = useRows<SeasonRow>(
    "recall.recall:list",
    tab === "season"
      ? { filters: { reason: ["season"], status: SEASON_OPEN }, ...asked }
      : null,
    [round]
  );
  const uncollected = useLoad(
    () =>
      tab === "uncollected"
        ? call<readonly UncollectedRow[]>("safekeeping.uncollected.list", {
            minDays: UNCOLLECTED_DAYS,
          })
        : Promise.resolve([] as readonly UncollectedRow[]),
    [tab, round]
  );
  const setColumns = useSetColumns(sets.rows);
  // The season's list is up to date whenever it is opened: nothing has to be pressed for it.
  useEffect(() => {
    if (tab !== "season") return;
    void call<{ added: number }>("recall.scan", {}).then(
      ({ added }) => {
        if (added > 0) reload();
      },
      // The night's scan tries again; the list says what it has.
      () => undefined
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once as the tab opens
  }, [tab]);
  const saveSeasonPhone = usePhoneSave(season.reload);
  const saveOwnerPhone = usePhoneSave(uncollected.reload);

  const intake = (): void => navigation.navigate({ view: "intake" });
  const openSet = (id: string): void =>
    navigation.navigate({ view: "storage-item", id });

  const called = async (row: SeasonRow): Promise<void> => {
    try {
      await call("recall.markInvited", { id: row.id, version: row.version });
      toast.success(`${row.customer} arandı olarak işaretlendi.`);
    } catch (cause) {
      toast.error(sayError(cause));
    }
    reload();
  };
  /** A row put back on the list or taken off it. */
  const answer = async (
    row: SeasonRow,
    channel: string,
    said: string
  ): Promise<void> => {
    try {
      await call(channel, { id: row.id, version: row.version });
      toast.success(said);
    } catch (cause) {
      toast.error(sayError(cause));
    }
    reload();
  };
  const book = async (row: SeasonRow): Promise<void> => {
    try {
      const [slot, resources] = await Promise.all([
        call<{ startsAt: string; endsAt: string }>("recall.season.slot", {}),
        usta === null
          ? call<Page<{ id: string }>>("planning.resource:list", { limit: 1 })
          : Promise.resolve(null),
      ]);
      if (resources !== null) setUsta(resources.rows[0]?.id ?? null);
      setBooking({ row, ...slot });
    } catch (cause) {
      toast.error(sayError(cause));
    }
  };

  // Teslim alınmayanlar: what the filter leaves (a set's label, its owner).
  const uncollectedRows = (uncollected.data ?? []).filter((row) =>
    findsText([row.item.label, row.owner, row.phone], search)
  );

  const current =
    tab === "sets" || tab === "out"
      ? sets
      : tab === "grid"
        ? grid
        : tab === "season"
          ? season
          : uncollected;
  const rowCount =
    tab === "sets" || tab === "out"
      ? sets.rows.length
      : tab === "grid"
        ? (grid.data?.bins ?? 0)
        : tab === "season"
          ? season.rows.length
          : uncollectedRows.length;

  const moreActions: ListMoreAction[] =
    tab === "season"
      ? [
          {
            id: "call-list",
            label: "Arama listesini yazdır",
            onSelect: () =>
              print({
                output: "call-list",
                record: "all",
                params: { reason: ["season"], status: ["listed", "invited"] },
              }),
          },
        ]
      : [];

  const empty: Readonly<Record<TabId, { title: string; description: string }>> =
    {
      sets: {
        title: `Rafta ${term("custody").toLocaleLowerCase("tr-TR")} yok.`,
        description: `${intakeOf(profile).title} ile ilk takımı rafa koyun; etiketi yazıcıya gider.`,
      },
      out: {
        title: "Bugün çıkacak takım yok.",
        description:
          "Sezon davetinden randevu verdiğiniz takımlar randevu günü burada listelenir.",
      },
      grid: {
        title: "Raflar tanımlı değil.",
        description:
          "Raf ve kurallar sekmesinden blokları, rafları ve gözleri tanımlayın.",
      },
      season: {
        title: "Sezon daveti bekleyen takım yok.",
        description:
          "Sezon başlamadan önce rafta bekleyen o sezonun takımları burada listelenir.",
      },
      uncollected: {
        title: "Teslim alınmayan takım yok.",
        description:
          "Hazır olduğu hâlde teslim alınmayan takımlar burada, bekleme günüyle görünür.",
      },
    };

  return (
    <>
      <ListPage
        title={profile.labels?.storage ?? term("custody.plural")}
        {...(panel === undefined
          ? {
              primaryAction: {
                label: intakeOf(profile).title,
                isNew: true,
                onClick: intake,
              },
            }
          : {})}
        tabs={{
          items: [
            ...TABS.map((id) => ({
              id,
              label: TAB_LABELS[id],
              count:
                (counts.data as Record<string, number> | null)?.[id] ?? null,
            })),
            ...panelTabs(panels),
          ],
          activeId: pageTab,
          onChange: (id: string) => {
            navigation.replace({ view: "storage", tab: id });
          },
        }}
        {...panelOf(panel)}
        search={{
          value: search,
          onChange: setSearch,
          placeholder:
            tab === "grid"
              ? "Göz, etiket ya da plaka"
              : tab === "season"
                ? "Müşteri ya da telefon"
                : tab === "uncollected"
                  ? "Etiket, müşteri ya da telefon"
                  : "Etiket, plaka, müşteri, ebat ya da göz",
        }}
        moreActions={moreActions}
        {...(tab === "grid" && grid.data !== null && grid.data.bins > 0
          ? { footer: { count: occupancyLine(grid.data) } }
          : {})}
        {...(tab === "uncollected"
          ? {
              actions: (
                <Button
                  type="button"
                  variant={UIVariant.SECONDARY}
                  onClick={() =>
                    setNoticeFor(
                      uncollectedRows.filter((row) => selected.has(row.item.id))
                    )
                  }
                  disabled={selected.size === 0}
                  disabledReason="Önce listeden takım seçin."
                >
                  Seçilenlere bildirim kaydı
                </Button>
              ),
            }
          : {})}
        isLoading={current.isLoading && current.data === null}
        {...("foot" in current ? current.foot : {})}
        error={current.error}
        onRetry={current.reload}
        isEmpty={rowCount === 0}
        isFiltered={search !== "" && tab !== "grid"}
        onClearFilter={() => setSearch("")}
        empty={{
          ...empty[tab],
          ...(tab === "sets"
            ? { action: { label: intakeOf(profile).title, onClick: intake } }
            : tab === "grid"
              ? {
                  action: {
                    label: "Rafları tanımla",
                    onClick: () =>
                      navigation.navigate({
                        view: "storage",
                        tab: "racks",
                      }),
                  },
                }
              : {}),
        }}
        testId="storage"
      >
        {tab === "sets" || tab === "out" ? (
          <DataTable<StoredItem>
            key={tab}
            label={TAB_LABELS[tab]}
            rows={sets.rows}
            getRowKey={(row) => row.id}
            onRowActivate={(row) => openSet(row.id)}
            columns={setColumns}
          />
        ) : tab === "grid" ? (
          grid.data === null ? null : (
            <OccupancyGrid
              occupancy={grid.data}
              search={search}
              onOpen={openSet}
            />
          )
        ) : tab === "season" ? (
          <DataTable<SeasonRow>
            key="season"
            label={TAB_LABELS.season}
            rows={bySeasonStep(season.rows)}
            getRowKey={(row) => row.id}
            onRowActivate={(row) => openSet(row.source)}
            columns={[
              customerPhoneColumn<SeasonRow>({
                name: (row) => (
                  <Reference
                    text={row.customer}
                    onOpen={open("customer", row.account)}
                  />
                ),
                phone: (row) => row.phone,
                onSave: (row, phone) =>
                  saveSeasonPhone(row.account, row.phone, phone),
              }),
              {
                key: "plate",
                label: intakeOf(profile).codeLabel,
                render: (row) => (
                  <span className="hd-service-nowrap">
                    <Reference
                      text={row.plate}
                      onOpen={open("object", row.object)}
                    />
                  </span>
                ),
              },
              { key: "title", label: "Takım", render: (row) => row.title },
              {
                key: "status",
                label: "Durum",
                className: "hd-service-nowrap",
                render: (row) => {
                  const status = seasonStatus(row.status);
                  return (
                    <StatusBadge tone={status.tone}>
                      {row.status === "booked" && row.booked_for !== null
                        ? `Randevu ${wallText(row.booked_for)}`
                        : status.label}
                    </StatusBadge>
                  );
                },
              },
              {
                key: "actions",
                srLabel: "İşlemler",
                isPrintHidden: true,
                render: (row) => (
                  <RowActions
                    of={row.customer}
                    actions={[
                      ...(row.status === "listed"
                        ? [{ label: "Aradım", onPress: () => called(row) }]
                        : []),
                      ...(row.status === "booked"
                        ? []
                        : [{ label: "Randevu ver", onPress: () => book(row) }]),
                    ]}
                    more={[
                      {
                        label: "Davet metni",
                        isReading: true,
                        onPress: () => setInviting(row),
                      },
                      ...(row.status === "invited"
                        ? [
                            {
                              label: "Aranmadı olarak geri al",
                              onPress: () =>
                                answer(
                                  row,
                                  "recall.markListed",
                                  "Geri alındı; yeniden aranacak."
                                ),
                            },
                          ]
                        : []),
                      ...(row.status === "booked"
                        ? []
                        : [
                            {
                              label: "Bu sezon istemiyor",
                              onPress: () =>
                                answer(
                                  row,
                                  "recall.dismiss",
                                  `${row.customer} bu sezonun listesinden çıkarıldı.`
                                ),
                            },
                          ]),
                    ]}
                  />
                ),
              },
            ]}
          />
        ) : (
          <DataTable<UncollectedRow>
            key="uncollected"
            label={TAB_LABELS.uncollected}
            rows={uncollectedRows}
            getRowKey={(row) => row.item.id}
            onRowActivate={(row) => openSet(row.item.id)}
            columns={[
              {
                key: "pick",
                label: (
                  <TableCheckbox
                    label="Hepsini seç"
                    checked={
                      uncollectedRows.length > 0 &&
                      selected.size === uncollectedRows.length
                    }
                    isIndeterminate={
                      selected.size > 0 &&
                      selected.size < uncollectedRows.length
                    }
                    onChange={(event) =>
                      setSelected(
                        event.target.checked
                          ? new Set(uncollectedRows.map((row) => row.item.id))
                          : new Set()
                      )
                    }
                  />
                ),
                srLabel: "Seç",
                isPrintHidden: true,
                render: (row) => (
                  <TableCheckbox
                    label={`${row.item.label} seç`}
                    checked={selected.has(row.item.id)}
                    onChange={(event) => {
                      const next = new Set(selected);
                      if (event.target.checked) next.add(row.item.id);
                      else next.delete(row.item.id);
                      setSelected(next);
                    }}
                  />
                ),
              },
              {
                key: "label",
                label: "Etiket",
                isAlwaysVisible: true,
                render: (row) => (
                  <Reference
                    text={row.item.label}
                    onOpen={open("storage-item", row.item.id)}
                  />
                ),
              },
              customerPhoneColumn<UncollectedRow>({
                name: (row) => (
                  <Reference
                    text={row.owner}
                    onOpen={open("customer", row.item.account)}
                  />
                ),
                phone: (row) => row.phone,
                onSave: (row, phone) =>
                  saveOwnerPhone(row.item.account, row.phone, phone),
              }),
              {
                key: "waiting",
                label: "Bekleme",
                render: (row) => `${String(row.waitingDays)} gün`,
              },
              {
                key: "notices",
                label: "Bildirim",
                className: "hd-service-nowrap",
                render: (row) =>
                  row.lastNoticeAt === null
                    ? "Yok"
                    : `${String(row.notices)} · ${formatDateTime(row.lastNoticeAt)}`,
              },
              {
                key: "status",
                label: "Durum",
                // ux §3: past the first notice step (7 days) a set is not collected (red).
                render: (row) =>
                  row.noticeDue || row.waitingDays >= UNCOLLECTED_DAYS ? (
                    <StatusBadge tone="danger">Teslim alınmadı</StatusBadge>
                  ) : (
                    <StatusBadge tone="warning">Teslime hazır</StatusBadge>
                  ),
              },
              {
                key: "actions",
                srLabel: "İşlemler",
                isPrintHidden: true,
                render: (row) => (
                  <Button
                    type="button"
                    variant={UIVariant.SECONDARY}
                    size={UISize.SMALL}
                    onClick={() => setNoticeFor([row])}
                  >
                    Bildirim kaydı
                  </Button>
                ),
              },
            ]}
          />
        )}
      </ListPage>
      {inviting === null ? null : (
        <InviteTextDialog
          row={inviting}
          onClose={() => setInviting(null)}
          onDone={() => {
            setInviting(null);
            reload();
          }}
        />
      )}
      {booking === null ? null : (
        <AppointmentDialog
          start={{
            startsAt: booking.startsAt,
            minutes: minutesBetween(booking.startsAt, booking.endsAt),
            ...(usta === null ? {} : { resource: usta }),
            whose:
              booking.row.object === null
                ? {
                    kind: "customer",
                    id: booking.row.account,
                    label: booking.row.customer,
                  }
                : {
                    kind: "object",
                    id: booking.row.object,
                    account: booking.row.account,
                    label: booking.row.plate || booking.row.customer,
                  },
            title: "Sezon değişimi",
          }}
          title={`Randevu ver · ${booking.row.customer}`}
          onClose={() => setBooking(null)}
          onSaved={(appointment) => {
            const row = booking.row;
            setBooking(null);
            void call("recall.markBooked", {
              id: row.id,
              version: row.version,
              appointment,
            }).then(
              () => {
                toast.success("Randevu verildi; takım o gün çıkacaklarda.");
                reload();
              },
              (cause: unknown) => toast.error(sayError(cause))
            );
          }}
        />
      )}
      {noticeFor === null || noticeFor.length === 0 ? null : (
        <NoticeDialog
          items={noticeFor.map((row) => ({
            id: row.item.id,
            label: row.item.label,
            owner: row.owner,
            phone: row.phone,
            waitingDays: row.waitingDays,
          }))}
          onClose={() => setNoticeFor(null)}
          onDone={() => {
            setNoticeFor(null);
            setSelected(new Set());
            reload();
          }}
        />
      )}
    </>
  );
};

/** The rows of Raf doluluğu: each shelf of every block, its bins in order. */
type ShelfRow = {
  readonly shelf: string;
  readonly bins: readonly Occupancy["cells"][number][];
};

/** The grid's rows: the bins grouped by their shelf (`A-01` of `A-01-03`), in code order. */
const shelvesOf = (occupancy: Occupancy): ShelfRow[] => {
  const byShelf = new Map<string, Occupancy["cells"][number][]>();
  for (const cell of occupancy.cells) {
    const shelf = cell.code.split("-").slice(0, 2).join("-");
    byShelf.set(shelf, [...(byShelf.get(shelf) ?? []), cell]);
  }
  return [...byShelf.entries()]
    .sort(([a], [b]) => a.localeCompare(b, "tr-TR"))
    .map(([shelf, bins]) => ({
      shelf,
      bins: [...bins].sort((a, b) => a.code.localeCompare(b.code, "tr-TR")),
    }));
};

/** The grid's line under the table: the counts and the first free bins. */
const occupancyLine = (occupancy: Occupancy): string => {
  const firstFree = occupancy.cells
    .filter((cell) => cell.item === null)
    .slice(0, 5)
    .map((cell) => cell.code);
  return `${String(occupancy.bins)} göz · ${String(occupancy.occupied)} dolu · ${String(occupancy.free)} boş${
    firstFree.length === 0
      ? " · Boş göz yok"
      : ` · İlk boş gözler: ${firstFree.join(", ")}`
  }`;
};

/**
 * Raf doluluğu: one table of the racks, a row per shelf and a column per bin; a bin holding a set
 * names its label (a link to the set), an empty one says "Boş". What the search names (a bin, a
 * label) stands out. The counts and the first free bins are the list's line under it.
 */
const OccupancyGrid = ({
  occupancy,
  search,
  onOpen,
}: {
  readonly occupancy: Occupancy;
  readonly search: string;
  readonly onOpen: (id: string) => void;
}): ReactElement => {
  const rows = shelvesOf(occupancy);
  const width = Math.max(0, ...rows.map((each) => each.bins.length));
  const matches = (cell: Occupancy["cells"][number]): boolean =>
    search.trim() !== "" &&
    findsText([cell.code, cell.item?.label, cell.item?.object], search);
  const cellOf = (cell: Occupancy["cells"][number] | undefined): ReactNode => {
    if (cell === undefined) return "";
    const found = matches(cell);
    if (cell.item === null)
      return <StatusBadge tone={found ? "info" : "neutral"}>Boş</StatusBadge>;
    const item = cell.item;
    // The plate is what whoever stands at the rack looks for; the label is under it.
    const name = (
      <Reference
        text={item.object === "" ? item.label : item.object}
        onOpen={() => onOpen(item.id)}
      />
    );
    return (
      <div className="hd-service-nowrap">
        {found ? <strong>{name}</strong> : name}
        {item.object === "" ? null : (
          <div className="hd-service-line__note">{item.label}</div>
        )}
      </div>
    );
  };
  return (
    <DataTable<ShelfRow>
      label={TAB_LABELS.grid}
      rows={rows}
      getRowKey={(row) => row.shelf}
      density="compact"
      columns={[
        {
          key: "shelf",
          label: "Raf",
          isAlwaysVisible: true,
          render: (row) => <strong>{row.shelf}</strong>,
        },
        ...Array.from({ length: width }, (_, index) => ({
          key: `bin-${String(index + 1)}`,
          label: `Göz ${String(index + 1)}`,
          render: (row: ShelfRow) => cellOf(row.bins[index]),
        })),
      ]}
    />
  );
};

export { StoragePage };
