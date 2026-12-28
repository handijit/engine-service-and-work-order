import type { TableRegistry } from "@handijitcom/data";
import type {
  RemovalReading,
  RemovalScope,
  RemoveRecordOptions,
} from "@handijitcom/engine-kit/sqlite";
import {
  inClause,
  readRemoval,
  removeRecord,
} from "@handijitcom/engine-kit/sqlite";
import { OPEN_STATUSES } from "@handijitcom/domain-safekeeping";
import { z } from "zod";

import { shownCode } from "../object-card";
import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import { notFound } from "../world";
import type { ServiceWorld } from "../world";

/** What `records.removal.read` answers: engine-kit's reading and the contracts still running. */
type ServiceRemoval = RemovalReading & {
  readonly runningContracts: number;
  /** The ids of `accounts` that are tills: their money is in a drawer somebody counts. */
  readonly tills: readonly string[];
  /** The bin of each set that holds the removal, by the set's id; one not on a shelf has none. */
  readonly bins: Readonly<Record<string, string>>;
};

/**
 * The engine's own rows a removed customer or vehicle is whole with, by the column naming it; the
 * shared packages' are known to engine-kit.
 */
const OWN_TABLES: Pick<
  RemoveRecordOptions,
  "parts" | "customer" | "loose" | "roles"
> = {
  parts: [
    ["service_request", "object_id"],
    ["service_request", "converted_id"],
    ["service_request_priority", "request_id"],
    ["service_part_wait", "work_order_line_id"],
    ["service_external_job", "work_order_id"],
    ["service_brand_claim", "work_order_id"],
    ["service_complaint", "work_order_id"],
    ["service_stage_work", "work_order_id"],
    ["service_recall", "object_id"],
    ["service_recall", "work_order_id"],
    ["service_work_order_vat", "work_order_id"],
    ["service_work_order_discount", "work_order_id"],
    ["service_work_order_amount", "work_order_id"],
    ["service_work_order_fault", "work_order_id"],
    ["service_work_order_field", "work_order_id"],
    ["service_package_use", "work_order_id"],
    ["service_job_finish", "work_order_id"],
    ["service_job_finish_line", "finish_id"],
    ["service_past_job", "work_order_id"],
    ["service_past_job", "request_id"],
    ["service_past_job", "item_id"],
    ["service_invoice_payer", "document_id"],
    ["service_object_warranty", "object_id"],
  ],
  customer: [
    ["service_request", "account_id"],
    ["service_request", "contact_id"],
    ["service_recall", "account_id"],
    ["service_complaint", "account_id"],
    ["service_invoice_payer", "account_id"],
    ["service_job_finish", "account_id"],
  ],
  loose: ["service_recall.source_id"],
  roles: [
    { role: "brand", column: ["service_brand", "account_id"] },
    { role: "vendor", column: ["service_external_job", "vendor_account_id"] },
    {
      role: "supplier",
      column: ["service_part_wait", "supplier_account_id"],
    },
  ],
};

/** Whose removal is asked, by the id the pages know it by. */
const subject = z.object({
  type: z.enum(["account", "object"]),
  id: z.string().min(1),
});

/**
 * Deleting a customer, or a vehicle or device, with everything of theirs (ORTAK §7): what would go is
 * read first (`records.removal.read`), and `records.removal.run` takes exactly that, for good. The
 * page takes a backup in between. What the shop still keeps for them (a set of tyres on the shelf)
 * holds the removal.
 */
