import type { RecordDefinition } from "@handijitcom/engine-kit";

import { ASSET_OBJECT, ASSET_PLAN, ASSET_TYPE } from "./asset";
import { DOCUMENT_SERIES, INVOICE, TILL } from "./billing";
import { BRAND, FAULT_CODE, PRODUCT } from "./catalog";
import { FORM_TEMPLATE } from "./forms";
import { COMMISSION_RULE } from "./commission";
import { COMPLAINT } from "./feedback";
import { MESSAGE_TEMPLATE, MESSAGE_TRIGGER, TASK } from "./messaging";
import { ACCOUNT, CONTACT_PERSON, LOCATION, TAG } from "./party";
import { PART_WAIT, PURCHASE_ORDER } from "./parts";
import { APPOINTMENT, RESOURCE } from "./planning";
import { RECALL } from "./recall";
import { SAFEKEEPING_ITEM } from "./safekeeping";
import { EMPLOYEE, SKILL } from "./staff";
import { VEHICLE } from "./vehicle";
import { WORK_ORDER, WORK_ORDER_TYPE_RECORD } from "./workorder";

/**
 * Every record of the engine built so far, in the order the settings list them. A record's
 * channels are `<module>.<record>:<action>` (ORTAK section 10, `party.account:save`); a record
 * part of two words is joined by `-` (`party.contact-person`), the channel base taking lower-case
 * letters, digits and `-` only.
 */
const SERVICE_RECORDS: readonly RecordDefinition[] = Object.freeze([
  ACCOUNT,
  TAG,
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
  WORK_ORDER_TYPE_RECORD,
  WORK_ORDER,
  PART_WAIT,
  PURCHASE_ORDER,
  INVOICE,
  DOCUMENT_SERIES,
  TILL,
  MESSAGE_TEMPLATE,
  MESSAGE_TRIGGER,
  TASK,
  SKILL,
  EMPLOYEE,
  RESOURCE,
  APPOINTMENT,
  SAFEKEEPING_ITEM,
  RECALL,
  COMPLAINT,
  COMMISSION_RULE,
] as unknown as readonly RecordDefinition[]);

/** A record of the engine by its id (`account`), or undefined. */
const serviceRecord = (id: string): RecordDefinition | undefined =>
  SERVICE_RECORDS.find((record) => record.id === id);

export { serviceRecord, SERVICE_RECORDS };
