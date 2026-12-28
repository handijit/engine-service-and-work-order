import { SERVICE_OUTPUTS } from "@handijitcom/engine-service-and-work-order";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { orderSetup } from "../support/parts";
import { deliver, save, setLabour, SLOW, valueOf } from "../support/world";

type Printed = { readonly output: string; readonly record: string };

/** What a printout says, its tags and its look taken out. */
const textOf = (
  world: TestWorld,
  { output, record }: Printed,
  layout?: string
): string =>
  valueOf<{ html: string }>(
    world.call("outputs.render", {
      output,
      record,
      ...(layout === undefined ? {} : { layout }),
    })
  )
    .html.replace(/<style[\s\S]*?<\/style>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|\s+/g, " ");

const layoutsOf = (output: string): readonly string[] =>
  SERVICE_OUTPUTS[output as keyof typeof SERVICE_OUTPUTS].layouts;

/** Printed for the firm itself, or a customer's account asked for as such. */
const NOT_OF_A_JOB = [
  "account-statement",
  "brand-claims",
  "call-list",
  "cash-close",
  "commission-statement",
  "label",
  "period-report",
  "purchase-order",
  "staff-statement",
];

/** The papers of each table's records in the sample. */
const PAPERS: Readonly<Record<string, readonly string[]>> = {
  "workorder_work_order WHERE status <> 'cancelled'": [
    "work-order",
    "intake-receipt",
    "delivery-receipt",
    "service-report",
    "comparison",
    "field-form",
    "installation-report",
  ],
  "commercialdocument_document WHERE type = 'sales_invoice'": ["invoice"],
  "commercialdocument_document WHERE type = 'proforma'": ["proforma"],
  "commercialdocument_document WHERE type = 'quote'": ["quote"],
  "treasury_movement WHERE account_id IS NOT NULL AND type = 'collection'": [
    "receipt",
  ],
  safekeeping_item: ["safekeeping-receipt"],
  service_external_job: ["external-dispatch"],
  "scheduling_resource WHERE kind = 'person'": ["day-list"],
};

describe("a customer's papers", () => {
  it("are all looked at here", () => {
    expect([...NOT_OF_A_JOB, ...Object.values(PAPERS).flat()].sort()).toEqual(
      Object.keys(SERVICE_OUTPUTS).sort()
    );
  });

  it(
    "never say what else the customer owes",
    () => {
      const world = createTestWorld({
        now: () => Date.parse("2026-12-14T09:00:00.000Z"),
      });
      try {
        valueOf(world.call("sample.load"));
        // An older debt of 77.777,77 TL on every customer.
        for (const { id } of world.read<{ id: string }>(
          "SELECT id FROM party_account WHERE deleted_at IS NULL"
        )) {
          const { version } = (
            world.call("party.account:get", id) as { row: { version: number } }
          ).row;
          save(world, "party.account", {
            id,
            version,
            opening_balance: 7_777_777,
          });
        }
        const [order] = world.read<{ id: string }>(
          "SELECT id FROM workorder_work_order WHERE status NOT IN ('closed', 'cancelled')"
        );
        valueOf(
          world.call("billing.proforma.fromWorkOrder", {
            workOrder: order?.id,
          })
        );
        const read: string[] = [];
        for (const [table, outputs] of Object.entries(PAPERS)) {
          const rows = world
            .read<{ id: string }>(`SELECT id FROM ${table}`)
            .slice(0, 6);
          for (const output of outputs)
            for (const { id } of rows)
              for (const layout of layoutsOf(output)) {
                const text = textOf(world, { output, record: id }, layout);
                read.push(output);
                expect(text, `${output} ${layout}`).not.toMatch(
                  /77\.777,77|önceki bor|toplam borc|güncel borc|bakiye/iu
                );
              }
        }
        expect([...new Set(read)].sort()).toEqual(
          Object.values(PAPERS).flat().sort()
        );
        // The statement is where it is said.
        const [owing] = world.read<{ id: string }>(
          "SELECT id FROM party_account WHERE deleted_at IS NULL LIMIT 1"
        );
        expect(
          textOf(world, {
            output: "account-statement",
            record: owing?.id as string,
          })
        ).toContain("77.777,77");
      } finally {
        world.close();
      }
    },
    SLOW * 3
  );
});

const NAME = "Motor indirme ve bindirme";
const SERVICE = "Balata değişimi";

/** An open job of a vehicle: a service of the list and a labour with its name. */
const namedJob = (world: TestWorld) => {
  const { type, account } = orderSetup(world);
  const staff = save(world, "staff.employee", { name: "Ali Usta" });
  const { object } = save(world, "vehicle.profile", {
    plate: "34 ORN 100",
    owner: account.id,
  }) as unknown as { object: string };
  const order = save(world, "workorder.work-order", {
    type: type.id,
    account: account.id,
    object,
  }).id;
  valueOf(
    world.call("workorder.line.addService", {
      workOrder: order,
      service: valueOf<string>(
        world.call("catalog.service.save", {
          name: SERVICE,
          price: 12_000_000,
          vatRate: 2000,
        })
      ),
    })
  );
  setLabour(world, order, {
    name: `  ${NAME} `,
    unitPrice: 4_500_000,
    employee: staff.id,
  });
  return { order, object, staff: staff.id };
};

describe("a labour's name", () => {
  it(
    "is on every paper of the job, on the vehicle's history and among the names offered",
    () => {
      const world = createTestWorld({
        now: () => Date.parse("2026-12-14T09:00:00.000Z"),
      });
      try {
        const { order, object } = namedJob(world);
        const [proforma] = valueOf<string[]>(
          world.call("billing.proforma.fromWorkOrder", { workOrder: order })
        );
        const { invoices } = deliver(world, order, { invoice: true });
        for (const [output, record] of [
          ["work-order", order],
          ["service-report", order],
          ["delivery-receipt", order],
          ["proforma", proforma as string],
          ["invoice", invoices[0] as string],
        ] as const)
          for (const layout of layoutsOf(output)) {
            const text = textOf(world, { output, record }, layout);
            for (const name of [NAME, SERVICE])
              expect(text, `${output} ${layout}`).toContain(name);
          }
        expect(
          valueOf<{ done: string }[]>(
            world.call("workorder.history", { object })
          )[0]?.done
        ).toBe(`${SERVICE}, ${NAME}`);
        expect(valueOf(world.call("workorder.labour.names"))).toEqual([NAME]);
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "is İşçilik again once emptied, and keeps a labour without an amount",
    () => {
      const world = createTestWorld();
      try {
        const { type, account } = orderSetup(world);
        const order = save(world, "workorder.work-order", {
          type: type.id,
          account: account.id,
        }).id;
        const lines = () =>
          world.read<{ description: string; unit_price: number }>(
            "SELECT description, unit_price FROM workorder_line WHERE deleted_at IS NULL"
          );
        setLabour(world, order, { name: NAME });
        expect(lines()).toEqual([{ description: NAME, unit_price: 0 }]);
        expect(
          textOf(world, { output: "work-order", record: order })
        ).toContain(NAME);
        // The amount alone leaves the name as it is.
        setLabour(world, order, { unitPrice: 1_000_000 });
        expect(lines()[0]?.description).toBe(NAME);
        setLabour(world, order, { name: " " });
        expect(lines()[0]?.description).toBe("İşçilik");
        setLabour(world, order, { unitPrice: 0 });
        expect(lines()).toEqual([]);
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
