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
 * first address, else the one on their card; empty when none is on record. The day's jobs and the delivery slip read it.
 */
const jobAddress = (
  world: ServiceWorld,
  { locationId, originType, originId, account }: JobPlace
): string => {
  const { db } = world.engine.context;
  type Place = {
    readonly address: string;
    readonly district: string;
    readonly city: string;
  };
  const said = (row: Place): string =>
    [row.address, [row.district, row.city].filter(Boolean).join("/")]
      .filter((part) => part !== "")
      .join(", ");
  const location = (id: string): string =>
    said(
      db
        .prepare(
          "SELECT address, district, city FROM party_contact_address WHERE id = ?"
        )
        .get(id) as Place
    );
  if (locationId !== null) return location(locationId);
  if (originType === "service.request" && originId !== null) {
    const told = (
      db
        .prepare("SELECT address FROM service_request WHERE id = ?")
        .get(originId) as { address: string } | undefined
    )?.address;
    if (told !== undefined && told !== "") return told;
  }
  const first = db
    .prepare(
      `SELECT d.id AS id FROM party_contact_address d JOIN party_account a ON a.contact_id = d.contact_id
        WHERE a.id = ? AND d.deleted_at IS NULL ORDER BY d.created_at, d.id LIMIT 1`
    )
    .get(account) as { id: string } | undefined;
  if (first !== undefined) return location(first.id);
  return said(
    db
      .prepare(
        `SELECT c.address AS address, c.district AS district, c.city AS city
           FROM party_account a JOIN party_contact c ON c.id = a.contact_id WHERE a.id = ?`
      )
      .get(account) as Place
  );
};

export { jobAddress };
