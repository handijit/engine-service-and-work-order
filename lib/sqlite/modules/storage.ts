import { addDays, daysBetween, instantToZonedTime } from "@handijitcom/date";
import { ITEM_STATUSES, OPEN_STATUSES } from "@handijitcom/domain-safekeeping";
import type { Item } from "@handijitcom/domain-safekeeping";
import { serviceError } from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { readablePhone } from "@handijitcom/engine-kit";
import { shownCode } from "../object-card";
import { operation } from "../operation";
import type { OperationSpec } from "../operation";
import { allOf, inClause, readPage } from "@handijitcom/engine-kit/sqlite";
import { pastJobs } from "../past-jobs";
import { safekeepingUndoLabels } from "../safekeeping-texts";
import { notFound } from "../world";
import type { ServiceWorld } from "../world";
import { TODAYS_APPOINTMENTS_SQL } from "./planning";
import type { KeptSets } from "./kept-sets";
import { searchAny } from "./views";

const id = z.string().min(1);

/** A set waiting this many days is not collected (domain-safekeeping's first notice step). */
const UNCOLLECTED_DAYS = 7;

/** A kept item as the storage screens show it (Lastik deposu, a set's page, Bugün). */
type StoredItem = {
  readonly id: string;
  readonly version: number;
  readonly label: string;
  readonly type: string;
  readonly status: string;
  readonly accountId: string;
  readonly account: string;
  /** As people read it, null without one. */
  readonly phone: string | null;
  readonly objectId: string | null;
  /** The object's identity as shown (a plate spaced), "" without one. */
  readonly objectCode: string;
  readonly description: string;
  readonly pieces: number;
  readonly size: string | null;
  readonly brand: string | null;
  readonly season: string | null;
  readonly weekCode: string | null;
  /** Millimetres as `Qty4`, null when not measured. */
  readonly treadDepth: number | null;
  readonly withRim: boolean;
  readonly loadIndex: string | null;
  readonly bin: string | null;
  readonly binId: string | null;
  /** The company's day of its intake. */
  readonly receivedOn: string;
  readonly plannedOut: string | null;
  readonly waitingDays: number | null;
  readonly closedOn: string | null;
  /**
   * Why a tyre set is worth replacing (`safekeeping.treadMin`, `safekeeping.maxAgeYears`): its
   * tread at or below the threshold, its age (from the DOT week) at or above it; empty when
   * neither, or for goods that are not tyres.
   */
  readonly advice: readonly ("tread" | "age")[];
  /** The tyres' age in whole years from their DOT week, null without one. */
  readonly ageYears: number | null;
  /** "Saklama ücreti", 0 when none was written. */
  readonly fee: number;
};

/** A block of the rack layout (Lastik deposu › Raf düzeni): its shelves and their bins. */
type LayoutBlock = {
  readonly id: string;
  readonly code: string;
  readonly shelves: number;
  readonly bins: number;
  readonly occupied: number;
};

/** The first Monday-based week of a DOT code `WWYY` as a day (its age is counted from it). */
const weekStart = (weekCode: string): string | null => {
  if (!/^\d{4}$/.test(weekCode)) return null;
  const year = 2000 + Number(weekCode.slice(2));
  const week = Number(weekCode.slice(0, 2));
  // ISO week 1 holds 4 January; its Monday is the week's first day.
  const fourth = new Date(Date.UTC(year, 0, 4));
  const monday = addDays(
    fourth.toISOString().slice(0, 10),
    -((fourth.getUTCDay() + 6) % 7)
  );
  return addDays(monday, (week - 1) * 7);
};

/** Whole years from one day to another (a birthday's count). */
const yearsBetween = (from: string, to: string): number => {
  const years = Number(to.slice(0, 4)) - Number(from.slice(0, 4));
  return to.slice(5) < from.slice(5) ? years - 1 : years;
};

/** Two digits (`03`). */
const two = (value: number): string => String(value).padStart(2, "0");

/**
 * The storage screens' reads and the rack layout (ux/service-and-work-order.md 1.1, Lastik
 * deposu; engine document section 5.2 safekeeping): the kept items with their owner, vehicle,
 * bin and the replacement advice, one item with its ledger and notices, Bugün's figures, the
 * blocks of the layout (a block's shelves and bins made at once: `A-01-01` …), the move to another
 * bin. Every write goes through domain-safekeeping and domain-stock.
 */
