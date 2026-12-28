import { serviceError } from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { TYPED_CUSTOMER, typedCustomer } from "./typed-customer";
import type { Call } from "./typed-customer";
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

export { registerObject, TYPED_OBJECT };
