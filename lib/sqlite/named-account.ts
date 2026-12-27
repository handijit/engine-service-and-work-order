import type { ServiceWorld } from "./world";

/** The customer a record names; one deleted since is named by it all the same. */
const namedAccount = (
  world: ServiceWorld,
  id: string
): { id: string; name: string; phone: string | null } =>
  world.engine.context.db
    .prepare(
      `SELECT a.id AS id, c.name AS name, NULLIF(c.phone_e164, '') AS phone
         FROM party_account a JOIN party_contact c ON c.id = a.contact_id
        WHERE a.id = ?`
    )
    .get(id) as { id: string; name: string; phone: string | null };

export { namedAccount };
