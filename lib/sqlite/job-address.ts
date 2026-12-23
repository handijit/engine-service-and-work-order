import type { ServiceWorld } from "./world";

/** What a work order says of where it is done. */
type JobPlace = {
  readonly locationId: string | null;
  readonly originType: string | null;
  readonly originId: string | null;
  readonly account: string;
};

/**
 * A job's address, the customer's: its location, else what the caller said, else the customer's
 * first address; empty when none is on record. The day's jobs and the delivery slip read it.
 */
const jobAddress = (
  world: ServiceWorld,
  { locationId, originType, originId, account }: JobPlace
): string => {
  const { db } = world.engine.context;
  const location = (id: string): string => {
    const row = db
      .prepare(
        "SELECT address, district, city FROM party_contact_address WHERE id = ?"
      )
      .get(id) as { address: string; district: string; city: string };
    return [row.address, [row.district, row.city].filter(Boolean).join("/")]
      .filter((part) => part !== "")
      .join(", ");
  };
  if (locationId !== null) return location(locationId);
  if (originType === "service.request" && originId !== null) {
    const said = (
      db
        .prepare("SELECT address FROM service_request WHERE id = ?")
        .get(originId) as { address: string } | undefined
    )?.address;
    if (said !== undefined && said !== "") return said;
  }
  const first = db
    .prepare(
      `SELECT d.id AS id FROM party_contact_address d JOIN party_account a ON a.contact_id = d.contact_id
        WHERE a.id = ? AND d.deleted_at IS NULL ORDER BY d.created_at, d.id LIMIT 1`
    )
    .get(account) as { id: string } | undefined;
  return first === undefined ? "" : location(first.id);
};

export { jobAddress };
