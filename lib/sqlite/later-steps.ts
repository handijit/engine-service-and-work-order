import {
  COMMON_COLUMNS_SQL,
  liveUniqueIndexSql,
} from "@handijitcom/data/sqlite";
import type { SqlConnection } from "@handijitcom/data/sqlite";

/** What a job's customer was let off ("İndirim yap"), one a job. */
const DISCOUNTS_SQL = `
CREATE TABLE service_work_order_discount (
  ${COMMON_COLUMNS_SQL},
  work_order_id TEXT NOT NULL REFERENCES workorder_work_order (id),
  rate INTEGER,
  amount INTEGER NOT NULL,
  settled INTEGER
);
${liveUniqueIndexSql("service_work_order_discount_order_idx", "service_work_order_discount", ["work_order_id"])};
`;

/** The steps after `toServices`, in their order; each only adds. */
const LATER_STEPS: readonly ((db: SqlConnection) => void)[] = [
  (db: SqlConnection): void => {
    db.exec(DISCOUNTS_SQL);
  },
];

export { LATER_STEPS };