const storageOperations = (
  world: ServiceWorld,
  warehouse: () => string,
  kept: Pick<KeptSets, "feeOf" | "debtOf">
): Record<string, OperationSpec> => {
  const { safekeeping, stock } = world.services;
  const db = world.engine.context.db;
  const past = pastJobs(world);
  const dayOf = (instant: string): string =>
    instantToZonedTime(Date.parse(instant), { timeZone: world.timeZone }).date;

  const treadMin = (): number => Number(world.setting("safekeeping.treadMin"));
  const maxAge = (): number => Number(world.setting("safekeeping.maxAgeYears"));

  const view = (item: Item): StoredItem => {
    const owner = db
      .prepare(
        `SELECT c.phone_e164 AS phone FROM party_account a
           LEFT JOIN party_contact c ON c.id = a.contact_id WHERE a.id = ?`
      )
      .get(item.accountId) as { phone: string | null };
    const objectId = item.asset?.id ?? null;
    const object =
      objectId === null
        ? undefined
        : (db
            .prepare("SELECT code FROM asset_object WHERE id = ?")
            .get(objectId) as { code: string } | undefined);
    const tire = item.tire;
    const born = tire === null ? null : weekStart(tire.weekCode);
    const ageYears =
      born === null ? null : Math.max(0, yearsBetween(born, world.today()));
    const advice: ("tread" | "age")[] = [];
    if (
      tire !== null &&
      tire.treadDepth !== null &&
      treadMin() > 0 &&
      tire.treadDepth <= treadMin()
    )
      advice.push("tread");
    if (ageYears !== null && maxAge() > 0 && ageYears >= maxAge())
      advice.push("age");
    return {
      id: item.id,
      version: item.version,
      label: item.labelCode,
      type: item.type,
      status: item.status,
      accountId: item.accountId,
      account: item.accountName,
      phone: readablePhone(owner.phone),
      objectId: object === undefined ? null : objectId,
      objectCode:
        object === undefined
          ? ""
          : shownCode(world, objectId as string, object.code),
      description: item.description,
      pieces: item.pieceCount,
      size: tire?.size ?? null,
      brand: tire === null || tire.brand === "" ? null : tire.brand,
      season: tire?.season ?? null,
      weekCode: tire === null || tire.weekCode === "" ? null : tire.weekCode,
      treadDepth: tire?.treadDepth ?? null,
      withRim: tire?.withRim ?? false,
      loadIndex: tire === null || tire.loadIndex === "" ? null : tire.loadIndex,
      bin: item.bin?.code ?? null,
      binId: item.bin?.id ?? null,
      receivedOn: dayOf(item.receivedAt),
      plannedOut: item.plannedOutOn,
      waitingDays:
        item.waitingSince === null
          ? null
          : Math.max(0, daysBetween(item.waitingSince, world.today())),
      closedOn: item.closedAt === null ? null : dayOf(item.closedAt),
      advice,
      ageYears,
      fee: kept.feeOf(item.id),
    };
  };
  /** The car's owner today when the set stands in another's name; null else. */
  const carOwnerOf = (item: Item): { id: string; name: string } | null => {
    const party =
      item.asset === null
        ? undefined
        : world.services.asset.ownership.current(item.asset.id).owner?.party;
    const owner =
      party === undefined || party.id === item.accountId
        ? null
        : world.services.party.accounts.get(party.id);
    return owner === null ? null : { id: owner.id, name: owner.name };
  };
  const required = (itemId: string): Item =>
    safekeeping.get(itemId as never) ?? notFound(world, "item", "itemNotFound");

  /** The rack layout's locations of the goods' warehouse: blocks, their shelves, their bins. */
  const tree = () => {
    const locations = stock.locations
      .list(warehouse() as never)
      .filter((row) => row.status === "active");
    const childrenOf = (parent: string | null) =>
      locations.filter((row) => row.parentId === parent);
    return { locations, childrenOf };
  };
  const occupiedBins = (): ReadonlySet<string> =>
    new Set(
      (
        db
          .prepare(
            `SELECT bin_location_id AS bin FROM safekeeping_position
              WHERE status = 'stored' AND bin_location_id IS NOT NULL`
          )
          .all() as { bin: string }[]
      ).map((row) => row.bin)
    );
  const layout = (): LayoutBlock[] => {
    const { childrenOf } = tree();
    const occupied = occupiedBins();
    return childrenOf(null).map((block) => {
      const shelves = childrenOf(block.id);
      const bins = shelves.flatMap((shelf) => childrenOf(shelf.id));
      return {
        id: block.id,
        code: block.code,
        shelves: shelves.length,
        bins: bins.length,
        occupied: bins.filter((bin) => occupied.has(bin.id)).length,
      };
    });
  };
  const refuse = (reason: string, field: string): never => {
    const message = world.texts[reason as keyof typeof world.texts];
    throw serviceError("INVALID", message, {
      fields: [{ field, message }],
      details: { reason },
    });
  };

  return {
    "safekeeping.view.list": operation({
      input: z.object({
        search: z.string().max(100).optional(),
        statuses: z.array(z.enum(ITEM_STATUSES)).optional(),
        object: id.optional(),
        account: id.optional(),
        /** Only the sets planned to go out on this day (Bugün çıkacak). */
        plannedOut: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
        /** What is searched for is found among the sets handed back too. */
        withReleased: z.boolean().default(false),
        limit: z.number().int().min(1).max(1000).default(200),
        offset: z.number().int().min(0).default(0),
      }),
      run: ({
        search,
        statuses,
        object,
        account,
        plannedOut,
        withReleased,
        limit,
        offset,
      }) => {
        const page = readPage<{ id: string }>(db, {
          select: "i.id AS id",
          from: `safekeeping_item i JOIN safekeeping_position p ON p.item_id = i.id
            JOIN party_account a ON a.id = i.account_id
            LEFT JOIN party_contact c ON c.id = a.contact_id
            LEFT JOIN asset_object o ON o.id = i.asset_id
            LEFT JOIN stock_location b ON b.id = p.bin_location_id`,
          where: allOf([
            { sql: "i.deleted_at IS NULL", params: [] },
            inClause(
              "p.status",
              statuses ?? [
                ...OPEN_STATUSES,
                ...(withReleased ? (["released"] as const) : []),
              ]
            ),
            object === undefined
              ? { sql: "", params: [] }
              : { sql: "i.asset_id = ?", params: [object] },
            account === undefined
              ? { sql: "", params: [] }
              : { sql: "i.account_id = ?", params: [account] },
            plannedOut === undefined
              ? { sql: "", params: [] }
              : { sql: "i.planned_out_on = ?", params: [plannedOut] },
            search === undefined || search.trim() === ""
              ? { sql: "", params: [] }
              : (() => {
                  const any = searchAny(["a.search", "o.search"], search);
                  const text = `%${search.trim().replace(/\s+/g, "").toLocaleUpperCase("tr-TR")}%`;
                  return {
                    sql: `${any.sql} OR UPPER(i.label_code) LIKE ? OR REPLACE(UPPER(COALESCE(i.tire_size, '')), ' ', '') LIKE ?
                      OR UPPER(COALESCE(b.code, '')) LIKE ?`,
                    params: [...any.params, text, text, text],
                  };
                })(),
          ]),
          orderBy: "p.status = 'released', p.received_at DESC, i.id",
          offset,
          limit,
        });
        return {
          rows: page.rows.map((row) => view(required(row.id))),
          total: page.total,
        };
      },
    }),
    "safekeeping.view.get": operation({
      input: z.object({ id }),
      run: ({ id: itemId }) => {
        const item = required(itemId);
        return {
          item: view(item),
          /** What its owner owes in all today. */
          owed: kept.debtOf(item.accountId),
          /** Whose its car is now, when that is somebody else (the car was sold). */
          carOwner: carOwnerOf(item),
          // A set received on a past day: the day it was written.
          enteredOn: past.enteredOn("item_id", item.id),
          history: safekeeping.history(item.id).map((event) => ({
            id: event.id,
            kind: event.kind,
            at: event.occurredAt,
            bin: event.bin?.code ?? null,
            verification: event.verification,
            handedTo: event.handedTo,
            reason: event.reason,
          })),
          notices: safekeeping.notices(item.id).map((notice) => ({
            id: notice.id,
            at: notice.sentAt,
            channel: notice.channel,
            recipient: notice.recipient,
            body: notice.body,
          })),
        };
      },
    }),
    // Bugün of a tyre hotel: the sets going out today, today's appointments, the uncollected,
    // the free bins (ux/service-and-work-order.md 1.1).
    "safekeeping.view.today": operation({
      input: z.object({}).optional(),
      run: () => {
        const today = world.today();
        const goingOut = (
          db
            .prepare(
              `SELECT i.id AS id FROM safekeeping_item i
                 JOIN safekeeping_position p ON p.item_id = i.id
                WHERE i.deleted_at IS NULL AND i.planned_out_on = ?
                  AND p.status IN ('received', 'stored', 'out')
                ORDER BY p.received_at, i.id`
            )
            .all(today) as { id: string }[]
        ).map((row) => view(required(row.id)));
        const appointments = (
          db
            .prepare(
              `SELECT COUNT(*) AS count FROM scheduling_appointment v
                WHERE v.deleted_at IS NULL AND ${TODAYS_APPOINTMENTS_SQL}`
            )
            .get(today) as { count: number }
        ).count;
        const grid = safekeeping.binGrid(warehouse() as never);
        return {
          goingOut,
          appointments,
          uncollected: safekeeping.uncollected({
            warehouseId: warehouse() as never,
            today,
            minDays: UNCOLLECTED_DAYS,
          }).rows.length,
          freeBins: grid.free,
          bins: grid.bins,
        };
      },
    }),
    "safekeeping.layout": operation({
      input: z.object({}).optional(),
      run: () => layout(),
    }),
    // A block of the layout at once: its shelves and each shelf's bins, coded block-shelf-bin
    // (`A-01-01`), in pick order after the blocks already there.
    "safekeeping.layout.addBlock": operation({
      input: z.object({
        code: z
          .string()
          .trim()
          .min(1)
          .max(8)
          .regex(/^[\x21-\x7e]+$/),
        shelves: z.number().int().min(1).max(50),
        bins: z.number().int().min(1).max(50),
      }),
      undo: "Raf bloğu eklendi",
      run: ({ code, shelves, bins }) => {
        const block = code.toLocaleUpperCase("tr-TR");
        const { locations } = tree();
        if (locations.some((row) => row.code === block))
          refuse("blockTaken", "code");
        // The blocks keep their order: the new one's locations come after every one there.
        let order = locations.length;
        const save = (location: string, parentId: string | null): string =>
          stock.locations.save({
            id: null,
            warehouseId: warehouse() as never,
            code: location,
            zone: block,
            ...(parentId === null ? {} : { parentId: parentId as never }),
            pickOrder: (order += 1),
          });
        const blockId = save(block, null);
        let made = 0;
        for (let shelf = 1; shelf <= shelves; shelf += 1) {
          const shelfCode = `${block}-${two(shelf)}`;
          const shelfId = save(shelfCode, blockId);
          for (let bin = 1; bin <= bins; bin += 1) {
            save(`${shelfCode}-${two(bin)}`, shelfId);
            made += 1;
          }
        }
        return { id: blockId, bins: made };
      },
    }),
    // An empty block leaves the layout with its shelves and bins; one holding a set stays.
    "safekeeping.layout.removeBlock": operation({
      input: z.object({ id }),
      undo: "Raf bloğu kaldırıldı",
      run: ({ id: blockId }) => {
        const found = layout().find((block) => block.id === blockId);
        if (found === undefined) notFound(world, "id", "blockNotFound");
        if ((found as LayoutBlock).occupied > 0) refuse("blockInUse", "id");
        const { childrenOf } = tree();
        for (const shelf of childrenOf(blockId)) {
          for (const bin of childrenOf(shelf.id))
            stock.locations.remove(bin.id);
          stock.locations.remove(shelf.id);
        }
        stock.locations.remove(blockId as never);
        return {};
      },
    }),
    // A stored or received item into a bin chosen on screen (the intake's last step, Gözü
    // değiştir): domain-safekeeping refuses an occupied bin and the bin it is in.
    "safekeeping.move": operation({
      input: z.object({ item: id, bin: id }),
      undo: safekeepingUndoLabels((key) => world.term(key)).move,
      run: ({ item, bin }) => {
        const placed = safekeeping.place({
          itemId: required(item).id,
          binId: bin as never,
        });
        return { id: placed.id, bin: (placed.bin as { code: string }).code };
      },
    }),
    // The free bins in pick order, the item's own suggestion first (the intake's choice).
    "safekeeping.bins.free": operation({
      input: z.object({ item: id.optional() }),
      run: ({ item }) => {
        // A set not taken in yet has no last bin: the first free one in pick order.
        const suggested = safekeeping.suggestBins({
          warehouseId: warehouse() as never,
          ...(item === undefined ? {} : { itemId: required(item).id }),
          limit: 1,
        });
        const grid = safekeeping.binGrid(warehouse() as never);
        const free = grid.cells
          .filter((cell) => cell.item === null && cell.status === "active")
          .map((cell) => ({ id: cell.id, code: cell.code, zone: cell.zone }));
        const first = suggested[0];
        return first === undefined
          ? free
          : [
              { id: first.id, code: first.code, zone: first.zone },
              ...free.filter((cell) => cell.id !== first.id),
            ];
      },
    }),
  };
};

export type { LayoutBlock, StoredItem };
export { storageOperations, weekStart, yearsBetween };
