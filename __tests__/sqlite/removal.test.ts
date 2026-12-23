import { SERVICE_SAMPLE_SCRIPT } from "@handijitcom/engine-service-and-work-order/sqlite";
import {
  createTestWorld,
  SAMPLE_WORK_ORDER_FLOWS,
} from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { orderAndReceive } from "../support/parts";
import { refusalOf, rowOf, save, SLOW, valueOf } from "../support/world";

type Reading = {
  name: string;
  counts: Record<string, number>;
  accounts: { id: string; amount: number; balance: number }[];
  tills: string[];
  payments: { totals: { amount: number }[] };
  blockers: { reason: string; table: string; number?: string }[];
  stays: { reason: string }[];
  runningContracts: number;
  bins: Record<string, string>;
  token: string;
};

let world: TestWorld;
let clock: string;
const read = (type: "account" | "object", id: string): Reading =>
  valueOf<Reading>(world.call("records.removal.read", { type, id }));
const run = (type: "account" | "object", id: string): void => {
  valueOf(
    world.call("records.removal.run", {
      type,
      id,
      token: read(type, id).token,
    })
  );
};
/** The kept papers whose record is in no table any more. */
const orphans = (): unknown[] => {
  const tables = world
    .read<{ name: string }>(
      `SELECT m.name FROM sqlite_master m JOIN pragma_table_info(m.name) c ON c.name = 'id'
        WHERE m.type = 'table' AND m.name <> 'doctemplate_print'`
    )
    .map(({ name }) => `SELECT CAST(id AS TEXT) AS id FROM "${name}"`);
  const ids = new Set(
    tables.flatMap((sql) => world.read<{ id: string }>(sql).map(({ id }) => id))
  );
  return world
    .read<{ output: string; record: string }>(
      "SELECT output, record_id AS record FROM doctemplate_print"
    )
    .filter(({ record }) => !ids.has(record));
};
/** Nothing points at a row that went, no paper of it is kept, and the journal's chain is whole. */
const expectSound = (): void => {
  expect(orphans()).toEqual([]);
  expect(world.read("PRAGMA foreign_key_check")).toEqual([]);
  expect(
    valueOf<{ journal: { ok: boolean } }>(world.call("transfer.integrity", {}))
      .journal.ok
  ).toBe(true);
};
beforeEach(() => {
  clock = "2026-11-12T09:00:00.000Z";
});
afterEach(() => {
  world.close();
});

