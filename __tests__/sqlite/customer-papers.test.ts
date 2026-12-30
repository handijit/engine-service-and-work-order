import { SERVICE_OUTPUTS } from "@handijitcom/engine-service-and-work-order";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { orderSetup } from "../support/parts";
import {
  deliver,
  rowOf,
  save,
  setLabour,
  SLOW,
  valueOf,
} from "../support/world";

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
      ...(output === "day-list" ? { params: { day: DAY } } : {}),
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
  "supplier-statement",
];

/** What an output of the firm's own is asked with. */
const DAY = "2026-12-14";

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
  "treasury_movement WHERE kind = 'collection' AND deleted_at IS NULL": [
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
        // What the sample has none of: a quote, a device sent out, kept goods handed back.
        const [customer] = world.read<{ id: string }>(
          "SELECT id FROM party_account WHERE deleted_at IS NULL"
        );
        const quote = valueOf<{ id: string }>(
          world.call("sales.quote.create", {
            account: customer?.id,
            subject: "Bakım",
          })
        ).id;
        valueOf(
          world.call("sales.quote.line.save", {
            id: quote,
            version: valueOf<{ version: number }>(
              world.call("sales.quote.get", { id: quote })
            ).version,
            option: "s1",
            kind: "labour",
            quantity: 10_000,
            description: "Bakım",
            unitPrice: 1_000_000,
          })
        );
        valueOf(
          world.call("sales.quote.give", {
            id: quote,
            version: valueOf<{ version: number }>(
              world.call("sales.quote.get", { id: quote })
            ).version,
          })
        );
        valueOf(
          world.call("workorder.external.send", {
            workOrder: order?.id,
            destination: "Usta",
          })
        );
        const [stored] = world.read<{ id: string }>(
          "SELECT id FROM safekeeping_item WHERE deleted_at IS NULL"
        );
        valueOf(
          world.call("safekeeping.release", {
            item: stored?.id,
            override: "Etiketi yok",
          })
        );
        const released = new Set(
          world
            .read<{ id: string }>(
              "SELECT DISTINCT item_id AS id FROM safekeeping_custody WHERE kind = 'release'"
            )
            .map(({ id }) => id)
        );
        const read: string[] = [];
        for (const [table, outputs] of Object.entries(PAPERS)) {
          const rows = world
            .read<{ id: string }>(`SELECT id FROM ${table}`)
            // The first few, and one handed back among the kept goods.
            .filter(({ id }, index) => index < 6 || released.has(id))
            .slice(0, 12);
          for (const output of outputs)
            for (const { id } of rows)
              for (const layout of layoutsOf(output)) {
                // What was not handed back yet has no slip of it.
                if (layout.endsWith(":release") && !released.has(id)) continue;
                read.push(layout);
                const text = textOf(world, { output, record: id }, layout);
                expect(
                  fileOf(
                    world,
                    output,
                    id,
                    output === "day-list" ? { params: { day: DAY } } : {}
                  ).of,
                  output
                ).toBeTruthy();
                read.push(output);
                expect(text, `${output} ${layout}`).not.toMatch(
                  /77\.777,77|önceki bor|toplam borc|güncel borc|bakiye/iu
                );
              }
        }
        expect([...new Set(read)].sort()).toEqual(
          [
            ...new Set(
              Object.values(PAPERS)
                .flat()
                .flatMap((output) => [output, ...layoutsOf(output)])
            ),
          ].sort()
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

type FileName = { of?: string | null; document: string; detail?: string };
/** What the file of an output is called. */
const fileOf = (
  world: TestWorld,
  output: string,
  record: string,
  more: object = {}
): FileName =>
  valueOf<{ fileName: FileName }>(
    world.call("outputs.render", { output, record, ...more })
  ).fileName;

describe("the file of an output", () => {
  it(
    "says whose it is, what it is and its number or its days",
    () => {
      const world = createTestWorld({
        now: () => Date.parse(`${DAY}T09:00:00.000Z`),
      });
      try {
        const { order, object, staff } = namedJob(world);
        const { code, account } = rowOf(
          world.call("workorder.work-order:get", order)
        ) as unknown as { code: string; account: string };
        const { name } = rowOf(
          world.call("party.account:get", account)
        ) as unknown as { name: string };
        const [proforma] = valueOf<string[]>(
          world.call("billing.proforma.fromWorkOrder", { workOrder: order })
        );
        const { invoices, receipt } = deliver(world, order, {
          invoice: true,
          payment: { amount: 10_000, method: "cash" },
        });
        const plate = "34 ORN 100";
        for (const [output, document] of [
          ["work-order", "İş emri"],
          ["intake-receipt", "Kabul fişi"],
          ["delivery-receipt", "Teslim fişi"],
          ["service-report", "Servis raporu"],
          ["comparison", "Onarım özeti"],
          ["field-form", "Saha formu"],
          ["installation-report", "Kurulum tutanağı"],
        ] as const)
          expect(fileOf(world, output, order)).toEqual({
            of: plate,
            document,
            detail: code,
          });
        for (const [output, record, document] of [
          ["proforma", proforma, "Proforma"],
          ["invoice", invoices[0], "Fatura"],
          ["receipt", receipt, "Tahsilat makbuzu"],
        ] as const)
          expect(fileOf(world, output, record as string)).toEqual({
            of: name,
            document,
            detail: expect.stringMatching(/\d$/) as string,
          });
        const days = { from: "2026-01-01", to: DAY };
        for (const [output, document] of [
          ["account-statement", "Hesap dökümü"],
          ["period-report", "Servis dökümü"],
        ] as const)
          expect(fileOf(world, output, account, { params: days })).toEqual({
            of: name,
            document,
            detail: `2026-01-01-${DAY}`,
          });
        // Every record there is: named by the day it was read.
        expect(fileOf(world, "account-statement", account).detail).toBe(DAY);
        expect(fileOf(world, "staff-statement", staff)).toEqual({
          of: "Ali Usta",
          document: "Hesap dökümü",
          detail: DAY,
        });
        expect(
          fileOf(world, "staff-statement", staff, {
            params: { month: "2026-12" },
          }).detail
        ).toBe("2026-12");
        expect(fileOf(world, "call-list", "all")).toEqual({
          document: "Arama listesi",
          detail: DAY,
        });
        expect(
          fileOf(world, "label", object, { params: { kind: "object" } })
        ).toEqual({ of: plate, document: "Etiket" });
        // A job of no vehicle is its customer's.
        const { type } = rowOf(
          world.call("workorder.work-order:get", order)
        ) as unknown as { type: string };
        const bare = save(world, "workorder.work-order", { type, account }).id;
        expect(fileOf(world, "work-order", bare).of).toBe(name);
      } finally {
        world.close();
      }
    },
    SLOW
  );
});

describe("the firm's bank accounts", () => {
  it(
    "are on what the customer pays by and on nothing else, none printed before changed",
    () => {
      const world = createTestWorld({
        now: () => Date.parse(`${DAY}T09:00:00.000Z`),
      });
      try {
        valueOf(
          world.call("shell.company.ensure", {
            id: "00000000-0000-7000-8000-000000000001",
            name: "Usta Oto Servis",
          })
        );
        const { order } = namedJob(world);
        const { account } = rowOf(
          world.call("workorder.work-order:get", order)
        ) as unknown as { account: string };
        const [proforma] = valueOf<string[]>(
          world.call("billing.proforma.fromWorkOrder", { workOrder: order })
        );
        const { receipt } = deliver(world, order, {
          payment: { amount: 10_000, method: "cash" },
        });
        const bare = { output: "delivery-receipt", record: order };
        expect(textOf(world, bare)).not.toContain("ÖDEME İÇİN");
        valueOf(world.call("outputs.keep", { items: [bare] }));
        valueOf(
          world.call("core.settings.save", {
            key: "company.bank_accounts",
            value: [
              {
                bank: "Ziraat Bankası",
                iban: "TR33 0006 1005 1978 6457 8413 26",
                holder: "Usta Oto",
                isShown: true,
              },
            ],
          })
        );
        for (const [output, record] of [
          ["work-order", order],
          ["proforma", proforma as string],
          ["account-statement", account],
        ] as const) {
          const text = textOf(world, { output, record });
          expect(text, output).toContain("ÖDEME İÇİN");
          expect(text.replace(/\s/g, ""), output).toContain(
            "TR330006100519786457841326"
          );
        }
        for (const [output, record] of [
          ["receipt", receipt as string],
          ["intake-receipt", order],
          ["service-report", order],
          // Given before the account was written down.
          ["delivery-receipt", order],
        ] as const)
          expect(textOf(world, { output, record }), output).not.toContain(
            "ÖDEME İÇİN"
          );
      } finally {
        world.close();
      }
    },
    SLOW
  );
});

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

it(
  "never cuts a plate or a number of the statement in two",
  () => {
    const world = createTestWorld();
    try {
      valueOf(world.call("sample.load"));
      const [{ id }] = world.read<{ id: string }>(
        `SELECT customer_account_id AS id FROM workorder_work_order
        WHERE deleted_at IS NULL AND status = 'closed' AND object_id IS NOT NULL LIMIT 1`
      ) as [{ id: string }];
      const { html } = valueOf<{ html: string }>(
        world.call("outputs.render", {
          output: "account-statement",
          record: id,
        })
      );
      const row = /<tbody>[\s\S]*?<\/tbody>/u.exec(html)?.[0] ?? "";
      expect(row).toMatch(/<td style="white-space:nowrap">IE\d+<\/td>/u);
      expect(row).toMatch(
        /<td style="white-space:nowrap">\d{2} [A-Z]+ \d+<\/td>/u
      );
    } finally {
      world.close();
    }
  },
  SLOW
);
