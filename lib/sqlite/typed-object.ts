import {
  identityKey,
  isNoIdentity,
  normalizeIdentity,
} from "@handijitcom/domain-asset";
import { serviceError } from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { objectCard, shownCode } from "./object-card";
import { ownerSetter } from "./ownership";
import {
  answered,
  isPhoneOf,
  TYPED_CUSTOMER,
  typedCustomer,
  writePhone,
} from "./typed-customer";
import type { Call } from "./typed-customer";
import { notFound } from "./world";
import type { ServiceWorld } from "./world";

/** A vehicle or a device not on record yet, as the counter typed it with its owner. */
const TYPED_OBJECT = z.object({
  /** The plate, the serial number or the IMEI. */
  code: z.string().trim(),
  /** A vehicle's; a device has its type and its name instead. */
  isVehicle: z.boolean(),
  make: z.string().trim().default(""),
  model: z.string().trim().default(""),
  type: z.string().min(1).optional(),
  name: z.string().trim().default(""),
  owner: TYPED_CUSTOMER,
});
type TypedObject = z.output<typeof TYPED_OBJECT>;

/** Answered yes: the code is whole although it looks like a part of one. */
const PART_OF_CODE = "part_of_code";

/**
 * Asks before an object is registered with what may be half a code: a piece of one on record ("TIB"
 * of 34 TIB 45, the owner's own named first), or a plate without a digit.
 */
const askHalfCode = (
  world: ServiceWorld,
  { code, isVehicle }: TypedObject,
  account: string,
  accept: readonly string[]
): void => {
  // A device may have no number; every vehicle has a plate, and "yok" is none.
  if (accept.includes(PART_OF_CODE) || (!isVehicle && isNoIdentity(code)))
    return;
  const typed = normalizeIdentity(code, true);
  const key = identityKey(typed);
  // Nothing typed: the vehicle's own card says that its plate is missing.
  if (key === "") return;
  const like = world.engine.context.db
    .prepare(
      `SELECT o.id, CASE WHEN instr(o.code_key, ?1) > 0 THEN o.code ELSE o.second_code END AS code
         FROM asset_object o
        WHERE o.deleted_at IS NULL AND o.code_key <> ?1
          AND (instr(o.code_key, ?1) > 0 OR instr(COALESCE(o.second_code_key, ''), ?1) > 0)
        ORDER BY EXISTS (SELECT 1 FROM asset_ownership w
                   WHERE w.object_id = o.id AND w.party_id = ?2
                     AND w.to_date IS NULL AND w.deleted_at IS NULL) DESC,
                 o.created_at DESC
        LIMIT 1`
    )
    .get(key, account) as { id: string; code: string } | undefined;
  if (like === undefined && (!isVehicle || /\d/u.test(typed))) return;
  throw serviceError(
    "INVALID",
    like === undefined
      ? world.texts.codeWithoutDigit.replace("{typed}", code)
      : world.texts.codePartOf
          .replace("{code}", shownCode(world, like.id, like.code))
          .replace("{typed}", code),
    { details: { reason: "partOfCode", accept: PART_OF_CODE } }
  );
};

/** Registers the object typed and, unless it is on record, its owner; both ids. */
const registerObject = (
  world: ServiceWorld,
  call: Call,
  typed: TypedObject,
  accept: readonly string[]
): { readonly object: string; readonly account: string } => {
  const { code, isVehicle, make, model, type, name, owner } = typed;
  if (owner.account === undefined && owner.name === "" && owner.phone === "")
    throw serviceError("INVALID", world.texts.ownerRequired, {
      fields: [{ field: "owner", message: world.texts.ownerRequired }],
      details: { reason: "ownerRequired" },
    });
  const account = typedCustomer(world, call, owner, accept);
  askHalfCode(world, typed, account, accept);
  if (isVehicle)
    return {
      account,
      object: call<{ object: string }>("vehicle.profile:save", {
        plate: code,
        ...(make === "" ? {} : { make }),
        ...(model === "" ? {} : { model }),
        owner: account,
      }).object,
    };
  return {
    account,
    object: call<{ id: string }>("asset.object:save", {
      type,
      code,
      ...(name === "" ? {} : { name }),
      status: "active",
      owner: account,
    }).id,
  };
};

/** Whether a person typed beside a registered object is its owner from now on. */
const NEW_OWNER = "new_owner";
const KEEP_OWNER = "keep_owner";

/** A name as it is compared: "ali  can" is "Ali Can". */
const folded = (name: string): string =>
  name.trim().replace(/\s+/g, " ").toLocaleUpperCase("tr-TR");

/**
 * An object on record taken in with what was typed beside it: whose it is, and the job's customer.
 * Its owner stays unless the user says it changed; their phone too. What was corrected of the
 * object itself is written on its card.
 */
const takeObject = (
  world: ServiceWorld,
  call: Call,
  objectId: string,
  typed: TypedObject | undefined,
  accept: readonly string[]
): { readonly object: string; readonly account: string | null } => {
  const { asset, party } = world.services;
  const card = objectCard(world, objectId);
  if (card === null) return notFound(world, "object", "objectNotFound");
  const now = asset.ownership.current(objectId).owner?.party.id ?? null;
  if (typed === undefined) return { object: objectId, account: now };
  const { owner } = typed;
  const holder = now === null ? null : party.accounts.get(now);
  const row =
    holder === null
      ? null
      : call<{ name: string; phone: string | null }>(
          "party.account:get",
          holder.id
        );
  const isOwner =
    row !== null &&
    (owner.account === undefined
      ? folded(owner.name) === folded(row.name) ||
        (owner.name === "" &&
          (owner.phone === "" || isPhoneOf(owner.phone, row.phone)))
      : owner.account === now);
  let account = now;
  if (row !== null && isOwner) {
    writePhone(world, call, now as string, owner.phone, accept);
  } else if (
    owner.account !== undefined ||
    owner.name !== "" ||
    owner.phone !== ""
  ) {
    account = typedCustomer(world, call, owner, accept);
    if (
      account !== now &&
      (row === null ||
        answered(
          accept,
          world.texts.ownerChanged
            .replace("{code}", card.code)
            .replace("{owner}", row.name)
            .replace(
              "{name}",
              (party.accounts.get(account) as { name: string }).name
            ),
          "ownerChanged",
          NEW_OWNER,
          KEEP_OWNER
        ))
    )
      ownerSetter(world)(objectId, account);
  }
  const vehicle = world.services.vehicles.byObject(objectId as never);
  const said = (value: string, old: string): boolean =>
    value !== "" && value !== old;
  if (vehicle !== null) {
    if (said(typed.make, vehicle.make) || said(typed.model, vehicle.model))
      call("vehicle.profile:save", {
        id: vehicle.id,
        version: vehicle.version,
        ...(said(typed.make, vehicle.make) ? { make: typed.make } : {}),
        ...(said(typed.model, vehicle.model) ? { model: typed.model } : {}),
      });
  } else {
    const object = asset.objects.get(objectId as never) as {
      version: number;
      name: string;
    };
    if (said(typed.name, object.name))
      call("asset.object:save", {
        id: objectId,
        version: object.version,
        name: typed.name,
      });
  }
  return { object: objectId, account };
};

export { registerObject, takeObject, TYPED_OBJECT };