const removalOperations = (
  world: ServiceWorld,
  registry: TableRegistry
): ModuleOps => {
  const { db, undo } = world.engine;
  const { data } = world.engine.context;
  /** The live rows a removal takes of a table that `where` names. */
  const rowsOf = (
    ids: readonly string[],
    table: string,
    name: string,
    where: string
  ) => {
    const { sql, params } = inClause("t.id", ids);
    return ids.length === 0
      ? []
      : db.all<{ id: string; name: string }>(
          `SELECT t.id, ${name} AS name FROM ${table} t
            WHERE t.deleted_at IS NULL AND ${where} AND ${sql}`,
          ...params
        );
  };
  const optionsWith = (seen: (scope: RemovalScope) => void) => ({
    ...OWN_TABLES,
    data,
    registry,
    // A set still on the shelf is somebody's property: handed back first.
    blockers: (scope: RemovalScope) => {
      seen(scope);
      return rowsOf(
        scope.idsOf("safekeeping_item"),
        "safekeeping_item",
        "t.label_code",
        `EXISTS (SELECT 1 FROM safekeeping_position p WHERE p.item_id = t.id
           AND p.status IN (${OPEN_STATUSES.map((status) => `'${status}'`).join(", ")}))`
      ).map(({ id, name }) => ({
        reason: "kept",
        table: "safekeeping_item",
        id,
        number: name,
      }));
    },
  });
  /** A customer is named by the account every page knows it by. */
  const subjectOf = ({ type, id }: z.output<typeof subject>) => {
    if (type === "object") return { type, id };
    const account = db.all<{ contact: string }>(
      "SELECT contact_id AS contact FROM party_account WHERE id = ? AND deleted_at IS NULL",
      id
    )[0];
    return account === undefined
      ? null
      : { type: "contact" as const, id: account.contact };
  };
  const read = (asked: z.output<typeof subject>): ServiceRemoval => {
    let runningContracts = 0;
    const named = subjectOf(asked);
    const reading =
      named === null
        ? null
        : readRemoval(
            optionsWith(({ idsOf }) => {
              runningContracts = rowsOf(
                idsOf("contract_contract"),
                "contract_contract",
                "t.id",
                `t.status = 'active' AND t.ends_on >= '${world.today()}'`
              ).length;
            }),
            named
          );
    return reading === null
      ? notFound(
          world,
          "id",
          asked.type === "object" ? "objectNotFound" : "accountNotFound"
        )
      : {
          ...reading,
          // A vehicle by its plate as every page writes it ("34 ABC 123").
          name:
            asked.type === "object"
              ? shownCode(world, asked.id, reading.name)
              : reading.name,
          objects: reading.objects.map((object) => ({
            ...object,
            name: shownCode(world, object.id, object.name),
          })),
          stays: reading.stays.map((stay) =>
            stay.reason === "otherWork"
              ? { ...stay, name: shownCode(world, stay.id, stay.name) }
              : stay
          ),
          runningContracts,
          tills: rowsOf(
            reading.accounts.map((account) => account.id),
            "treasury_account",
            "t.id",
            "t.kind = 'cash'"
          ).map((till) => till.id),
          bins: Object.fromEntries(
            db
              .all<{ id: string; bin: string }>(
                `SELECT p.item_id AS id, l.code AS bin FROM safekeeping_position p
                   JOIN stock_location l ON l.id = p.bin_location_id
                  WHERE p.item_id IN (SELECT value FROM json_each(?))`,
                JSON.stringify(reading.blockers.map(({ id }) => String(id)))
              )
              .map(({ id, bin }) => [id, bin])
          ),
        };
  };
  return operationTable(world, "party", {
    "records.removal.read": operation({ input: subject, run: read }),
    // One transaction of its own, which no undo takes back.
    "records.removal.run": operation({
      input: subject.extend({ token: z.string().min(1) }),
      run: ({ token, ...asked }) => {
        const { name } = read(asked);
        removeRecord(
          {
            ...optionsWith(() => undefined),
            undo,
            removeMoney: (input) => {
              world.services.treasury.removePartyMoney(input as never);
            },
            removeLedger: (input) => {
              world.services.party.removeLedger(input as never);
            },
            // The parts set aside for the work that went are free again; what was used stays used.
            afterRemove: ({ rowIds }) => {
              if (rowIds("stock_reservation").length > 0)
                world.services.stock.rebuild();
            },
          },
          { ...(subjectOf(asked) as { type: "object"; id: string }), token }
        );
        return { name };
      },
    }),
  });
};

export type { ServiceRemoval };
export { removalOperations };
