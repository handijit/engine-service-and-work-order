import { addDays } from "@handijitcom/date";
import { DEFAULT_PARTY_TYPE } from "@handijitcom/domain-asset";
import { serviceError } from "@handijitcom/engine-service-and-work-order";

import type { ServiceWorld } from "./world";

/**
 * Makes an account an object's owner from today: a new open row of the role, which closes the
 * previous owner's row on the day before (domain-asset's transfer), or today's row corrected; null ends the ownership
 * today. Nothing is written when the account already owns it.
 */
const ownerSetter =
  (world: ServiceWorld) =>
  (objectId: string, account: string | null): void => {
    const { asset, party } = world.services;
    const current = asset.ownership.current(objectId).owner;
    if ((current?.party.id ?? null) === account) return;
    if (account === null) {
      // No owner from today: the row ends yesterday, or goes when it began today.
      // (an owner there: the same null returned above)
      const owner = current as NonNullable<typeof current>;
      const today = world.today();
      if (owner.fromDate < today)
        asset.ownership.close(owner.id, owner.version, addDays(today, -1));
      else asset.ownership.remove(owner.id, owner.version);
      return;
    }
    const holder = party.accounts.get(account);
    if (holder === null)
      throw serviceError("NOT_FOUND", world.texts.notFound, {
        fields: [{ field: "owner", message: world.texts.notFound }],
        details: { reason: "accountNotFound" },
      });
    // An owner written today is corrected in their own row: two of one day would overlap.
    const isToday = current !== null && current.fromDate >= world.today();
    asset.ownership.save({
      ...(isToday
        ? { id: current.id, version: current.version }
        : { id: null }),
      objectId,
      role: "owner",
      party: { type: DEFAULT_PARTY_TYPE, id: account },
      partyName: holder.name,
      fromDate: world.today(),
    });
  };

export { ownerSetter };
