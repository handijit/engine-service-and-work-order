import type { RecordDefinition } from "@handijitcom/engine-kit";

import { ASSET_OBJECT, ASSET_PLAN, ASSET_TYPE } from "./asset";
import { BRAND, FAULT_CODE, PRODUCT } from "./catalog";
import { FORM_TEMPLATE } from "./forms";
import { ACCOUNT, CONTACT_PERSON, LOCATION } from "./party";
import { VEHICLE } from "./vehicle";

/**
 * Every record of the engine built so far, in the order the settings list them. A record's
 * channels are `<module>.<record>:<action>` (ORTAK section 10, `party.account:save`); a record
 * part of two words is joined by `-` (`party.contact-person`), the channel base taking lower-case
 * letters, digits and `-` only.
 */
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
