import { createStore } from "@handijitcom/data/sqlite";

import { SERVICE_TABLE } from "./schema";
import type { ServiceWorld } from "./world";

/** The guarantee's last day of the object `o` of a query, when it is written on its card. */
const WARRANTY_ENDS_SQL = `(SELECT g.ends_on FROM service_object_warranty g
  WHERE g.object_id = o.id AND g.deleted_at IS NULL)`;

type ObjectWarranties = {
  readonly endsOn: (objectId: string) => string | null;
  /** Writes the day; null clears it, and the end is worked out from the installation day again. */
  readonly set: (objectId: string, endsOn: string | null) => void;
};

/** The day a device's guarantee ends, as its card says it (`service_object_warranty`). */
const objectWarranties = (world: ServiceWorld): ObjectWarranties => {
  const store = createStore<{
    id: string;
    version: number;
    object_id: string;
    ends_on: string;
  }>(world.engine.context.data, SERVICE_TABLE.service_object_warranty);
  const rowOf = (objectId: string) =>
    store.list({ where: "object_id = ?", params: [objectId] })[0];
  return {
    endsOn: (objectId) => rowOf(objectId)?.ends_on ?? null,
    set: (objectId, endsOn) => {
      const row = rowOf(objectId);
      if (row === undefined) {
        if (endsOn !== null)
          store.insert({ object_id: objectId, ends_on: endsOn });
      } else if (endsOn === null) store.remove(row.id, row.version);
      else if (endsOn !== row.ends_on)
        store.update(row.id, row.version, { ends_on: endsOn });
    },
  };
};

export { objectWarranties, WARRANTY_ENDS_SQL };
