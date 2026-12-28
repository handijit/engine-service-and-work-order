import { serviceError } from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { objectCard } from "./object-card";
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

/** Registers the object typed and, unless it is on record, its owner; both ids. */
const registerObject = (
  world: ServiceWorld,
  call: Call,
  { code, isVehicle, make, model, type, name, owner }: TypedObject,
  accept: readonly string[]
): { readonly object: string; readonly account: string } => {
  if (owner.account === undefined && owner.name === "" && owner.phone === "")
    throw serviceError("INVALID", world.texts.ownerRequired, {
      fields: [{ field: "owner", message: world.texts.ownerRequired }],
      details: { reason: "ownerRequired" },
    });
  const account = typedCustomer(world, call, owner, accept);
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
  typed: Partial<TypedObject> | undefined,
  accept: readonly string[]
): { readonly object: string; readonly account: string | null } => {
  const { asset, party } = world.services;
  const card = objectCard(world, objectId);
  if (card === null) return notFound(world, "object", "objectNotFound");
  const now = asset.ownership.current(objectId).owner?.party.id ?? null;
  if (typed === undefined) return { object: objectId, account: now };
  const owner = typed.owner ?? { name: "", phone: "" };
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
  const said = (value: string | undefined, old: string): boolean =>
    value !== undefined && value !== "" && value !== old;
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
