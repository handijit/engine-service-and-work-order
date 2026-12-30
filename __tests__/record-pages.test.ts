// A page whose read is refused never opens: the data process answers each read a record's page and
// its dialogs wait for, over the sample, and again once everything that can be cancelled, closed or
// taken back is.
import { randomUUID } from "node:crypto";

import {
  SERVICE_OPERATIONS,
  SERVICE_RECORDS,
} from "@handijitcom/engine-service-and-work-order";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { expect, test } from "vitest";

import { save, SLOW, valueOf, writer } from "./support/world";

const NOW = "2026-12-14T09:00:00.000Z";
const TODAY = NOW.slice(0, 10);
const REASON = "Yanlış yazıldı";

/** The live rows of a table, deleted ones left out. */
const DOCUMENTS = (type: string): string =>
  `commercialdocument_document WHERE type = '${type}' AND deleted_at IS NULL`;
const JOBS = "workorder_work_order WHERE deleted_at IS NULL";
const OBJECTS = "asset_object WHERE deleted_at IS NULL";
const ACCOUNTS = "party_account WHERE deleted_at IS NULL";
const PARTS = "product_product WHERE kind = 'stock' AND deleted_at IS NULL";
const STAFF = "employee_staff WHERE deleted_at IS NULL";
const CALLS = "service_request WHERE deleted_at IS NULL";
const CONTRACTS = "contract_contract WHERE deleted_at IS NULL";
const SETS = "safekeeping_item WHERE deleted_at IS NULL";

type Read = readonly [
  rows: string,
  channel: string,
  input: (id: string) => unknown,
];
const by =
  (key: string, more: object = {}) =>
  (id: string): unknown => ({ [key]: id, ...more });
const bare = (id: string): unknown => id;
/** What the page of a record and its dialogs read, with the name the record is asked by. */
const PAGES: readonly Read[] = [
  [JOBS, "workorder.work-order:get", bare],
  [JOBS, "workorder.head", by("id")],
  [JOBS, "workorder.timeline", by("id")],
  [JOBS, "workorder.delivery", by("workOrder")],
  [JOBS, "workorder.line.list", by("workOrder")],
  [JOBS, "workorder.fields.get", by("workOrder")],
  [JOBS, "workorder.fault.get", by("workOrder")],
  [JOBS, "workorder.serviceHours", by("workOrder")],
  [JOBS, "workorder.external.list", by("workOrder", { tab: "sent" })],
  [JOBS, "field.papers", by("workOrder")],
  [JOBS, "forms.measurement.ofWorkOrder", by("workOrder")],
  [JOBS, "billing.proforma.list", by("workOrder")],
  [JOBS, "billing.invoice.payers", by("workOrder")],
  [JOBS, "planning.suggestResource", by("workOrder")],
  [
    JOBS,
    "attachments.compare",
    (id) => ({ entity: { type: "workorder.work_order", id } }),
  ],
  [ACCOUNTS, "party.account:get", bare],
  [ACCOUNTS, "workorder.view.objects", by("owner")],
  [ACCOUNTS, "billing.account.state", by("account")],
  [
    ACCOUNTS,
    "billing.statement",
    by("account", { from: "2026-01-01", to: TODAY }),
  ],
  [OBJECTS, "workorder.view.objects", by("id")],
  [ACCOUNTS, "records.removal.read", by("id", { type: "account" })],
  [OBJECTS, "records.removal.read", by("id", { type: "object" })],
  [OBJECTS, "asset.device.get", by("id")],
  [OBJECTS, "maintenance.interval.get", by("object")],
  [OBJECTS, "forms.measurement.ofObject", by("object")],
  [OBJECTS, "warranty.supportPeriod.check", by("object")],
  [PARTS, "parts.part.view", by("product")],
  [PARTS, "parts.part.movements", by("product")],
  [STAFF, "personnel.person", by("staff", { month: TODAY.slice(0, 7) })],
  [STAFF, "personnel.ledger", by("staff", { month: TODAY.slice(0, 7) })],
  [STAFF, "personnel.commission", by("staff")],
  [CALLS, "request.get", by("id")],
  [CALLS, "request.priority.explain", by("id")],
  [CONTRACTS, "contract.get", by("id")],
  [SETS, "safekeeping.view.get", by("id")],
  [SETS, "safekeeping.bins.free", by("item")],
  [DOCUMENTS("quote"), "sales.quote.get", by("id")],
  // A quote given again is compared with the one before it.
  [
    `${DOCUMENTS("quote")} AND revision_of IS NOT NULL`,
    "sales.quote.compare",
    by("id"),
  ],
  [DOCUMENTS("purchase_order"), "parts.purchase-order:get", bare],
  [DOCUMENTS("purchase_order"), "parts.purchaseOrder.lines", by("id")],
  [DOCUMENTS("sales_invoice"), "billing.invoice:get", bare],
  [DOCUMENTS("sales_invoice"), "billing.invoice.lines", by("invoice")],
  [PARTS, "catalog.product:get", bare],
  [STAFF, "staff.employee:get", bare],
];

