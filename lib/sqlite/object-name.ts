import { NO_OBJECT_CODE } from "@handijitcom/engine-service-and-work-order";

/**
 * What the object `o` is, in words: a vehicle by its make and model, anything else by its own name.
 * Every file has the vehicles' table; one without vehicles has no row in it.
 */
const OBJECT_NAME_SQL = `COALESCE((SELECT NULLIF(TRIM(v.make || ' ' || v.model), '')
    FROM vehicle_profile v WHERE v.object_id = o.id AND v.deleted_at IS NULL), o.name, '')`;

/**
 * What the object of a row is known by where one word tells it: its plate or number as it is
 * shown, a device without a number by its name. Null where the row has no object.
 */
const objectLeadSql = (alias: string): string => {
  const code = `service_object_code(${alias}.id, ${alias}.code)`;
  return `COALESCE(NULLIF(${code}, '${NO_OBJECT_CODE}'), NULLIF(${alias}.name, ''), ${code})`;
};

export { OBJECT_NAME_SQL, objectLeadSql };
