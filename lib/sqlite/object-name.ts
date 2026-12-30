/**
 * What the object `o` is, in words: a vehicle by its make and model, anything else by its own name.
 * Every file has the vehicles' table; one without vehicles has no row in it.
 */
const OBJECT_NAME_SQL = `COALESCE((SELECT NULLIF(TRIM(v.make || ' ' || v.model), '')
    FROM vehicle_profile v WHERE v.object_id = o.id AND v.deleted_at IS NULL), o.name, '')`;

export { OBJECT_NAME_SQL };
