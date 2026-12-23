import { daysBetween } from "@handijitcom/date";
import { DEFAULT_PARTY_TYPE } from "@handijitcom/domain-asset";
import {
  ASSET_OBJECT,
  ASSET_PLAN,
  ASSET_TYPE,
  serviceError,
} from "@handijitcom/engine-service-and-work-order";
import { normalizeImei } from "@handijitcom/tr";
import { z } from "zod";

import { fieldOf, textOf as text } from "../values";
import type { RecordServiceRow } from "@handijitcom/engine-kit";
import { ownerSetter } from "../ownership";
import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import {
  allOf,
  inClause,
  readPage,
  searchClause,
} from "@handijitcom/engine-kit/sqlite";
import type { ServiceWorld } from "../world";
import { shownCode } from "../object-card";

type Raw = Record<string, unknown> & { id: string; version: number };

/**
 * A plan preset of the sector (section 8 `planDefaults`, setting `asset.planDefaults`): the
 * plan rule's fields a suggestion fills, with its mark (marked "öneri").
 */
type PlanPreset = {
  readonly name: string;
  readonly interval_unit?: "month" | "day";
  readonly interval_every?: number;
  readonly meter_every?: number;
  readonly reminder_days?: number;
  readonly label?: string;
};

/** The live owner (an account) of an object on a day, as `asset_ownership` keeps it. */
const OWNER_SQL = (
  object: string
): string => `(SELECT w.party_id FROM asset_ownership w
  WHERE w.object_id = ${object} AND w.role = 'owner' AND w.deleted_at IS NULL
    AND w.party_type = '${DEFAULT_PARTY_TYPE}' AND w.from_date <= ?
    AND (w.to_date IS NULL OR w.to_date >= ?)
  ORDER BY w.from_date DESC LIMIT 1)`;

const OBJECT_SELECT = (today: string) => ({
  sql: `o.id AS id, o.version AS version, o.created_at AS created_at,
    o.updated_at AS updated_at, NULL AS deleted_at, o.type_id AS type, o.code AS code,
    o.second_code AS second_code, NULLIF(o.name, '') AS name,
    o.status AS status,
    ${OWNER_SQL("o.id")} AS owner, o.in_service_on AS in_service_on,
    o.label_code AS label_code, NULLIF(o.note, '') AS note, o.parent_id AS parent`,
  params: [today, today],
});

/**
 * The asset module (`asset`): object types, objects with their owner, plan rules, and section
 * 5.2's lookups, ownership transfer, meter readings, due plans and labels.
 */