describe("deleting a customer or a vehicle", () => {
  const account = (name: string, kind = "individual"): string =>
    save(world, "party.account", { name, kind }).id;
  const version = (channel: string, id: string): number =>
    rowOf(world.call(`${channel}:get`, id)).version;
  const step = (id: string, ...transitions: string[]): void => {
    for (const transition of transitions)
      valueOf(
        world.call("workorder.transition", {
          id,
          version: version("workorder.work-order", id),
          transition,
        })
      );
  };
  let type: string;
  let kind: string;
  let ayse: string;
  beforeEach(() => {
    world = createTestWorld({ now: () => Date.parse(clock) });
    type = save(world, "workorder.type", {
      code: "ONRX",
      name: "Onarım",
      stage_set: "standart",
    }).id;
    kind = save(world, "asset.type", { code: "ARACX", name: "Araç" }).id;
    ayse = account("Ayşe Yılmaz");
  });
  const car = (code: string, owner = ayse): string =>
    save(world, "asset.object", {
      type: kind,
      code,
      name: "Otomobil",
      status: "active",
      owner,
    }).id;
  const job = (object: string, unitPrice: number, cover: object = {}) => {
    const { id } = save(world, "workorder.work-order", {
      type,
      account: ayse,
      object,
      ...cover,
    });
    valueOf(
      world.call("workorder.line.add", {
        workOrder: id,
        kind: "labour",
        description: "Kaporta onarımı",
        quantity: 10_000,
        unitPrice,
        vatRate: 2000,
        coverageIncluded: true,
      })
    );
    step(id, "start", "complete");
    return id;
  };
  const issue = (made: unknown): string => {
    const [id] = valueOf<string[]>(made) as [string];
    valueOf(
      world.call("billing.invoice.issue", {
        invoices: [{ id, version: version("billing.invoice", id) }],
      })
    );
    return id;
  };
  const html = (output: string, record: string): string =>
    valueOf<{ html: string }>(world.call("outputs.render", { output, record }))
      .html;

  it(
    "leaves every paper that stays as it was, printed before or not, and takes the money out of the till",
    () => {
      const insurer = account("Güven Sigorta", "corporate");
      const fleet = account("Hızlı Lojistik", "corporate");
      const goes = car("34 AYS 01");
      const stays = car("34 AYS 02");
      const insured = issue(
        world.call("billing.invoice.fromWorkOrder", {
          workOrder: job(goes, 100_000_000, {
            coverage_type: "insurance",
            payer: insurer,
          }),
        })
      );
      job(goes, 100_000_000, { coverage_type: "fleet", payer: fleet });
      const together = issue(
        world.call("billing.invoice.periodic", {
          account: fleet,
          from: "2026-11-01",
          to: "2026-11-30",
        })
      );
      const slip = job(goes, 20_000_000);
      const left = issue(
        world.call("billing.invoice.fromWorkOrder", {
          workOrder: job(stays, 30_000_000),
        })
      );
      // 2.400 TL for the vehicle that goes, 3.600 TL for the one that stays.
      const paid = valueOf<{ id: string }>(
        world.call("billing.payment.collect", {
          account: ayse,
          amount: 600_000,
          method: "cash",
        })
      ).id;
      const day = valueOf<{ session: { id: string }; expected: number }>(
        world.call("billing.cashSession.current", {})
      );
      valueOf(
        world.call("billing.cashSession.close", {
          session: day.session.id,
          counted: day.expected,
        })
      );
      const papers: [string, string][] = [
        ["invoice", insured],
        ["invoice", together],
        ["receipt", paid],
        ["cash-close", day.session.id],
      ];
      const print = () => papers.map(([output, id]) => html(output, id));
      const before = print();
      // Two of the four were given to somebody already, one slip of the vehicle's too.
      valueOf(
        world.call("outputs.keep", {
          items: [{ output: "invoice", record: insured }],
        })
      );
      valueOf(
        world.call("outputs.keep", {
          items: [{ output: "receipt", record: paid }],
        })
      );
      valueOf(
        world.call("outputs.keep", {
          items: [{ output: "intake-receipt", record: slip, layout: "A4" }],
        })
      );

      const reading = read("object", goes);
      expect(reading.name).toBe("34 AYS 01");
      expect(reading.counts.workorder_work_order).toBe(3);
      expect(reading.payments.totals).toEqual([
        { currency: "TRY", amount: 240_000 },
      ]);
      expect(reading.accounts).toMatchObject([
        { amount: 240_000, balance: 360_000 },
      ]);
      expect(reading.tills).toEqual(reading.accounts.map(({ id }) => id));
      expect(reading.blockers).toEqual([]);
      run("object", goes);

      expect(print()).toEqual(before);
      expect(rowOf(world.call("billing.invoice:get", left)).open_amount).toBe(
        0
      );
      expect(
        world.read("SELECT id FROM doctemplate_print WHERE record_id = ?", slip)
      ).toEqual([]);
      expectSound();
      // The screens say what the papers do not: 2.400 TL left a line and a closed day.
      expect(
        valueOf<{ rows: unknown[] }>(world.call("billing.movements")).rows
      ).toMatchObject([{ amount: 360_000, removed: 240_000 }]);
      expect(valueOf(world.call("billing.cashSession.closed"))).toMatchObject([
        { counted: 600_000, difference: 0, removed: 240_000 },
      ]);
      // The customer goes after the vehicle: the insurer's and the fleet's papers stay.
      run("account", ayse);
      expect(
        world
          .read<{ record: string }>(
            "SELECT record_id AS record FROM doctemplate_print"
          )
          .map(({ record }) => record)
      ).toEqual([insured]);
      expect([html("invoice", insured), html("invoice", together)]).toEqual(
        before.slice(0, 2)
      );
      expect(html("cash-close", day.session.id)).toBe(before[3]);
      expectSound();
      expect(
        refusalOf(
          world.call("records.removal.read", { type: "object", id: goes })
        )
      ).toMatchObject({ code: "NOT_FOUND", reason: "objectNotFound" });
    },
    SLOW
  );

  it(
    "asks again when the records changed since it was read",
    () => {
      const object = car("34 AYS 01");
      const { token } = read("object", object);
      job(object, 10_000_000);
      expect(
        refusalOf(
          world.call("records.removal.run", {
            type: "object",
            id: object,
            token,
          })
        )
      ).toMatchObject({ code: "CONFLICT", reason: "removalChanged" });
      expect(read("object", object).counts.workorder_work_order).toBe(1);
      expect(
        refusalOf(
          world.call("records.removal.read", { type: "account", id: "none" })
        )
      ).toMatchObject({ code: "NOT_FOUND", reason: "accountNotFound" });
    },
    SLOW
  );

  it(
    "takes a job entered after its day, and frees the parts set aside for one that is open",
    () => {
      const object = car("34 AYS 01");
      const part = save(world, "catalog.product", {
        code: "BLT",
        name: "Balata",
        kind: "stock",
        unit: "adet",
        sale_price: 6_000_000,
        purchase_price: 4_000_000,
        vat_rate: 2000,
        tracking: "none",
      });
      const supplier = account("Yedek Parça A", "corporate");
      orderAndReceive(world, [
        { supplier, product: part.id, quantity: 20_000 },
      ]);
      valueOf(
        world.call("intake.finish", { object, type, receivedOn: "2026-11-02" })
      );
      const open = save(world, "workorder.work-order", {
        type,
        account: ayse,
        object,
      }).id;
      valueOf(
        world.call("workorder.line.add", {
          workOrder: open,
          kind: "part",
          product: part.id,
          quantity: 10_000,
        })
      );
      const reserved = () =>
        world.read<{ n: number }>(
          "SELECT coalesce(sum(reserved), 0) AS n FROM stock_balance"
        )[0]?.n;
      expect(reserved()).toBeGreaterThan(0);
      run("account", ayse);
      expect(reserved()).toBe(0);
      expect(world.read("SELECT id FROM service_past_job")).toEqual([]);
      expect(
        world.read("SELECT id FROM party_account WHERE id = ?", ayse)
      ).toEqual([]);
      expectSound();
    },
    SLOW
  );
});

