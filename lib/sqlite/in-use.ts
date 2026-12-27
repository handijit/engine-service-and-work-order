import { serviceError } from "@handijitcom/engine-service-and-work-order";

import type { ServiceWorld } from "./world";

type Holder = readonly [
  table: string,
  column: string,
  /** What the row is a part of: a deleted draft or job can leave its rows, which hold nothing. */
  parent?: readonly [column: string, table: string],
];

const OF_JOB = ["work_order_id", "workorder_work_order"] as const;
const OF_DOCUMENT = ["document_id", "commercialdocument_document"] as const;

/** The company's own rows that name a record: while one is live, the record stays. */
const HOLDERS = {
  account: [
    ["workorder_work_order", "customer_account_id"],
    ["workorder_coverage", "payer_account_id", OF_JOB],
    ["service_request", "account_id"],
    ["service_external_job", "vendor_account_id", OF_JOB],
    [
      "service_part_wait",
      "supplier_account_id",
      ["work_order_line_id", "workorder_line"],
    ],
    ["service_invoice_payer", "account_id", OF_DOCUMENT],
    ["commercialdocument_document", "account_id"],
    ["contract_contract", "account_id"],
    ["safekeeping_item", "account_id"],
    ["scheduling_appointment", "account_id"],
  ],
  object: [
    ["workorder_work_order", "object_id"],
    ["service_request", "object_id"],
    ["contract_scope_line", "subject_id", ["contract_id", "contract_contract"]],
    ["safekeeping_item", "asset_id"],
    ["scheduling_appointment", "subject_id"],
    ["dynamicform_response", "owner_id"],
  ],
  part: [
    ["workorder_line", "item_id", OF_JOB],
    ["commercialdocument_line", "item_id", OF_DOCUMENT],
  ],
} as const satisfies Record<string, readonly Holder[]>;

/**
 * Refuses a removal of a record that jobs, calls, quotes, orders or contracts still name: their
 * pages would open without it. An import taken back leaves such a row and says why.
 */
const refuseInUse = (
  world: ServiceWorld,
  kind: keyof typeof HOLDERS,
  ids: readonly string[]
): void => {
  const { db } = world.engine.context;
  const named = JSON.stringify(ids);
  const isHeld =
    (HOLDERS[kind] as readonly Holder[]).some(
      ([table, column, parent]) =>
        db
          .prepare(
            `SELECT 1 FROM ${table} h WHERE h.deleted_at IS NULL
              AND h.${column} IN (SELECT value FROM json_each(?)) ${
                parent === undefined
                  ? ""
                  : `AND EXISTS (SELECT 1 FROM ${parent[1]} p
                      WHERE p.id = h.${parent[0]} AND p.deleted_at IS NULL)`
              } LIMIT 1`
          )
          .get(named) !== undefined
    ) ||
    // A customer's vehicle or device is on their page.
    (kind === "account" &&
      db
        .prepare(
          `SELECT 1 FROM asset_ownership s JOIN asset_object o ON o.id = s.object_id
            WHERE s.deleted_at IS NULL AND s.to_date IS NULL AND o.deleted_at IS NULL
              AND s.party_id IN (SELECT value FROM json_each(?)) LIMIT 1`
        )
        .get(named) !== undefined);
  if (isHeld)
    throw serviceError("CONFLICT", world.texts.recordInUse, {
      details: { reason: "recordInUse" },
    });
};

export { refuseInUse };
