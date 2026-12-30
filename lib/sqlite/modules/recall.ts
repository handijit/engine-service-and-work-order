import { addDays } from "@handijitcom/date";
import { createStore } from "@handijitcom/data/sqlite";
import { OBJECT_ENTITY } from "@handijitcom/domain-asset";
import type { Item } from "@handijitcom/domain-safekeeping";
import type { RecordServiceRow } from "@handijitcom/engine-kit";
import {
  CALL_LIST_TEMPLATE,
  RECALL,
  serviceError,
} from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import {
  allOf,
  inClause,
  readPage,
  searchClause,
} from "@handijitcom/engine-kit/sqlite";
import { SERVICE_TABLE } from "../schema";
import { fieldOf } from "../values";
import { notFound } from "../world";
import type { ServiceWorld } from "../world";
import { shownCode } from "../object-card";
import {
  bookedFor,
  deferredWork,
  PAPER_SOURCE,
  paperName,
  LINE_SOURCE,
  maintenanceOperations,
} from "./maintenance";
import { ITEM_SOURCE, seasonRows, seasonSlot } from "./season";

type RecallRaw = {
  id: string;
  version: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  source_type: string;
  source_id: string;
  account_id: string;
  object_id: string | null;
  reason_code: string;
  due_on: string;
  status: string;
  invited_at: string | null;
  appointment_id: string | null;
  work_order_id: string | null;
};

/** A row the scan finds: its source, whom it is for and when it is due. */
type Found = {
  sourceType: string;
  sourceId: string;
  account: string;
  object: string | null;
  reason: "maintenance" | "season";
  dueOn: string;
};

const id = z.string().min(1);
const version = z.number().int().min(1);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const filter = z.object({
  reason: z.array(z.string()).optional(),
  status: z.array(z.string()).optional(),
});

/** A work an earlier version deferred is reminded from its day on. */
const HAS_COME = "(reason_code <> 'deferred' OR due_on <= ?)";
/** Who was deleted since is called by nobody. */
const HAS_CUSTOMER =
  "account_id IN (SELECT id FROM party_account WHERE deleted_at IS NULL)";

/** An earlier version's deferred work nobody has closed yet; `r` its row, `v` its appointment. */
const WAITING = `r.deleted_at IS NULL AND r.reason_code = 'deferred'
  AND r.status IN ('listed', 'invited', 'booked') AND r.${HAS_CUSTOMER}`;
/** The day it is asked about: its appointment's once one is given. */
const ASKED_ON = "COALESCE(substr(v.starts_at, 1, 10), r.due_on)";
const DEFERRED_STATUS = {
  called: "invited",
  booked: "booked",
  dismissed: "dismissed",
} as const;

/** A plan rule of domain-asset, as a recall row's source. */
const PLAN_SOURCE = "asset.plan_rule";

/**
 * The recall module (`recall`, section 5.2): the scan (`recall.scan`, at night and at start-up,
 * M5's scheduler; here an operation) lists each maintenance plan whose reminder day has come
 * (domain-asset's due list: the earlier of the calendar day and the meter's forecast, V02/V07)
 * once per source and due day (section 3.1's unique key),
 * for the object's owner. The list is called by phone (`call-list`);
 * an invitation and a booking are marked on the row, and a work order opened for the object after
 * them converts it. With `safekeeping`, a tyre set still on the shelf is listed for its season's
 * invitation (`season`, `recall.seasons`); its booking plans the set out on the appointment's day,
 * and its hand-back closes its rows as converted. The contract's source (`renewal`) comes with
 * its module.
 *
 * A program without the module may still open a file whose earlier version deferred works
 * (`workorder.deferred.*`): each is listed with its day until its customer's job or its dismissal.
 */
