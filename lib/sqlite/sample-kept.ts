import type { TableRegistry } from "@handijitcom/data";
import { markSample } from "@handijitcom/data/sqlite";

import type { ServiceWorld } from "./world";

/** The classes whose rows are worked out from others: they hold on to nothing. */
const WORKED_OUT: ReadonlySet<string> = new Set(["auxiliary", "derived"]);

/**
 * What the program writes about a record by itself (a reminder, a maintenance plan, a step's
 * trace, the day a job ended): it keeps no sample record, and goes with the one it is about.
 */
const FOLLOWERS: readonly string[] = [
  "asset_plan_rule",
  "asset_plan_completion",
  "communication_interaction",
  "reminder_decision",
  "reminder_manual",
  "reminder_task",
  "service_job_finish",
  "service_job_finish_line",
  "service_planned_load",
  "service_recall",
  "service_request_priority",
  "service_resource_capacity",
  "workflow_transition",
];

/** The rows a record is whole with, by the column naming it: they stay when it stays. */
const PARTS: readonly (readonly [table: string, column: string])[] = [
  ["asset_meter_reading", "object_id"],
  ["asset_ownership", "object_id"],
  ["asset_plan_completion", "object_id"],
  ["asset_plan_rule", "object_id"],
  ["vehicle_profile", "object_id"],
  ["commercialdocument_event", "document_id"],
  ["commercialdocument_line", "document_id"],
  ["commercialdocument_tax", "document_id"],
  ["contract_revision", "contract_id"],
  ["contract_scope_line", "contract_id"],
  ["party_account", "contact_id"],
  ["party_contact_address", "contact_id"],
  ["party_contact_person", "contact_id"],
  ["product_barcode", "variant_id"],
  ["product_price_list_line", "product_id"],
  ["product_product_code", "product_id"],
  ["product_product_unit", "product_id"],
  ["product_supplier_item", "variant_id"],
  ["product_variant", "product_id"],
  ["safekeeping_custody", "item_id"],
  ["safekeeping_period", "item_id"],
  ["scheduling_allocation", "owner_id"],
  ["service_invoice_payer", "document_id"],
  ["service_job_finish", "work_order_id"],
  ["service_job_finish_line", "finish_id"],
  ["service_object_warranty", "object_id"],
  ["service_planned_load", "resource_id"],
  ["service_resource_capacity", "resource_id"],
  ["service_work_order_fault", "work_order_id"],
  ["service_work_order_field", "work_order_id"],
  ["stock_movement", "variant_id"],
  ["workflow_transition", "subject_id"],
  ["workorder_coverage", "work_order_id"],
  ["workorder_line", "work_order_id"],
];

/**
 * Settles what leaves with the sample. A sample record the company's own row leans on (the
 * customer it opened a job for, the vehicle, the part it used, the till day its money is in)
 * stays with its parts and with what it stands on in turn; what the program itself wrote about a
 * record that goes, goes too. Many links are kept without a foreign key (a work order's vehicle,
 * a line's part): ids are unique over the file, so a link is any `…_id` that names a sample row.
 */
const settleSample = (world: ServiceWorld, registry: TableRegistry): void => {
  const { data } = world.engine.context;
  const { db } = world.engine;
  const tables = registry
    .list()
    .filter(({ key }) => key.length === 1)
    .map(({ class: kind, key, name }) => ({
      name,
      key: key[0] as string,
      isHolder: !WORKED_OUT.has(kind) && !FOLLOWERS.includes(name),
      links: db
        .all<{ name: string }>(
          `SELECT name FROM pragma_table_info(?)
            WHERE name LIKE '%\\_id' ESCAPE '\\'
           UNION SELECT "from" FROM pragma_foreign_key_list(?)`,
          name,
          name
        )
        .map((column) => column.name)
        // A stock movement tells where it came from; the part's stock stands without that paper.
        .filter(
          (column) => name !== "stock_movement" || !column.startsWith("source")
        ),
    }));
  const keyOf = new Map(tables.map(({ key, name }) => [name, key]));
  const marked = (table: string, id: string): string =>
    `EXISTS (SELECT 1 FROM data_sample s WHERE s.table_name = '${table}' AND s.row_id = ${id})`;

  const releases = [
    ...tables
      .filter(({ isHolder }) => isHolder)
      .flatMap(({ key, links, name }) =>
        links.map(
          (link) => `DELETE FROM data_sample WHERE row_id IN (
            SELECT c."${link}" FROM "${name}" c
             WHERE c."${link}" IS NOT NULL AND NOT ${marked(name, `c."${key}"`)})`
        )
      ),
    ...PARTS.filter(([part]) => keyOf.has(part)).map(
      ([part, link]) => `DELETE FROM data_sample WHERE table_name = '${part}'
        AND row_id IN (SELECT c."${keyOf.get(part) as string}" FROM "${part}" c
          WHERE c."${link}" IS NOT NULL
            AND c."${link}" NOT IN (SELECT row_id FROM data_sample))`
    ),
  ].map((sql) => db.prepare(sql));
  while (
    releases.reduce((sum, release) => sum + Number(release.run().changes), 0) >
    0
  );

  const followers = tables.filter(({ name }) => FOLLOWERS.includes(name));
  const follow = (): number =>
    followers.reduce((sum, { key, links, name }) => {
      const rows = db.all<{ id: string }>(
        `SELECT c."${key}" AS id FROM "${name}" c
          WHERE NOT ${marked(name, `c."${key}"`)} AND (${links
            .map((link) => `c."${link}" IN (SELECT row_id FROM data_sample)`)
            .join(" OR ")})`
      );
      if (rows.length > 0)
        markSample(
          data,
          name,
          rows.map((row) => row.id)
        );
      return sum + rows.length;
    }, 0);
  while (follow() > 0);
};

export { settleSample };