describe("the names the window says", () => {
  it(
    "writes a plate as every page does, on the vehicle, the customer and what stays",
    () => {
      world = createTestWorld({ now: () => Date.parse(clock) });
      const [owner, other] = ["Ayşe Yılmaz", "Can Er"].map(
        (name) => save(world, "party.account", { name, kind: "individual" }).id
      );
      const { object } = save(world, "vehicle.profile", {
        plate: "34ays01",
        owner,
      }) as unknown as { object: string };
      const type = save(world, "workorder.type", {
        code: "ONRX",
        name: "Onarım",
        stage_set: "standart",
      }).id;
      expect(read("object", object).name).toBe("34 AYS 01");
      expect(read("account", owner as string)).toMatchObject({
        name: "Ayşe Yılmaz",
        objects: [{ name: "34 AYS 01" }],
      });
      // Another customer's work on it: the vehicle stays, named the same.
      save(world, "workorder.work-order", { type, account: other, object });
      expect(read("account", owner as string).stays).toMatchObject([
        { reason: "otherWork", name: "34 AYS 01" },
      ]);
    },
    SLOW
  );
});

describe("deleting over the whole sample", () => {
  it(
    "knows every table a customer or a vehicle has rows in, and only a set on the shelf holds it",
    () => {
      world = createTestWorld({
        sector: {
          workOrderFlows: SAMPLE_WORK_ORDER_FLOWS,
          sample: SERVICE_SAMPLE_SCRIPT,
        },
        now: () => Date.parse(clock),
      });
      valueOf(world.call("sample.load"));
      // Every paper of the sample that can be printed was given to somebody.
      for (const [table, ...outputs] of [
        [
          "workorder_work_order",
          "intake-receipt",
          "delivery-receipt",
          "service-report",
        ],
        ["commercialdocument_document", "invoice", "proforma", "quote"],
        ["treasury_movement", "receipt"],
      ] as const)
        for (const { id } of world.read<{ id: string }>(
          `SELECT id FROM ${table}`
        ))
          for (const output of outputs)
            world.call("outputs.keep", { items: [{ output, record: id }] });
      const kept = () =>
        world.read<{ n: number }>(
          "SELECT COUNT(*) AS n FROM doctemplate_print"
        )[0]?.n ?? 0;
      expect(kept()).toBeGreaterThan(20);
      const all = [
        ...world
          .read<{ id: string }>("SELECT id FROM asset_object")
          .map(({ id }) => ["object", id] as const),
        ...world
          .read<{ id: string }>("SELECT id FROM party_account")
          .map(({ id }) => ["account", id] as const),
      ];
      const holds = new Set<string>();
      let gone = 0;
      let hasBin = false;
      for (const [type, id] of all) {
        const answer = world.call("records.removal.read", { type, id });
        // Gone already, with its customer or its vehicle.
        if (!(answer as { ok: boolean }).ok) continue;
        const { blockers, bins } = valueOf<Reading>(answer);
        for (const { reason, table } of blockers)
          holds.add(`${reason} ${table}`);
        if (blockers.length > 0) {
          if (Object.keys(bins).length > 0) hasBin = true;
          expect(blockers[0]?.number).toMatch(/\S/);
          continue;
        }
        run(type, id);
        gone += 1;
      }
      expect(gone).toBeGreaterThan(20);
      // The window says where the set is.
      expect(hasBin).toBe(true);
      expect([...holds]).toEqual(["kept safekeeping_item"]);
      expectSound();
    },
    SLOW
  );
});
