import { addDays, daysBetween, instantToZonedTime } from "@handijitcom/date";
import { OBJECT_ENTITY } from "@handijitcom/domain-asset";
import {
  binLabelData,
  intakePrintData,
  itemLabelData,
  NOTICE_CHANNELS,
  pickListPrintData,
  releasePrintData,
  safekeepingTemplates,
  TIRE_SEASONS,
} from "@handijitcom/domain-safekeeping";
import type { Item, TireInput } from "@handijitcom/domain-safekeeping";
import { WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";
import type { RecordServiceRow } from "@handijitcom/engine-kit";
import {
  SAFEKEEPING_ITEM,
  serviceError,
} from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import { readablePhone } from "@handijitcom/engine-kit";
import { allOf, inClause, readPage } from "@handijitcom/engine-kit/sqlite";
import { fieldOf, textOf } from "../values";
import {
  safekeepingPrintTexts,
  safekeepingUndoLabels,
} from "../safekeeping-texts";
import { keptSets } from "./kept-sets";
import { storageOperations } from "./storage";
import { orderFlow } from "../order-flow";
import { pastDay, pastJobs } from "../past-jobs";
import { notFound } from "../world";
import { shownCode } from "../object-card";
import { callOf } from "../typed-customer";
import { registerObject, takeObject, TYPED_OBJECT } from "../typed-object";
import type { SafekeepingPort, ServiceWorld } from "../world";

const id = z.string().min(1);

/** The code of the warehouse whose bins hold the goods (a shelf tree of domain-stock). */
const SAFEKEEPING_WAREHOUSE = "EMANET";

/** A tyre set's columns as the operations take them. */
const tire = z.object({
  size: z.string().trim().min(1),
  brand: z.string().optional(),
  season: z.enum(TIRE_SEASONS).nullable().optional(),
  weekCode: z.string().optional(),
  treadDepth: z.number().int().min(0).nullable().optional(),
  withRim: z.boolean().optional(),
  loadIndex: z.string().optional(),
});

/**
 * The safekeeping module (`safekeeping`, section 5.2; the sector calls it "Lastik oteli"):
 * domain-safekeeping's items as a record, the intake with a work order, the first free bin, the
 * placement by scanning the bin then the label (the screen leads, nothing forces it), the
 * hand-back that checks the label (a wrong one is `BLOCKED` `labelMismatch` and writes nothing; a
 * lost label is an override with its reason), the uncollected list and its notice log, the
 * occupancy grid with the weekly flow, the bins, the `safekeeping-receipt` slips and the item and
 * bin labels. An open item keeps its work order from closing (the world's `close` requirement).
 */
/** A kept item as a task's subject, and the uncollected scan's task kind. */
const ITEM_TYPE = "safekeeping.item";
const UNCOLLECTED_KIND = "safekeeping.uncollected";

const safekeepingOperations = (
  world: ServiceWorld,
  ops: ModuleOps
): ModuleOps => {
  const { safekeeping, stock } = world.services;
  const flow = orderFlow(world);
  const db = world.engine.context.db;

  /** The goods' warehouse, made the first time it is needed. */
  const warehouse = (): string =>
    (
      stock.warehouses
        .list()
        .find((row) => row.code === SAFEKEEPING_WAREHOUSE) ??
      (stock.warehouses.get(
        stock.warehouses.save({
          id: null,
          code: SAFEKEEPING_WAREHOUSE,
          name: world.term("custody.plural"),
        })
      ) as NonNullable<ReturnType<typeof stock.warehouses.get>>)
    ).id;
  const requiredItem = (itemId: string): Item =>
    safekeeping.get(itemId as never) ?? notFound(world, "item", "itemNotFound");

  /** The company's day of an instant. */
  const dayOf = (instant: string): string =>
    instantToZonedTime(Date.parse(instant), { timeZone: world.timeZone }).date;
  const itemRow = (item: Item): RecordServiceRow => ({
    id: item.id,
    version: item.version,
    created_at: item.createdAt,
    updated_at: item.updatedAt,
    deleted_at: null,
    label: item.labelCode,
    type: item.type,
    account: item.accountId,
    object: item.asset?.id ?? null,
    work_order: item.job?.id ?? null,
    description: item.description === "" ? null : item.description,
    pieces: item.pieceCount,
    size: item.tire?.size ?? null,
    brand: item.tire?.brand || null,
    season: item.tire?.season ?? null,
    week_code: item.tire?.weekCode || null,
    tread_depth: item.tire?.treadDepth ?? null,
    with_rim: item.tire?.withRim ?? false,
    load_index: item.tire?.loadIndex || null,
    planned_out: item.plannedOutOn,
    bin: item.bin?.code ?? null,
    status: item.status,
    received_at: item.receivedAt,
    // The days kept, from the company's day of its intake to today (to its hand-back once
    // closed): a set taken in today has kept 0 days. The waiting days count only from the day
    // it was ready to be taken.
    kept_days: Math.max(
      0,
      daysBetween(
        dayOf(item.receivedAt),
        item.closedAt === null ? world.today() : dayOf(item.closedAt)
      )
    ),
    waiting_days:
      item.waitingSince === null
        ? null
        : Math.max(0, daysBetween(item.waitingSince, world.today())),
  });
  const getItem = (itemId: string): RecordServiceRow | null => {
    const item = safekeeping.get(itemId as never);
    return item === null ? null : itemRow(item);
  };
  /** A tyre set's columns from a record's values (a tyre set without a size has none). */
  const tireOf = (value: (field: string) => unknown): TireInput | null => {
    const size = textOf(value("size"));
    return size === ""
      ? null
      : {
          size,
          brand: textOf(value("brand")),
          season: value("season") as TireInput["season"],
          weekCode: textOf(value("week_code")),
          treadDepth: value("tread_depth") as TireInput["treadDepth"],
          withRim: value("with_rim") === true,
          loadIndex: textOf(value("load_index")),
        };
  };
  /**
   * A hand-back told on the engine's bus (a season's recall rows close on it). A job handed over
   * while its goods were kept closes with the last of them.
   */
  const released = (itemId: string): string => {
    const job = safekeeping.get(itemId as never)?.job;
    if (
      job?.type === WORK_ORDER_TYPE &&
      world.services.workOrders.getWorkOrder({ id: job.id })?.status ===
        "delivered" &&
      port.openFor(job).length === 0
    )
      flow.step(job.id, "close");
    world.emit({ type: "safekeeping.item.released", id: itemId });
    return itemId;
  };
  const assetOf = (object: unknown) =>
    typeof object === "string" ? { type: OBJECT_ENTITY, id: object } : null;

  const itemOps = world.bridge(SAFEKEEPING_ITEM as never, {
    list: ({ search, filters, offset, limit }) => {
      const words =
        search.trim() === "" ? [] : [`%${search.trim().toLowerCase()}%`];
      const page = readPage<{ id: string }>(db, {
        select: "i.id AS id",
        from: "safekeeping_item i JOIN safekeeping_position p ON p.item_id = i.id",
        where: allOf([
          { sql: "i.deleted_at IS NULL", params: [] },
          words.length === 0
            ? { sql: "", params: [] }
            : {
                sql: "(lower(i.label_code) LIKE ? OR lower(i.tire_size) LIKE ?)",
                params: [...words, ...words],
              },
          inClause("p.status", filters.status),
          inClause("i.asset_id", filters.object),
        ]),
        orderBy: "p.received_at DESC, i.id",
        offset,
        limit,
      });
      return {
        rows: page.rows.map((row) => getItem(row.id) as RecordServiceRow),
        total: page.total,
      };
    },
    get: getItem,
    save: ({ values, version }, previous) => {
      const value = fieldOf(values, previous);
      const fields = {
        description: textOf(value("description")),
        pieceCount: value("pieces") as number,
        asset: assetOf(value("object")),
        plannedOutOn: value("planned_out") as string | null,
      };
      const tyres = tireOf(value);
      if (previous === null)
        return safekeeping.receive({
          warehouseId: warehouse() as never,
          accountId: value("account") as never,
          type: textOf(value("type")),
          labelCode: textOf(value("label")) || null,
          tire: tyres,
          ...fields,
        }).id;
      return safekeeping.update({
        id: previous.id as never,
        version: version as number,
        accountId: value("account") as never,
        ...(tyres === null ? {} : { tire: tyres }),
        ...fields,
      }).id;
    },
    remove: ({ id: itemId }) => {
      safekeeping.cancel({
        itemId: itemId as never,
        reason: world.texts.itemRemoved,
      });
    },
  });

  /** The vehicle or device a kept item is of, as people read it; "" without one. */
  const objectText = (itemId: string): string => {
    const objectId = requiredItem(itemId).asset?.id ?? null;
    const object =
      objectId === null
        ? null
        : world.services.asset.objects.get(objectId as never);
    return object === null ? "" : shownCode(world, object.id, object.code);
  };

  /** "34 ABC 123 · 205/55 R16 Lassa": the goods as a slip names them, by their car. */
  const besideCar = (itemId: string, goods: string): string =>
    [objectText(itemId), goods].filter((part) => part !== "").join(" · ");

  /** An intake with a work order or on its own (`safekeeping.item.receive`). */
  const receive = ({
    workOrder,
    account,
    object,
    type,
    label,
    description,
    pieces,
    tire: tyres,
    bin,
    accept,
  }: {
    workOrder?: string | undefined;
    account?: string | undefined;
    object?: string | undefined;
    type: string;
    label?: string | undefined;
    description?: string | undefined;
    pieces?: number | undefined;
    tire?: TireInput | undefined;
    bin?: string | undefined;
    accept: readonly string[];
  }): { id: string; label: string } => {
    const order =
      workOrder === undefined
        ? null
        : (world.services.workOrders.getWorkOrder({ id: workOrder }) ??
          notFound(world, "workOrder", "workOrderNotFound"));
    // A closed or cancelled work order keeps nothing: its close checked for open items once.
    if (
      order !== null &&
      (order.status === "closed" || order.status === "cancelled")
    )
      throw serviceError("WRONG_STATUS", world.texts.workOrderEnded, {
        fields: [{ field: "workOrder", message: world.texts.workOrderEnded }],
        details: { reason: "workOrderEnded", status: order.status },
      });
    const owner = order?.customerAccountId ?? account;
    if (owner === undefined || owner === null)
      notFound(world, "account", "accountRequired");
    const item = safekeeping.receive({
      warehouseId: warehouse() as never,
      accountId: owner as never,
      type,
      labelCode: label ?? null,
      ...(description === undefined ? {} : { description }),
      ...(pieces === undefined ? {} : { pieceCount: pieces }),
      job: order === null ? null : { type: WORK_ORDER_TYPE, id: order.id },
      asset: assetOf(object ?? order?.objectId),
      tire: tyres ?? null,
      binId: (bin ?? null) as never,
      accept,
    });
    return { id: item.id, label: item.labelCode };
  };
  const port: SafekeepingPort = {
    openFor: (ref) =>
      safekeeping
        .list(
          ref.type === WORK_ORDER_TYPE
            ? { job: ref, status: "open" }
            : { asset: ref, status: "open" }
        )
        .rows.map((item) => ({
          id: item.id,
          label: item.labelCode,
          description: item.tire?.size ?? item.description,
        })),
    receive: (input) => receive(input as Parameters<typeof receive>[0]),
    releaseByScan: (workOrder, label, handedTo) =>
      released(
        safekeeping.releaseByScan({
          job: { type: WORK_ORDER_TYPE, id: workOrder },
          labelScan: label,
          ...(handedTo === undefined ? {} : { handedTo }),
        }).id
      ),
    // A season row's set is a tyre set (only tyre sets have a season).
    describe: (itemId) => {
      const item = requiredItem(itemId);
      const tire = item.tire as NonNullable<Item["tire"]>;
      return { label: item.labelCode, size: tire.size, season: tire.season };
    },
    planOut: (itemId, day) => {
      const item = requiredItem(itemId);
      safekeeping.update({
        id: item.id,
        version: item.version,
        plannedOutOn: day,
      });
    },
  };

  if (world.isModuleOn("safekeeping")) {
    world.registry.safekeeping = port;
    // The words are the sector's.
    const templates = safekeepingTemplates(
      safekeepingPrintTexts((key) => world.term(key))
    );
    world.registry.outputs.set("safekeeping-receipt", {
      code: "safekeeping-receipt",
      module: "safekeeping",
      layouts: {
        A5: templates.intake,
        "receipt-80": templates.intakeRoll,
        "A5:release": templates.release,
        "receipt-80:release": templates.releaseRoll,
        "A5:pick": templates.pick,
        "receipt-80:pick": templates.pickRoll,
      },
      data: (record, company, _params, layout) => {
        if (layout.endsWith(":pick")) {
          const picked = safekeeping.pickList(record.split(",") as never);
          const data = pickListPrintData(picked, { company });
          // Whoever fetches a set looks for its car first.
          return {
            ...data,
            items: data.items.map((row, index) => ({
              ...row,
              goods: besideCar(picked[index]?.id as string, row.goods),
            })),
          };
        }
        const item = requiredItem(record);
        if (!layout.endsWith(":release")) {
          const data = intakePrintData(item, {
            company,
            owner: item.accountName,
          });
          // Which car's it is; the size is in its own box and is not said twice.
          const goods =
            item.tire !== null && item.description.startsWith(item.tire.size)
              ? ""
              : item.description;
          return { ...data, goods: besideCar(record, goods) };
        }
        const release = safekeeping
          .history(item.id)
          .findLast((event) => event.kind === "release");
        if (release === undefined) notFound(world, "record", "notReleased");
        const data = releasePrintData(item, {
          company,
          owner: item.accountName,
          release: release as NonNullable<typeof release>,
        });
        return { ...data, goods: besideCar(record, String(data.goods)) };
      },
      slip: (_record, layout) =>
        layout.endsWith(":pick")
          ? null
          : {
              kind: layout.endsWith(":release") ? "release" : "intake",
              given: "",
            },
      // Where it lies now: the goods may be put away after the slip was given.
      live: (record, _params, layout) => {
        const bin = layout.includes(":") ? null : requiredItem(record).bin;
        return bin === null ? {} : { bin: bin.code };
      },
    });
    world.registry.labels.set("item", (itemId) => {
      const item = requiredItem(itemId);
      const data = itemLabelData(item, { owner: item.accountName });
      // The vehicle's plate in large: how a set finds its car. The label's own number is under the
      // barcode.
      const object = objectText(itemId);
      return {
        title: object === "" ? data.label : object,
        text: data.owner,
        // Where it lies: how whoever carries it finds the shelf.
        meta: [
          item.bin === null ? "" : `Göz ${item.bin.code}`,
          data.line1,
          data.line2,
        ]
          .filter((line) => line !== "")
          .join(" · "),
        code: data.label,
      };
    });
    world.registry.labels.set("bin", (binId) => {
      const location =
        stock.locations.get(binId as never) ??
        notFound(world, "record", "binNotFound");
      const data = binLabelData({ code: location.code, zone: location.zone });
      return { title: data.code, text: data.zone, meta: "", code: data.scan };
    });
  }

  const kept = keptSets(world, ops, {
    warehouse,
    required: requiredItem,
    released,
  });
  // The undo steps name a kept item in the sector's word (`custody`: "Lastik takımı alındı").
  const undo = safekeepingUndoLabels((key) => world.term(key));
  const handwritten = operationTable(world, "safekeeping", {
    "safekeeping.item.receive": operation({
      input: z.object({
        workOrder: id.optional(),
        account: id.optional(),
        object: id.optional(),
        /** What was typed of the vehicle and its owner: one not on record is registered. */
        card: TYPED_OBJECT.optional(),
        type: z.string().min(1),
        label: z.string().min(1).optional(),
        description: z.string().optional(),
        pieces: z.number().int().min(1).max(99).optional(),
        tire: tire.optional(),
        bin: id.optional(),
        // A set brought in on a past day ("Kabul tarihi").
        receivedOn: pastDay.optional(),
        /** "Saklama ücreti": the owner's debt from its day on. */
        fee: z.number().int().min(0).default(0),
        /** What was asked and answered (`details.accept`, `details.refuse`). */
        accept: z.array(z.string()).default([]),
      }),
      undo: undo.receive,
      run: ({ receivedOn, card, accept, fee, ...input }) => {
        const typed =
          card === undefined
            ? {}
            : input.object === undefined
              ? registerObject(world, callOf(ops), card, accept)
              : takeObject(world, callOf(ops), input.object, card, accept);
        const past = pastJobs(world);
        const { receivedOn: day } = past.daysOf({ receivedOn });
        const take = () => {
          const taken = receive({
            ...input,
            ...typed,
            accept,
          } as Parameters<typeof receive>[0]);
          kept.setFee(requiredItem(taken.id), fee, day, accept);
          return taken;
        };
        if (day === world.today()) return take();
        const taken = world.onDay(day, "09:00", { isDelivered: false }, take);
        past.note({ item_id: taken.id }, day);
        return taken;
      },
    }),
    "safekeeping.place": operation({
      input: z.object({
        binScan: z.string().min(1),
        labelScan: z.string().min(1),
      }),
      undo: undo.place,
      run: ({ binScan, labelScan }) => {
        const item = safekeeping.placeByScan({
          warehouseId: warehouse() as never,
          binScan,
          labelScan,
        });
        return { id: item.id, bin: (item.bin as { code: string }).code };
      },
    }),
    "safekeeping.release": operation({
      input: z
        .object({
          item: id.optional(),
          workOrder: id.optional(),
          labelScan: z.string().optional(),
          override: z.string().trim().min(1).optional(),
          handedTo: z.string().optional(),
        })
        .refine(
          (input) =>
            (input.item === undefined) !== (input.workOrder === undefined)
        ),
      write: true,
      run: ({ item, workOrder, labelScan, override, handedTo }) => {
        const done =
          workOrder === undefined
            ? safekeeping.release({
                itemId: item as never,
                ...(labelScan === undefined
                  ? {}
                  : { labelScan: kept.labelOf(labelScan) }),
                ...(override === undefined
                  ? {}
                  : { override: { reason: override } }),
                ...(handedTo === undefined ? {} : { handedTo }),
              })
            : safekeeping.releaseByScan({
                job: { type: WORK_ORDER_TYPE, id: workOrder },
                labelScan: labelScan ?? "",
                ...(handedTo === undefined ? {} : { handedTo }),
              });
        return { id: released(done.id), status: done.status };
      },
    }),
    // Ready to be taken (a device repaired, a set to be fitted): its waiting starts, and the
    // uncollected list counts it from here.
    "safekeeping.ready": operation({
      input: z.object({ item: id }),
      undo: undo.ready,
      run: ({ item }) => {
        safekeeping.markReady({ itemId: requiredItem(item).id });
        return {};
      },
    }),
    "safekeeping.uncollected.list": operation({
      input: z.object({
        minDays: z.number().int().min(0).optional(),
        limit: z.number().int().min(1).max(500).optional(),
      }),
      run: ({ minDays, limit }) =>
        safekeeping
          .uncollected({
            warehouseId: warehouse() as never,
            today: world.today(),
            ...(minDays === undefined ? {} : { minDays }),
            ...(limit === undefined ? {} : { limit }),
          })
          .rows.map((row) => ({
            item: itemRow(row.item),
            owner: row.item.accountName,
            // As people read it, none for an owner without one.
            phone: readablePhone(row.accountPhone),
            waitingDays: row.waitingDays,
            notices: row.noticeCount,
            lastNoticeAt: row.lastNoticeAt,
            noticeDue: row.noticeDue,
          })),
    }),
    // The nightly scan (section 5.3, `safekeeping.uncollected.scan`): an item its owner has not
    // collected gets a task at each step of domain-safekeeping's notice schedule (7, 15 and 30
    // days) not yet told, once a step (the item, the step's days and its stint).
    "safekeeping.uncollected.scan": operation({
      input: z.object({}).optional(),
      write: true,
      run: () =>
        // Nobody wrote these: they do not stop a merge from being taken back.
        world.services.party.contacts.derived(() => {
          const told = db.prepare(
            `SELECT 1 FROM reminder_task WHERE target_type = ? AND target_id = ?
             AND kind = ? AND title = ? AND created_at >= ? AND deleted_at IS NULL`
          );
          const add = world.registry.tasks.add as NonNullable<
            typeof world.registry.tasks.add
          >;
          let opened = 0;
          for (const row of safekeeping.noticesDue({
            at: world.engine.context.now(),
            warehouseId: warehouse() as never,
            limit: 500,
          }).rows) {
            const title = world.texts.uncollectedItem
              .replace("{label}", row.item.labelCode)
              .replace("{days}", String(row.step.days));
            if (
              told.get(
                ITEM_TYPE,
                row.item.id,
                UNCOLLECTED_KIND,
                title,
                row.step.since
              ) !== undefined
            )
              continue;
            add({
              title,
              kind: UNCOLLECTED_KIND,
              subjectType: ITEM_TYPE,
              subjectId: row.item.id,
              assignee: "system",
              due: world.today(),
            });
            opened += 1;
          }
          return { opened };
        }),
    }),
    "safekeeping.notice.record": operation({
      input: z.object({
        items: z.array(id).min(1),
        channel: z.enum(NOTICE_CHANNELS),
        body: z.string().trim().min(1),
        recipient: z.string().optional(),
      }),
      write: true,
      run: ({ items, channel, body, recipient }) =>
        items.map(
          (itemId) =>
            safekeeping.recordNotice({
              itemId: itemId as never,
              channel,
              body,
              ...(recipient === undefined ? {} : { recipient }),
            }).id
        ),
    }),
    "safekeeping.occupancy": operation({
      input: z.object({
        within: id.optional(),
        weeks: z.number().int().min(1).max(52).optional(),
      }),
      run: ({ within, weeks = 8 }) => {
        const warehouseId = warehouse() as never;
        const grid = safekeeping.binGrid(
          warehouseId,
          (within ?? null) as never
        );
        return {
          bins: grid.bins,
          occupied: grid.occupied,
          free: grid.free,
          cells: grid.cells.map((cell) => ({
            id: cell.id,
            code: cell.code,
            zone: cell.zone,
            // The shelf it is on (Raf doluluğu draws a block's shelves as its rows).
            shelf: cell.parentId,
            item:
              cell.item === null
                ? null
                : {
                    id: cell.item.id,
                    label: cell.item.labelCode,
                    /** The plate, as people look for it on the rack. */
                    object: objectText(cell.item.id),
                  },
          })),
          flow: safekeeping.weeklyFlow({
            warehouseId,
            from: addDays(world.today(), -7 * weeks),
            to: world.today(),
          }),
        };
      },
    }),
    "safekeeping.bin.save": operation({
      input: z.object({
        code: z.string().trim().min(1),
        zone: z.string().optional(),
        parent: id.optional(),
        pickOrder: z.number().int().min(0).optional(),
      }),
      undo: "Raf gözü eklendi",
      run: ({ code, zone, parent, pickOrder }) =>
        stock.locations.save({
          id: null,
          warehouseId: warehouse() as never,
          code,
          ...(zone === undefined ? {} : { zone }),
          ...(parent === undefined ? {} : { parentId: parent as never }),
          ...(pickOrder === undefined ? {} : { pickOrder }),
        }),
    }),
  });

  return {
    ...itemOps,
    ...handwritten,
    ...operationTable(world, "safekeeping", {
      ...storageOperations(world, warehouse, kept),
      ...kept.operations(tire as never),
    }),
  };
};

export { SAFEKEEPING_WAREHOUSE, safekeepingOperations };
