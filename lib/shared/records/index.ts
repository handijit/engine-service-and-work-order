import type { RecordDefinition } from "@handijitcom/engine-kit";

import { ASSET_OBJECT, ASSET_PLAN, ASSET_TYPE } from "./asset";
import { BRAND, FAULT_CODE, PRODUCT } from "./catalog";
import { FORM_TEMPLATE } from "./forms";
import { ACCOUNT, CONTACT_PERSON, LOCATION } from "./party";
import { VEHICLE } from "./vehicle";

/**
 * A record's channels are `<module>-<record>:<action>` (`party-account:save`).
 *
 * TODO(owner): ORTAK section 10 names a record's channel `modül.kayıt` (`party.account:save`);
 * engine-kit 1.1 takes a channel base of lower-case letters, digits and `-` only, so the dot is a
 * hyphen here (package gap). The hand-written operations keep section 5.2's dotted names.
 */
/** Every record of the engine built so far, in the order the settings list them. */
const SERVICE_RECORDS: readonly RecordDefinition[] = Object.freeze([
  ACCOUNT,
  LOCATION,
  CONTACT_PERSON,
  PRODUCT,
  BRAND,
  FAULT_CODE,
  ASSET_TYPE,
  ASSET_OBJECT,
  ASSET_PLAN,
  VEHICLE,
  FORM_TEMPLATE,
] as unknown as readonly RecordDefinition[]);

/** A record of the engine by its id (`account`), or undefined. */
const serviceRecord = (id: string): RecordDefinition | undefined =>
  SERVICE_RECORDS.find((record) => record.id === id);

export { serviceRecord, SERVICE_RECORDS };
