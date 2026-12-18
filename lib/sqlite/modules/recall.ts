import { addDays } from "@handijitcom/date";
import { createStore } from "@handijitcom/data/sqlite";
import { OBJECT_ENTITY } from "@handijitcom/domain-asset";
import type { RecordServiceRow } from "@handijitcom/engine-kit";
import {
  CALL_LIST_TEMPLATE,
  RECALL,
  serviceError,
} from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import { allOf, inClause, readPage, searchClause } from "../read";
import { SERVICE_TABLE } from "../schema";
import { fieldOf } from "../values";
import { notFound } from "../world";
import type { ServiceWorld } from "../world";
import { shownCode } from "../object-card";
import { maintenanceOperations } from "./maintenance";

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
  campaign_id: string | null;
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
  reason: "maintenance" | "deferred";
  dueOn: string;
};

const id = z.string().min(1);
const version = z.number().int().min(1);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const filter = z.object({
  reason: z.array(z.string()).optional(),
  status: z.array(z.string()).optional(),
});

/** A plan rule of domain-asset, as a recall row's source. */
const PLAN_SOURCE = "asset.plan_rule";
/** A deferred work order line, as a recall row's source. */
const LINE_SOURCE = "workorder.line";

/** The statuses a scan may still change with the consent: the row has not been acted on. */
const OPEN = ["listed", "excluded_no_consent"];

/**
 * The recall module (`recall`, section 5.2): the scan (`recall.scan`, at night and at start-up,
 * M5's scheduler; here an operation) lists each maintenance plan whose reminder day has come
 * (domain-asset's due list: the earlier of the calendar day and the meter's forecast, V02/V07)
 * and each deferred line near its day, once per source and due day (section 3.1's unique key),
 * for the object's owner or the work order's customer; a customer without consent to messages
 * (the message add-on's register) is marked `excluded_no_consent`. Without the add-on the list is
 * called by phone (`call-list`); with it a campaign invites the consenting rows, a daily
 * capacity's worth a day (domain-communication's campaign over the `service_recall` audience). A
 * booking, then a work order opened for the object, converts a row. The contract's and the
 * safekeeping's sources (`renewal`, `season`) come with their modules (wave 2).
 */