test(
  "the reads of a record's page are answered whatever became of the record",
  () => {
    const world = createTestWorld({ now: () => Date.parse(NOW) });
    const call = <T>(channel: string, input?: unknown): T =>
      valueOf<T>(world.call(channel, input));
    const ids = (rows: string): string[] =>
      world.read<{ id: string }>(`SELECT id FROM ${rows}`).map(({ id }) => id);
    const versionOf = (table: string, id: string): number =>
      world.read<{ version: number }>(
        `SELECT version FROM ${table} WHERE id = '${id}'`
      )[0]?.version as number;
    /** Whether it is done; one that may not end so is left as it is. */
    const isDone = (channel: string, input: unknown): boolean => {
      try {
        return (world.call(channel, input) as { ok?: boolean }).ok !== false;
      } catch {
        return false;
      }
    };
    const refused = (): string[] => [
      ...LISTS.filter((channel) => !isDone(channel, {})),
      ...PAGES.flatMap(([rows, channel, input]) => {
        const asked = ids(rows);
        const failed = asked.filter((id) => !isDone(channel, input(id)));
        return failed.length === 0
          ? []
          : [`${channel} ${String(failed.length)}/${String(asked.length)}`];
      }),
    ];

    call("sample.load");
    const [type] = world.read<{ id: string; code: string }>(
      "SELECT id, code FROM workorder_type WHERE deleted_at IS NULL ORDER BY code LIMIT 1"
    );
    call("core.settings.save", {
      key: "maintenance.workTypes",
      value: [type?.code],
    });
    const [product] = ids(PARTS);
    // What the sample has not: calls, contracts, quotes, jobs with a proforma and sent out.
    const owners = world.read<{ account: string; object: string }>(
      `SELECT party_id AS account, MIN(object_id) AS object FROM asset_ownership
        WHERE deleted_at IS NULL AND to_date IS NULL AND role = 'owner'
        GROUP BY party_id ORDER BY party_id LIMIT 4`
    );
    for (const { account, object } of owners) {
      call("request.create", {
        name: "Arayan",
        phone: "0532 000 00 01",
        accept: ["keep_phone"],
        account,
        object,
        description: "Ses yapıyor",
      });
      const contract = call<{ id: string }>("contract.save", {
        account,
        kind: "maintenance",
        startsOn: "2026-12-01",
        endsOn: "2027-11-30",
        amount: 100_000,
        paymentTerms: "monthly",
        objects: [object],
      }).id;
      const { version } = call<{ version: number }>("contract.get", {
        id: contract,
      });
      call("contract.activate", { id: contract, version });
      const quote = call<{ id: string }>("sales.quote.create", {
        account,
        subject: "Montaj",
      }).id;
      const read = (): { version: number; options: { key: string }[] } =>
        call("sales.quote.get", { id: quote });
      call("sales.quote.line.save", {
        id: quote,
        version: read().version,
        option: read().options[0]?.key,
        kind: "part",
        product,
        quantity: 1000,
        unitPrice: 5_000_000,
      });
      call("sales.quote.give", { id: quote, version: read().version });
      call("sales.quote.revise", { id: quote });
      const workOrder = save(world, "workorder.work-order", {
        type: type?.id,
        account,
        object,
      }).id;
      call("workorder.line.add", { workOrder, product, quantity: 10_000 });
      call("billing.proforma.fromWorkOrder", { workOrder });
      call("workorder.external.send", { workOrder, destination: "Usta" });
    }
    // One order still a draft, one come in part.
    const [supplier] = owners;
    const order = (): string =>
      call<string[]>("parts.purchaseOrder.draft", {
        items: [{ supplier: supplier?.account, product, quantity: 30_000 }],
      })[0] as string;
    order();
    const issued = order();
    const lines = (): {
      version: number;
      receipts: unknown[];
      lines: { id: string; received: number }[];
    } => call("parts.purchaseOrder.lines", { id: issued });
    call("parts.purchaseOrder.issue", {
      id: issued,
      version: lines().version,
    });
    call("parts.receive", {
      order: issued,
      lines: [{ line: lines().lines[0]?.id, quantity: 10_000 }],
    });
    /** The lists and reports that ask for nothing: answered now, answered ever after. */
    const LISTS = [
      ...Object.entries(SERVICE_OPERATIONS)
        .filter(([, { access }]) => access === "read")
        .map(([channel]) => channel),
      ...SERVICE_RECORDS.map(({ channel }) => `${channel}:list`),
    ].filter((channel) => isDone(channel, {}));
    expect(LISTS.length).toBeGreaterThan(60);
    expect(PAGES.filter(([rows]) => ids(rows).length === 0)).toEqual([]);
    expect(refused()).toEqual([]);

    const move = (id: string, transition: string): boolean =>
      isDone("workorder.transition", {
        id,
        version: versionOf("workorder_work_order", id),
        transition,
        reason: REASON,
        ...(transition === "cancel" ? { money: "kept" } : {}),
      });
    const file = writer(world);
    /** A final document cancelled, as domain-commercial-document keeps it. */
    const takenBack = (id: string): boolean =>
      file
        .prepare(
          `INSERT INTO commercialdocument_event (id, created_at, updated_at, document_id, kind, date)
            VALUES (?, ?, ?, ?, 'cancelled', ?)`
        )
        .run(randomUUID(), NOW, NOW, id, TODAY).changes === 1;
    const isSet = (table: string, set: string, id: string): boolean =>
      file.prepare(`UPDATE ${table} SET ${set} WHERE id = ?`).run(id)
        .changes === 1;
    const isGone = (table: string, id: string): boolean =>
      isSet(table, `deleted_at = '${NOW}'`, id);
    /** What cancels, closes or takes back the records of a table, one by one. */
    const ENDS: readonly (readonly [string, (id: string) => boolean])[] = [
      [
        CALLS,
        (id) =>
          isDone("request.markLost", {
            id,
            version: versionOf("service_request", id),
            reason: REASON,
          }),
      ],
      [
        CONTRACTS,
        (id) =>
          isDone("contract.terminate", {
            id,
            version: versionOf("contract_contract", id),
            reason: REASON,
          }),
      ],
      [
        DOCUMENTS("quote"),
        (id) =>
          isDone("sales.quote.decide", {
            id,
            decision: "rejected",
            reason: REASON,
          }),
      ],
      [
        SETS,
        (id) => isDone("safekeeping.release", { item: id, override: REASON }),
      ],
      [
        "treasury_movement WHERE deleted_at IS NULL",
        (id) => isDone("billing.payment.cancel", { payment: id }),
      ],
      [JOBS, (id) => move(id, "reopen")],
      [
        DOCUMENTS("sales_invoice"),
        (id) => isDone("billing.invoice.cancel", { invoice: id }),
      ],
      [JOBS, (id) => move(id, "cancel")],
      [
        STAFF,
        (id) =>
          isDone("staff.employee:save", {
            id,
            version: versionOf("employee_staff", id),
            active: false,
          }),
      ],
      // No screen of today does these; a file may have them.
      [PARTS, (id) => isSet("product_product", "status = 'passive'", id)],
      [DOCUMENTS("purchase_dispatch"), (id) => takenBack(id)],
      [DOCUMENTS("purchase_order"), (id) => takenBack(id)],
      [OBJECTS, (id) => isGone("asset_object", id)],
      [PARTS, (id) => isGone("product_product", id)],
      [ACCOUNTS, (id) => isGone("party_account", id)],
    ];
    for (const [rows, end] of ENDS) {
      expect(ids(rows).filter((id) => end(id)).length, rows).toBeGreaterThan(0);
      expect(refused(), rows).toEqual([]);
    }
    // What came with a receipt taken back did not come.
    expect(lines()).toMatchObject({ receipts: [], lines: [{ received: 0 }] });
    file.close();
    world.close();
  },
  8 * SLOW
);