const assetOperations = (world: ServiceWorld): ModuleOps => {
  const { asset, party } = world.services;
  const db = world.engine.context.db;

  // Object types: few rows, listed by the service.
  const typeRow = (
    type: NonNullable<ReturnType<typeof asset.objectTypes.get>>
  ): RecordServiceRow => ({
    id: type.id,
    version: type.version,
    created_at: "",
    updated_at: "",
    deleted_at: null,
    code: type.code,
    name: type.name,
    identity_label: type.identity.code.label,
    second_label: type.identity.second?.label ?? null,
    meter_unit: type.meterUnit,
  });
  const typeOps = world.bridge(ASSET_TYPE, {
    list: ({ offset, limit }) => {
      const rows = asset.objectTypes.list().map(typeRow);
      return { rows: rows.slice(offset, offset + limit), total: rows.length };
    },
    get: (id) => {
      const type = asset.objectTypes.get(id);
      return type === null ? null : typeRow(type);
    },
    save: ({ values, version }, previous) => {
      const value = fieldOf(values, previous);
      const second = text(value("second_label"));
      return asset.objectTypes.save({
        id: previous === null ? null : previous.id,
        ...(previous === null ? {} : { version: version as number }),
        code: text(value("code")),
        name: text(value("name")),
        identity: {
          code: { label: text(value("identity_label")) },
          second: second === "" ? null : { label: second },
        },
        meterUnit: (value("meter_unit") ?? null) as never,
      });
    },
    remove: ({ id, version }) => {
      asset.objectTypes.remove(id, version);
    },
  });

  /**
   * An object's row with its identity as people read it (a vehicle's plate spaced, the
   * card's). Saved back, domain-asset keeps it compact again (the vehicle type's `compact` code).
   */
  const shown = (row: Raw): Raw => ({
    ...row,
    code: shownCode(world, row.id, String(row.code)),
  });
  const getObject = (id: string): RecordServiceRow | null => {
    const select = OBJECT_SELECT(world.today());
    const raw = db
      .prepare(
        `SELECT ${select.sql} FROM asset_object o WHERE o.deleted_at IS NULL AND o.id = ?`
      )
      .get(...select.params, id) as Raw | undefined;
    return raw === undefined ? null : shown(raw);
  };

  const setOwner = ownerSetter(world);

  /**
   * An object's code under its type's IMEI rule (`asset.imeiTypes`: a phone, a tablet): a code of
   * digits, spaces and hyphens only is an IMEI, kept as its 15 bare digits once its check digit
   * holds, refused otherwise; a code with letters is a serial number and stays as typed.
   */
  const imeiChecked = (typeId: string, code: string): string => {
    const types = world.setting("asset.imeiTypes") as readonly string[];
    const type = asset.objectTypes.get(typeId as never);
    if (type === null || !types.includes(type.code) || !/^[\d\s-]+$/.test(code))
      return code;
    return (
      normalizeImei(code) ??
      (() => {
        throw serviceError("INVALID", world.texts.imeiInvalid, {
          fields: [{ field: "code", message: world.texts.imeiInvalid }],
          details: { reason: "imeiInvalid" },
        });
      })()
    );
  };

  const objectOps = world.bridge(ASSET_OBJECT, {
    list: ({ search, filters, offset, limit }) => {
      const select = OBJECT_SELECT(world.today());
      const page = readPage<Raw>(db, {
        select: select.sql,
        selectParams: select.params,
        from: "asset_object o",
        where: allOf([
          { sql: "o.deleted_at IS NULL", params: [] },
          searchClause("o.search", search),
          inClause("o.type_id", filters.type),
          inClause("o.status", filters.status),
        ]),
        orderBy: "o.code_key, o.id",
        offset,
        limit,
      });
      return { rows: page.rows.map(shown), total: page.total };
    },
    get: getObject,
    save: ({ values, version }, previous) => {
      const has = (field: string): boolean => Object.hasOwn(values, field);
      const typeId = text(values.type ?? previous?.type);
      const id = asset.objects.save({
        id: previous === null ? null : previous.id,
        ...(previous === null ? {} : { version: version as number }),
        typeId,
        code: imeiChecked(typeId, text(values.code ?? previous?.code)),
        ...(has("second_code")
          ? { secondCode: values.second_code as string | null }
          : {}),
        ...(has("name") ? { name: text(values.name) } : {}),
        ...(has("status") ? { status: values.status as never } : {}),
        ...(has("in_service_on")
          ? { inServiceOn: values.in_service_on as string | null }
          : {}),
        ...(has("note") ? { note: text(values.note) } : {}),
        ...(has("parent") ? { parentId: values.parent as string | null } : {}),
      });
      if (has("owner")) setOwner(id, (values.owner as string | null) ?? null);
      return id;
    },
    remove: ({ id, version }) => {
      asset.objects.remove(id, version);
    },
  });

  const PLAN_SELECT = `r.id AS id, r.version AS version, r.created_at AS created_at,
    r.updated_at AS updated_at, NULL AS deleted_at, r.object_id AS object, r.name AS name,
    r.interval_unit AS interval_unit, r.interval_every AS interval_every,
    r.meter_every AS meter_every, r.start_on AS start_on, r.start_meter AS start_meter,
    r.reminder_days AS reminder_days, r.active AS active, s.due_on AS due_on`;
  const PLAN_FROM =
    "asset_plan_rule r LEFT JOIN asset_plan_state s ON s.rule_id = r.id";
  const planRow = (raw: Raw): RecordServiceRow => ({
    ...raw,
    active: raw.active === 1,
    days_left:
      typeof raw.due_on === "string"
        ? daysBetween(world.today(), raw.due_on)
        : null,
  });
  // Every read of the plans' states here settles them first: an undo takes a changed rule's away.
  const getPlan = (id: string): RecordServiceRow | null => {
    asset.plans.settle();
    const raw = db
      .prepare(
        `SELECT ${PLAN_SELECT} FROM ${PLAN_FROM} WHERE r.deleted_at IS NULL AND r.id = ?`
      )
      .get(id) as Raw | undefined;
    return raw === undefined ? null : planRow(raw);
  };
  const planOps = world.bridge(ASSET_PLAN, {
    list: ({ search, filters, offset, limit }) => {
      asset.plans.settle();
      const page = readPage<Raw>(db, {
        select: PLAN_SELECT,
        from: PLAN_FROM,
        where: allOf([
          { sql: "r.deleted_at IS NULL", params: [] },
          searchClause("customfield_fold(r.name)", search),
          inClause("r.object_id", filters.object),
        ]),
        orderBy: "r.name_sort, r.id",
        offset,
        limit,
      });
      return { rows: page.rows.map(planRow), total: page.total };
    },
    get: getPlan,
    save: ({ values, version }, previous) => {
      const value = fieldOf(values, previous);
      const unit = value("interval_unit");
      const every = value("interval_every");
      return asset.plans.save({
        id: previous === null ? null : previous.id,
        ...(previous === null ? {} : { version: version as number }),
        objectId: text(value("object")),
        name: text(value("name")),
        interval:
          typeof unit === "string" && typeof every === "number"
            ? { unit: unit as "month" | "day", every }
            : null,
        meterEvery: (value("meter_every") ?? null) as number | null,
        ...(typeof value("start_on") === "string"
          ? { startOn: value("start_on") as string }
          : {}),
        startMeter: (value("start_meter") ?? null) as number | null,
        reminderDays: value("reminder_days") as number,
        active: value("active") !== false,
      });
    },
    remove: ({ id, version }) => {
      asset.plans.remove(id, version);
    },
  });

  const id = z.string().min(1);

  const handwritten = operationTable(world, "asset", {
    "asset.object.lookup": operation({
      input: z.object({ code: z.string().trim().min(1) }),
      run: ({ code }) =>
        asset.objects
          .lookup(code)
          .map((objectId) => getObject(objectId) as RecordServiceRow),
    }),
    "asset.object.history": operation({
      input: z.object({ object: id }),
      run: ({ object }) => {
        const detail = asset.objects.get(object);
        if (detail === null)
          throw serviceError("NOT_FOUND", world.texts.notFound, {
            details: { reason: "objectNotFound" },
          });
        const summaries = world.registry.workOrders.summaries;
        // Section 5.2: the work orders of the last 24 months (`workorder`'s, when it is on).
        const [year, month, rest] = world.today().split("-") as [
          string,
          string,
          string,
        ];
        const since = `${String(Number(year) - 2)}-${month}-${rest}`;
        const workOrders =
          summaries === null ? [] : summaries({ object, since });
        return {
          object: getObject(object),
          readings: asset.meters.history(object),
          owners: asset.ownership.history(object),
          plans: asset.plans.list(object, { today: world.today() }),
          workOrders,
          repairTotal: workOrders.reduce(
            (total, order) => total + order.gross,
            0
          ),
        };
      },
    }),
    "asset.ownership.transfer": operation({
      input: z.object({
        object: id,
        account: id,
        on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        second: z.object({ id, name: z.string().optional() }).optional(),
      }),
      undo: "Sahiplik devredildi",
      run: ({ object, account, on, second }) => {
        const holder = party.accounts.get(account);
        if (holder === null)
          throw serviceError("NOT_FOUND", world.texts.notFound, {
            fields: [{ field: "account", message: world.texts.notFound }],
            details: { reason: "accountNotFound" },
          });
        return asset.ownership.save({
          id: null,
          objectId: object,
          role: "owner",
          party: { type: DEFAULT_PARTY_TYPE, id: account },
          partyName: holder.name,
          ...(second === undefined
            ? {}
            : {
                second: { type: "party.contact", id: second.id, role: "user" },
                secondName: second.name ?? "",
              }),
          fromDate: on,
        });
      },
    }),
    "asset.meter.post": operation({
      input: z.object({
        object: id,
        at: z.string().optional(),
        value: z.number().int().min(0),
        source: z.object({ type: z.string().min(1), id }).optional(),
        note: z.string().optional(),
      }),
      write: true,
      run: ({ object, at, value, source, note }) => {
        const reading = asset.meters.post({
          objectId: object,
          value,
          ...(at === undefined ? {} : { at }),
          ...(source === undefined ? {} : { source }),
          ...(note === undefined ? {} : { note }),
        });
        return {
          id: reading.id,
          suspicious: reading.flag !== null,
          flag: reading.flag,
        };
      },
    }),
    "asset.meter.void": operation({
      input: z.object({ id, reason: z.string().trim().min(1) }),
      write: true,
      run: ({ id: reading, reason }) => asset.meters.void(reading, reason).id,
    }),
    "asset.plan.due": operation({
      input: z.object({
        on: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
        withinDays: z.number().int().min(0).max(366).optional(),
        kinds: z.array(z.string()).optional(),
      }),
      run: ({ on, withinDays, kinds }) =>
        asset.plans.due({
          on: on ?? world.today(),
          ...(withinDays === undefined ? {} : { withinDays }),
          ...(kinds === undefined ? {} : { kinds }),
        }),
    }),
    "asset.plan.suggest": operation({
      input: z.object({ object: id }),
      run: ({ object }) => {
        if (asset.objects.get(object) === null)
          throw serviceError("NOT_FOUND", world.texts.notFound, {
            fields: [{ field: "object", message: world.texts.notFound }],
            details: { reason: "objectNotFound" },
          });
        // Section 8 `planDefaults`: the sector's plan presets (marked "öneri"), less those the
        // object already has a live rule of the same name for.
        const have = new Set(
          (
            db
              .prepare(
                "SELECT name FROM asset_plan_rule WHERE object_id = ? AND deleted_at IS NULL"
              )
              .all(object) as { name: string }[]
          ).map((row) => row.name)
        );
        const presets = world.setting("asset.planDefaults");
        return (Array.isArray(presets) ? (presets as PlanPreset[]) : [])
          .filter((preset) => !have.has(preset.name))
          .map((preset) => ({
            name: preset.name,
            interval_unit: preset.interval_unit ?? null,
            interval_every: preset.interval_every ?? null,
            meter_every: preset.meter_every ?? null,
            reminder_days: preset.reminder_days ?? 15,
            label: preset.label ?? "öneri",
          }));
      },
    }),
    "asset.labels.assign": operation({
      input: z.object({
        objects: z.array(id).min(1),
        prefix: z.string().optional(),
        width: z.number().int().min(1).max(12).optional(),
        overwrite: z.boolean().optional(),
      }),
      undo: "Etiket kodları verildi",
      run: ({ objects, ...options }) =>
        asset.objects.assignLabels(objects, options),
    }),
  });

  return { ...typeOps, ...objectOps, ...planOps, ...handwritten };
};

export { assetOperations };