const recallOperations = (world: ServiceWorld): ModuleOps => {
  const { asset, communication } = world.services;
  const db = world.engine.context.db;
  const rows = createStore<RecallRaw>(
    world.engine.context.data,
    SERVICE_TABLE.service_recall
  );

  const consentOf = (account: string): "granted" | "denied" | null =>
    (
      world.registry.consent.of as NonNullable<typeof world.registry.consent.of>
    )(account);
  const recipientOf = (account: string) =>
    (
      world.registry.recipient.of as NonNullable<
        typeof world.registry.recipient.of
      >
    )(account);

  /** The row's subject in words: the plan's name and the plate, or the deferred line. */
  const titleOf = (raw: RecallRaw): string => {
    if (raw.source_type === LINE_SOURCE) {
      const line = db
        .prepare("SELECT description FROM workorder_line WHERE id = ?")
        .get(raw.source_id) as { description: string };
      return world.texts.recallDeferred.replace("{line}", line.description);
    }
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
  const recallRow = (raw: RecallRaw): RecordServiceRow => ({
    id: raw.id,
    version: raw.version,
    created_at: raw.created_at,
    updated_at: raw.updated_at,
    deleted_at: raw.deleted_at,
    account: raw.account_id,
    object: raw.object_id,
    reason: raw.reason_code,
    title: titleOf(raw),
    due_on: raw.due_on,
    status: raw.status,
    consent: raw.status !== "excluded_no_consent",
    phone: phoneOf(raw.account_id),
    invited_at: raw.invited_at,
    appointment: raw.appointment_id,
    work_order: raw.work_order_id,
  });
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
      { sql: "deleted_at IS NULL", params: [] },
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
      const consent =
        typeof filters.consent === "boolean"
          ? {
              sql: filters.consent
                ? "r.status <> 'excluded_no_consent'"
                : "r.status = 'excluded_no_consent'",
              params: [],
            }
          : { sql: "", params: [] };
      const page = readPage<{ id: string }>(db, {
        select: "r.id AS id",
        from: "service_recall r JOIN party_account a ON a.id = r.account_id JOIN party_contact c ON c.id = a.contact_id",
        where: allOf([
          { sql: "r.deleted_at IS NULL", params: [] },
          searchClause("c.search", search),
          inClause("r.reason_code", filters.reason),
          inClause("r.status", filters.status),
          consent,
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
    // A row comes from the scan only; by hand it is dismissed or listed again.
    save: ({ values, version: stored }, previous) => {
      if (previous === null)
        throw serviceError("INVALID", world.texts.recallFromScan, {
          details: { reason: "recallFromScan" },
        });
      const status = fieldOf(values, previous)("status") as string;
      const allowed = ["listed", "dismissed"];
      if (
        !allowed.includes(status) ||
        !allowed.includes(previous.status as string)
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

  /** What is due now: plans whose reminder day came, deferred lines within the lead days. */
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
    const lead = Number(world.setting("recall.deferredLeadDays"));
    const lines = (
      db
        .prepare(
          `SELECT l.id AS id, w.customer_account_id AS account, w.object_type AS object_type,
             w.object_id AS object_id, l.defer_until AS due_on
           FROM workorder_line l JOIN workorder_work_order w ON w.id = l.work_order_id
           WHERE l.deleted_at IS NULL AND w.deleted_at IS NULL AND l.deferred_outcome = 'open'
             AND w.customer_account_id IS NOT NULL AND l.defer_until <= ?
           ORDER BY l.defer_until, l.id`
        )
        .all(addDays(today, lead)) as {
        id: string;
        account: string;
        object_type: string | null;
        object_id: string | null;
        due_on: string;
      }[]
    ).map((line) => ({
      sourceType: LINE_SOURCE,
      sourceId: line.id,
      account: line.account,
      object: line.object_type === OBJECT_ENTITY ? line.object_id : null,
      reason: "deferred" as const,
      dueOn: line.due_on,
    }));
    return [...plans, ...lines];
  };

  /** A booked or invited row of the object converts when a work order is opened for it. */
  if (world.isModuleOn("recall"))
    world.engine.context.events.on("workorder.work_order.saved", (raised) => {
      const event = raised as unknown as {
        workOrderId: string;
        created: boolean;
      };
      if (!event.created) return;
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

  if (world.isModuleOn("recall")) {
    world.registry.recall.audience = (ids) =>
      ids.map((rowId) => {
        const raw = requiredRow(rowId);
        return {
          ...recipientOf(raw.account_id),
          data: { recall: { title: titleOf(raw), dueOn: raw.due_on } },
        };
      });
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
          account: (
            world.services.party.accounts.get(raw.account_id) as {
              name: string;
            }
          ).name,
          phone: phoneOf(raw.account_id),
          title: titleOf(raw),
          dueOn: raw.due_on,
          consent: raw.status === "excluded_no_consent" ? "Yok" : "Var",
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
      source:
        "SELECT COUNT(*) AS count FROM service_recall WHERE deleted_at IS NULL AND status = 'listed'",
      columns: [{ key: "count", label: "Satır", kind: "integer" }],
      link: "recalls",
    });
  }

  const handwritten = operationTable(world, "recall", {
    ...maintenanceOperations(world),
    "recall.scan": operation({
      input: z.object({ on: day.optional() }).optional(),
      write: true,
      run: (input) => {
        const today = input?.on ?? world.today();
        let added = 0;
        let changed = 0;
        for (const item of found(today)) {
          const consent = consentOf(item.account);
          const status =
            consent === "denied" ? "excluded_no_consent" : "listed";
          const [existing] = rows.list({
            where:
              "deleted_at IS NULL AND source_type = ? AND source_id = ? AND due_on = ?",
            params: [item.sourceType, item.sourceId, item.dueOn],
            limit: 1,
          });
          if (existing === undefined) {
            rows.insert({
              source_type: item.sourceType,
              source_id: item.sourceId,
              account_id: item.account,
              object_id: item.object,
              reason_code: item.reason,
              due_on: item.dueOn,
              status,
            });
            added += 1;
          } else if (
            OPEN.includes(existing.status) &&
            existing.status !== status
          ) {
            // The consent changed since the last scan (the add-on's register).
            rows.update(existing.id, existing.version, { status });
            changed += 1;
          }
        }
        return { added, changed };
      },
    }),
    "recall.campaign.wizard": operation({
      input: z.object({
        ids: z.array(id).min(1).max(5000).optional(),
        filter: filter.optional(),
        template: z.string().min(1),
        dailyCap: z.number().int().min(1).max(10_000),
        channels: z.array(z.enum(["sms", "whatsapp", "email"])).optional(),
        name: z.string().min(1).optional(),
      }),
      write: true,
      run: ({ ids, filter: wanted, template, dailyCap, channels, name }) => {
        if (world.addons.messageSender === undefined)
          throw serviceError("NOT_ENTITLED", world.texts.addonOff, {
            details: { reason: "addonOff" },
          });
        // Only the listed rows whose customer consents now (the add-on's register).
        const chosen = (
          ids === undefined
            ? select(wanted ?? {})
            : ids.map((rowId) => requiredRow(rowId))
        ).filter(
          (raw) =>
            raw.status === "listed" && consentOf(raw.account_id) === "granted"
        );
        if (chosen.length === 0)
          throw serviceError("BLOCKED", world.texts.recallNobody, {
            details: { reason: "recallNobody" },
          });
        const label = name ?? `${world.texts.recallAudience} ${world.today()}`;
        const audience = communication.saveAudience({
          name: label,
          source: "service_recall",
          filter: { ids: chosen.map((raw) => raw.id) },
        });
        const draft = communication.saveCampaign({
          name: label,
          templateCode: template,
          audienceId: audience.id,
          channels: channels ?? ["sms"],
          dailyCap,
        });
        const campaign = communication.startCampaign(draft.id, draft.version);
        const now = world.moment();
        for (const raw of chosen)
          rows.update(raw.id, raw.version, {
            status: "invited",
            campaign_id: campaign.id,
            invited_at: now,
          });
        return {
          campaign: campaign.id,
          recipients: chosen.length,
          plan: communication.campaignPlan(campaign.id),
        };
      },
    }),
    "recall.markInvited": operation({
      input: z.object({ id, version }),
      undo: "Davet edildi",
      run: ({ id: rowId, version: stored }) => {
        const raw = requiredRow(rowId);
        if (raw.status === "excluded_no_consent")
          throw serviceError("BLOCKED", world.texts.recallNoConsent, {
            details: { reason: "recallNoConsent" },
          });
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
        if (!["listed", "excluded_no_consent", "invited"].includes(raw.status))
          wrongStatus();
        return rows.update(rowId, stored, {
          status: "booked",
          ...(appointment === undefined ? {} : { appointment_id: appointment }),
        }).version;
      },
    }),
    "recall.conversion": operation({
      input: z.object({ from: day, to: day }),
      run: ({ from, to }) => {
        const counts = db
          .prepare(
            `SELECT COUNT(*) AS listed,
               SUM(CASE WHEN invited_at IS NOT NULL THEN 1 ELSE 0 END) AS invited,
               SUM(CASE WHEN status IN ('booked', 'converted') THEN 1 ELSE 0 END) AS booked,
               SUM(CASE WHEN status = 'converted' THEN 1 ELSE 0 END) AS converted
             FROM service_recall WHERE deleted_at IS NULL AND due_on BETWEEN ? AND ?`
          )
          .get(from, to) as {
          listed: number;
          invited: number | null;
          booked: number | null;
          converted: number | null;
        };
        return {
          listed: counts.listed,
          invited: counts.invited ?? 0,
          booked: counts.booked ?? 0,
          workOrders: counts.converted ?? 0,
        };
      },
    }),
  });

  return { ...recallOps, ...handwritten };
};

export { recallOperations };