const recallOperations = (world: ServiceWorld): ModuleOps => {
  const { asset } = world.services;
  const db = world.engine.context.db;
  const rows = createStore<RecallRaw>(
    world.engine.context.data,
    SERVICE_TABLE.service_recall
  );

  const recipientOf = (account: string) =>
    (
      world.registry.recipient.of as NonNullable<
        typeof world.registry.recipient.of
      >
    )(account);

  const customerOf = (account: string): string =>
    (world.services.party.accounts.get(account) as { name: string }).name;
  /** The row's subject in words: the plan's name and the plate, the deferred work, the set. */
  const titleOf = (raw: RecallRaw): string => {
    if (raw.source_type === ITEM_SOURCE) {
      const set = (
        world.registry.safekeeping as NonNullable<
          typeof world.registry.safekeeping
        >
      ).describe(raw.source_id);
      return world.texts.recallSeason
        .replace(
          "{season}",
          set.season === "winter"
            ? world.texts.seasonWinter
            : world.texts.seasonSummer
        )
        .replace("{size}", set.size)
        .replace("{label}", set.label);
    }
    if (raw.source_type === LINE_SOURCE) {
      const { plate } = objectOf(raw.object_id);
      const work = deferredWork(world, raw.source_id);
      return plate === "" ? work : `${work} (${plate})`;
    }
    if (raw.source_type === PAPER_SOURCE)
      return `${paperName(raw.source_id)} (${objectOf(raw.object_id).plate})`;
    const plan = db
      .prepare(
        `SELECT r.name AS name, o.code AS code, o.id AS object FROM asset_plan_rule r
           JOIN asset_object o ON o.id = r.object_id WHERE r.id = ?`
      )
      .get(raw.source_id) as { name: string; code: string; object: string };
    return world.texts.recallMaintenance
      .replace("{plan}", plan.name)
      .replace("{object}", shownCode(world, plan.object, plan.code));
  };
  // An account's recipient always names its phone (null without one).
  const phoneOf = (account: string): string | null =>
    recipientOf(account).phone as string | null;
  /**
   * The object's identity as shown (a plate spaced) and its name (a device's, for a ready text);
   * both "" without one.
   */
  const objectOf = (
    object: string | null
  ): { readonly plate: string; readonly name: string } => {
    if (object === null) return { plate: "", name: "" };
    // The row's object is a live foreign key of asset_object.
    const found = db
      .prepare("SELECT code, name FROM asset_object WHERE id = ?")
      .get(object) as { code: string; name: string };
    return { plate: shownCode(world, object, found.code), name: found.name };
  };
  const recallRow = (raw: RecallRaw): RecordServiceRow => {
    const shown = objectOf(raw.object_id);
    return {
      id: raw.id,
      version: raw.version,
      created_at: raw.created_at,
      updated_at: raw.updated_at,
      deleted_at: raw.deleted_at,
      account: raw.account_id,
      // The names a list reads beside the ids (Sezon daveti: the customer, the plate, the set).
      customer: customerOf(raw.account_id),
      plate: shown.plate,
      // The object's name, for the ready text of its maintenance (Bakım zamanı).
      object_name: shown.name,
      source: raw.source_id,
      object: raw.object_id,
      reason: raw.reason_code,
      title: titleOf(raw),
      due_on: raw.due_on,
      status: raw.status,
      phone: phoneOf(raw.account_id),
      invited_at: raw.invited_at,
      appointment: raw.appointment_id,
      booked_for: bookedFor(world, raw.appointment_id),
      work_order: raw.work_order_id,
    };
  };
  const requiredRow = (rowId: string): RecallRaw =>
    rows.get(rowId) ?? notFound(world, "id", "recallNotFound");
  const wrongStatus = (): never => {
    throw serviceError("WRONG_STATUS", world.texts.recallWrongStatus, {
      details: { reason: "recallWrongStatus" },
    });
  };

  /** The rows of a filter (the list's: reasons and statuses), due first. */
  const select = (wanted: z.output<typeof filter>): RecallRaw[] => {
    const where = allOf([
      {
        sql: `deleted_at IS NULL AND ${HAS_COME} AND ${HAS_CUSTOMER}`,
        params: [world.today()],
      },
      inClause("reason_code", wanted.reason),
      inClause("status", wanted.status),
    ]);
    return rows.list({
      where: where.sql,
      params: where.params as never,
      orderBy: "due_on, id",
    });
  };

  const recallOps = world.bridge(RECALL as never, {
    list: ({ search, filters, offset, limit }) => {
      const page = readPage<{ id: string }>(db, {
        select: "r.id AS id",
        from: "service_recall r JOIN party_account a ON a.id = r.account_id JOIN party_contact c ON c.id = a.contact_id",
        where: allOf([
          {
            sql: `r.deleted_at IS NULL AND ${HAS_COME} AND r.${HAS_CUSTOMER}`,
            params: [world.today()],
          },
          searchClause("c.search", search),
          inClause("r.reason_code", filters.reason),
          inClause("r.status", filters.status),
        ]),
        orderBy: "r.due_on, r.id",
        offset,
        limit,
      });
      return {
        rows: page.rows.map((row) => recallRow(requiredRow(row.id))),
        total: page.total,
      };
    },
    get: (rowId) => {
      const raw = rows.get(rowId);
      return raw === undefined ? null : recallRow(raw);
    },
    // A row comes from the scan only; by hand it is dismissed or listed again. A deferred work no
    // plan renews: it is dismissed after its call or its booking too.
    save: ({ values, version: stored }, previous) => {
      if (previous === null)
        throw serviceError("INVALID", world.texts.recallFromScan, {
          details: { reason: "recallFromScan" },
        });
      const status = fieldOf(values, previous)("status") as string;
      const allowed = ["listed", "dismissed"];
      if (
        !allowed.includes(status) ||
        !(
          allowed.includes(previous.status as string) ||
          (previous.reason === "deferred" &&
            previous.status !== "converted" &&
            status === "dismissed")
        )
      )
        throw serviceError("INVALID", world.texts.recallStatus, {
          fields: [{ field: "status", message: world.texts.recallStatus }],
          details: { reason: "recallStatus" },
        });
      return rows.update(previous.id, stored as number, { status }).id;
    },
    remove: ({ id: rowId, version: stored }) => {
      rows.remove(rowId, stored);
    },
  });

  /** What is due now: plans whose reminder day came. */
  const found = (today: string): Found[] => {
    const plans = asset.plans.due({ on: today }).flatMap((plan) => {
      const owner = asset.ownership.current(plan.objectId).owner;
      // A plan on the due list has its due day; an object without an owner has no one to call.
      return owner === null
        ? []
        : [
            {
              sourceType: PLAN_SOURCE,
              sourceId: plan.id,
              account: owner.party.id,
              object: plan.objectId,
              reason: "maintenance" as const,
              dueOn: plan.state.dueOn as string,
            },
          ];
    });
    // A tyre set's season, while the tyre hotel is in the program (its optional dependency).
    const sets =
      world.registry.safekeeping === null ? [] : seasonRows(world, today);
    return [...plans, ...sets];
  };

  /** Lists what is due and not yet listed; answers how many rows it added. */
  const scan = (today: string): number => {
    let added = 0;
    for (const item of found(today)) {
      const [existing] = rows.list({
        where:
          "deleted_at IS NULL AND source_type = ? AND source_id = ? AND due_on = ?",
        params: [item.sourceType, item.sourceId, item.dueOn],
        limit: 1,
      });
      if (existing !== undefined) continue;
      rows.insert({
        source_type: item.sourceType,
        source_id: item.sourceId,
        account_id: item.account,
        object_id: item.object,
        reason_code: item.reason,
        due_on: item.dueOn,
        status: "listed",
      });
      added += 1;
    }
    return added;
  };
  if (world.isModuleOn("recall"))
    world.registry.scans.push(() => {
      scan(world.today());
    });

  /** A booked or invited row of the object converts when a work order is opened for it. */
  world.engine.context.events.on("workorder.work_order.saved", (raised) => {
    const event = raised as unknown as {
      workOrderId: string;
      created: boolean;
    };
    // A visit that is over answers no invitation of today.
    if (!event.created || world.isPastDelivered()) return;
    const order = db
      .prepare(
        `SELECT object_type, object_id, customer_account_id FROM workorder_work_order
            WHERE id = ?`
      )
      .get(event.workOrderId) as {
      object_type: string | null;
      object_id: string | null;
      customer_account_id: string | null;
    };
    if (order.object_type !== OBJECT_ENTITY) return;
    for (const raw of rows.list({
      where:
        "deleted_at IS NULL AND object_id = ? AND status IN ('invited', 'booked')",
      params: [order.object_id as string],
    }))
      rows.update(raw.id, raw.version, {
        status: "converted",
        work_order_id: event.workOrderId,
      });
  });

  /** A cancelled job answered no invitation: its rows are to be called again, until it comes back. */
  world.engine.context.events.on(
    "workorder.work_order.transitioned",
    (raised) => {
      const event = raised as unknown as {
        workOrderId: string;
        from: string;
        to: string;
      };
      const isBack = event.from === "cancelled";
      if (event.to !== "cancelled" && !isBack) return;
      for (const raw of rows.list({
        where: `deleted_at IS NULL AND work_order_id = ? AND status ${isBack ? "<>" : "="} 'converted'`,
        params: [event.workOrderId],
      }))
        rows.update(raw.id, raw.version, {
          status: isBack
            ? "converted"
            : raw.invited_at === null
              ? "listed"
              : "invited",
        });
    }
  );

  /** A set handed back closes its season rows: it is on its car (no call to make). */
  if (world.isModuleOn("recall"))
    world.engine.context.events.on("safekeeping.item.released", (raised) => {
      const itemId = (raised as unknown as { id: string }).id;
      for (const raw of rows.list({
        where:
          "deleted_at IS NULL AND source_type = ? AND source_id = ? AND status IN ('listed', 'invited', 'booked')",
        params: [ITEM_SOURCE, itemId],
      }))
        rows.update(raw.id, raw.version, { status: "converted" });
    });
  /** The rows of a set, whatever became of them. */
  const ofSet = (itemId: string): readonly RecallRaw[] =>
    rows.list({
      where: "deleted_at IS NULL AND source_type = ? AND source_id = ?",
      params: [ITEM_SOURCE, itemId],
    });
  if (world.isModuleOn("recall")) {
    /** A hand-back taken back: the calls it closed wait again. */
    world.engine.context.events.on("safekeeping.item.returned", (raised) => {
      for (const raw of ofSet((raised as unknown as { id: string }).id))
        if (raw.status === "converted")
          rows.update(raw.id, raw.version, {
            work_order_id: null,
            status:
              raw.appointment_id !== null
                ? "booked"
                : raw.invited_at === null
                  ? "listed"
                  : "invited",
          });
    });
    /** A set written on another car: its calls go to that car's owner. */
    world.engine.context.events.on("safekeeping.item.assigned", (raised) => {
      const itemId = (raised as unknown as { id: string }).id;
      const item = world.services.safekeeping.get(itemId as never) as Item;
      for (const raw of ofSet(itemId))
        rows.update(raw.id, raw.version, {
          account_id: item.accountId,
          object_id: (item.asset as { id: string }).id,
        });
    });
    world.engine.context.events.on("safekeeping.item.discarded", (raised) => {
      for (const raw of ofSet((raised as unknown as { id: string }).id))
        rows.remove(raw.id, raw.version);
    });
  }

  if (world.isModuleOn("recall")) {
    world.registry.outputs.set("call-list", {
      code: "call-list",
      module: "recall",
      layouts: { A4: CALL_LIST_TEMPLATE },
      data: (_record, company, params) => ({
        company,
        // The day as the printouts write it (`14.12.2026`).
        document: {
          title: "ARAMA LİSTESİ",
          subtitle: world.today().split("-").reverse().join("."),
        },
        rows: select(filter.parse(params)).map((raw, index) => ({
          position: index + 1,
          account: customerOf(raw.account_id),
          phone: phoneOf(raw.account_id),
          title: titleOf(raw),
          dueOn: raw.due_on,
        })),
      }),
    });
    world.registry.tiles.push({
      id: "recall.listed",
      module: "recall",
      place: "figure",
      order: 50,
      title: "Hatırlatılacak",
      description: "Listede bekleyen hatırlatmalar",
      restricted: "service.recall.read",
      kind: "value",
      source: (values) => ({
        sql: `SELECT COUNT(*) AS count FROM service_recall
               WHERE deleted_at IS NULL AND status = 'listed' AND ${HAS_COME} AND ${HAS_CUSTOMER}`,
        params: [values.today as string],
      }),
      columns: [{ key: "count", label: "Satır", kind: "integer" }],
      link: "recalls",
    });
  }

  const handwritten = operationTable(world, "recall", {
    ...maintenanceOperations(world),
    "recall.scan": operation({
      input: z.object({ on: day.optional() }).optional(),
      write: true,
      run: (input) =>
        // Nobody wrote these: they do not stop a merge from being taken back.
        world.services.party.contacts.derived(() => ({
          added: scan(input?.on ?? world.today()),
        })),
    }),
    "recall.markInvited": operation({
      input: z.object({ id, version }),
      undo: "Davet edildi",
      run: ({ id: rowId, version: stored }) => {
        const raw = requiredRow(rowId);
        if (raw.status !== "listed") wrongStatus();
        return rows.update(rowId, stored, {
          status: "invited",
          invited_at: world.moment(),
        }).version;
      },
    }),
    "recall.markBooked": operation({
      input: z.object({ id, version, appointment: id.optional() }),
      undo: "Randevu verildi",
      run: ({ id: rowId, version: stored, appointment }) => {
        const raw = requiredRow(rowId);
        if (!["listed", "invited"].includes(raw.status)) wrongStatus();
        // A season's set goes out on its appointment's day (Bugün's sets to hand out).
        if (raw.source_type === ITEM_SOURCE && appointment !== undefined) {
          const booked = ((): { startsAt: string } | null => {
            try {
              return world.services.scheduling.appointments.get(appointment);
            } catch {
              return null;
            }
          })();
          if (booked === null) notFound(world, "appointment");
          (
            world.registry.safekeeping as NonNullable<
              typeof world.registry.safekeeping
            >
          ).planOut(
            raw.source_id,
            (booked as { startsAt: string }).startsAt.slice(0, 10)
          );
        }
        return rows.update(rowId, stored, {
          status: "booked",
          ...(appointment === undefined ? {} : { appointment_id: appointment }),
        }).version;
      },
    }),
    // "Aradım" pressed on the wrong row, and one who wants no call this season.
    "recall.markListed": operation({
      input: z.object({ id, version }),
      write: true,
      run: ({ id: rowId, version: stored }) => {
        const raw = requiredRow(rowId);
        if (!["invited", "dismissed"].includes(raw.status)) wrongStatus();
        return rows.update(rowId, stored, {
          status: "listed",
          invited_at: null,
        }).version;
      },
    }),
    "recall.dismiss": operation({
      input: z.object({ id, version }),
      write: true,
      run: ({ id: rowId, version: stored }) => {
        const raw = requiredRow(rowId);
        if (!["listed", "invited"].includes(raw.status)) wrongStatus();
        return rows.update(rowId, stored, { status: "dismissed" }).version;
      },
    }),
    // The next season appointment's place by the day's capacity (Sezon daveti's Randevu ver).
    "recall.season.slot": operation({
      input: z.object({ from: day.optional() }).optional(),
      run: (input) =>
        seasonSlot(world, input?.from ?? addDays(world.today(), 1)),
    }),
  });

  // An appointment moved takes the set's day with it; one deleted leaves its reminder waiting again.
  world.registry.appointmentFollowers.push((appointment, day) => {
    for (const { id: rowId } of db
      .prepare(
        `SELECT id FROM service_recall
          WHERE appointment_id = ? AND status = 'booked' AND deleted_at IS NULL`
      )
      .all(appointment) as { id: string }[]) {
      const raw = requiredRow(rowId);
      if (raw.source_type === ITEM_SOURCE)
        world.registry.safekeeping?.planOut(raw.source_id, day);
      if (day === null)
        rows.update(raw.id, raw.version, {
          status: raw.invited_at === null ? "listed" : "invited",
          appointment_id: null,
        });
    }
  });

  const deferredOps = operationTable(world, "workorder", {
    "workorder.deferred.list": operation({
      input: z.object({
        search: z.string().default(""),
        offset: z.number().int().min(0).default(0),
        limit: z.number().int().min(1).default(1),
      }),
      run: ({ search, offset, limit }) => {
        const from = `service_recall r JOIN party_account a ON a.id = r.account_id
          JOIN party_contact c ON c.id = a.contact_id
          LEFT JOIN scheduling_appointment v ON v.id = r.appointment_id`;
        const page = readPage<{ id: string; day: string }>(db, {
          select: `r.id AS id, ${ASKED_ON} AS day`,
          from,
          where: allOf([
            { sql: WAITING, params: [] },
            searchClause("c.search", search),
          ]),
          orderBy: "day, r.id",
          offset,
          limit,
        });
        // Bugün says the ones whose day has come and whose customer is not called yet.
        const { due } = db
          .prepare(
            `SELECT COUNT(*) AS due FROM ${from}
              WHERE ${WAITING} AND r.status <> 'invited' AND ${ASKED_ON} <= ?`
          )
          .get(world.today()) as { due: number };
        return {
          rows: page.rows.map((row) => ({
            ...recallRow(requiredRow(row.id)),
            due_on: row.day,
          })),
          total: page.total,
          due,
        };
      },
    }),
    "workorder.deferred.answer": operation({
      input: z.object({
        id,
        version,
        answer: z.enum(["called", "booked", "dismissed"]),
        appointment: id.optional(),
      }),
      undo: "Hatırlatma",
      run: ({ id: rowId, version: stored, answer, appointment }) => {
        const raw = requiredRow(rowId);
        if (
          raw.reason_code !== "deferred" ||
          !["listed", "invited", "booked"].includes(raw.status)
        )
          wrongStatus();
        return rows.update(rowId, stored, {
          status: DEFERRED_STATUS[answer],
          ...(answer === "called" ? { invited_at: world.moment() } : {}),
          ...(appointment === undefined ? {} : { appointment_id: appointment }),
        }).version;
      },
    }),
  });

  return { ...recallOps, ...handwritten, ...deferredOps };
};

export { recallOperations };
