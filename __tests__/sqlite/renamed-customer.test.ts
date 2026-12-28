import { DatabaseSync } from "node:sqlite";

import { createDataContext, createStore } from "@handijitcom/data/sqlite";
import { PARTY_TABLES } from "@handijitcom/domain-party/sqlite";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, describe, expect, it } from "vitest";

import { EARLIER_NOW, withEarlier } from "../support/earlier";
import { orderSetup } from "../support/parts";
import {
  deliver,
  rowOf,
  save,
  setLabour,
  SLOW,
  valueOf,
} from "../support/world";

let world: TestWorld;
afterEach(() => {
  world.close();
});

/** The names the vehicles' list says beside its rows. */
const owners = (): string[] =>
  valueOf<{ rows: { owner: string }[] }>(
    world.call("workorder.view.objects", { limit: 200 })
  ).rows.map(({ owner }) => owner);

/** The names the jobs' list says. */
const customers = (): string[] =>
  valueOf<{ rows: { customer: string }[] }>(
    world.call("workorder.view.list", { limit: 200 })
  ).rows.map(({ customer }) => customer);
const cardOf = (id: string) => rowOf(world.call("party.account:get", id));
const rename = (id: string, name: string): void => {
  save(world, "party.account", { id, version: cardOf(id).version, name });
};
const paper = (output: string, record: string): string =>
  valueOf<{ html: string }>(
    world.call("outputs.render", { output, record, layout: "A4", params: {} })
  ).html;
/** Printed: a slip is kept as it is given. */
const keep = (output: string, record: string): void => {
  valueOf(
    world.call("outputs.keep", {
      items: [{ output, record, layout: "A4", params: {} }],
    })
  );
};
const jobOf = (type: string, account: string): string =>
  save(world, "workorder.work-order", { type, account }).id;

describe("a renamed customer", () => {
  it("is named so in the other records' lists at once", () => {
    world = createTestWorld();
    const { id } = save(world, "party.account", {
      name: "Ayşe Yılmaz",
      kind: "individual",
    });
    save(world, "vehicle.profile", { plate: "34 ABC 123", owner: id });
    expect(owners()).toEqual(["Ayşe Yılmaz"]);
    rename(id, "Ayşe Kaya");
    expect(owners()).toEqual(["Ayşe Kaya"]);
  });

  it(
    "keeps the old name on the papers given and the invoice issued before",
    () => {
      world = createTestWorld();
      const { type, account } = orderSetup(world);
      const before = String(cardOf(account.id).name);
      const job = jobOf(type.id, account.id);
      setLabour(world, job, { unitPrice: 4_500_000 });
      const [proforma] = valueOf<string[]>(
        world.call("billing.proforma.fromWorkOrder", { workOrder: job })
      ) as [string];
      keep("intake-receipt", job);
      keep("proforma", proforma);
      const { invoices } = deliver(world, job, { invoice: true });
      keep("delivery-receipt", job);
      const papers: readonly (readonly [string, string])[] = [
        ["intake-receipt", job],
        ["proforma", proforma],
        ["delivery-receipt", job],
        ["invoice", invoices[0] as string],
      ];
      const given = papers.map(([output, record]) => paper(output, record));
      for (const html of given) expect(html).toContain(before);
      rename(account.id, "Bambaşka Bir Ad");
      expect(customers()).toEqual(["Bambaşka Bir Ad"]);
      expect(papers.map(([output, record]) => paper(output, record))).toEqual(
        given
      );
    },
    SLOW
  );

  it("is named so on the receipt, in the till and on the statement of a payment taken after", () => {
    world = createTestWorld();
    const { account } = orderSetup(world);
    const before = String(cardOf(account.id).name);
    const collect = (): string =>
      valueOf<{ id: string }>(
        world.call("billing.payment.collect", {
          account: account.id,
          amount: 10_000,
          method: "cash",
          accept: ["over_debt"],
        })
      ).id;
    collect();
    rename(account.id, "Bambaşka Bir Ad");
    const paid = collect();
    for (const [output, record] of [
      ["receipt", paid],
      ["account-statement", account.id],
    ] as const) {
      const { html } = valueOf<{ html: string }>(
        world.call("outputs.render", { output, record })
      );
      expect(html).toContain("Bambaşka Bir Ad");
      expect(html).not.toContain(before);
    }
    // The till keeps each movement as it was written, the last first.
    expect(
      valueOf<{ rows: { party: string }[] }>(
        world.call("billing.movements", { limit: 10 })
      ).rows.map(({ party }) => party)
    ).toEqual(["Bambaşka Bir Ad", before]);
  });

  it(
    "leaves the names of a merged and of a removed customer's records whole",
    () => {
      world = createTestWorld();
      const { type, account } = orderSetup(world);
      const [gone, removed] = ["Mükerrer Kart", "Silinen Kart"].map(
        (name) => save(world, "party.account", { name, kind: "individual" }).id
      ) as [string, string];
      jobOf(type.id, gone);
      jobOf(type.id, removed);
      rename(account.id, "Kalan Kart");
      valueOf(
        world.call("party.duplicates.merge", {
          keep: account.id,
          merge: gone,
          version: cardOf(gone).version,
        })
      );
      world.call("party.account:remove", {
        id: removed,
        version: cardOf(removed).version,
      });
      const names = ["Kalan Kart", "Silinen Kart"];
      expect(customers().sort()).toEqual(names);
      rename(account.id, "Kalan Kart 2");
      expect(customers().sort()).toEqual(["Kalan Kart 2", "Silinen Kart"]);
    },
    SLOW
  );

  it(
    "whom an earlier version kept under the old name is put right as the file opens",
    () => {
      const [live, gone] = withEarlier("15.1.6", (file) => {
        const db = new DatabaseSync(file);
        const [first, second] = db
          .prepare(
            `SELECT id FROM party_account WHERE deleted_at IS NULL AND id IN
              (SELECT customer_account_id FROM workorder_work_order) ORDER BY id LIMIT 2`
          )
          .all() as [{ id: string }, { id: string }];
        // Renamed as that version did: the card alone.
        const cards = createStore<{
          id: string;
          version: number;
          name: string;
        }>(createDataContext(db as never), PARTY_TABLES.contact);
        for (const { id } of [first, second]) {
          const card = db
            .prepare(
              `SELECT c.id, c.version FROM party_account a JOIN party_contact c ON c.id = a.contact_id WHERE a.id = ?`
            )
            .get(id) as { id: string; version: number };
          cards.update(card.id, card.version, { name: `Yeni ${id}` });
        }
        db.exec(
          `UPDATE party_account SET deleted_at = updated_at WHERE id = '${second.id}'`
        );
        db.close();
        world = createTestWorld({ now: () => EARLIER_NOW, file });
        return [first.id, second.id];
      }) as [string, string];
      const { rows } = valueOf<{
        rows: { customerId: string; customer: string }[];
      }>(world.call("workorder.view.list", { limit: 200 }));
      const nameOf = (id: string) =>
        rows.find(({ customerId }) => customerId === id)?.customer;
      expect(nameOf(live)).toBe(cardOf(live).name);
      expect(nameOf(live)).toBe(`Yeni ${live}`);
      // What was removed is as it was left.
      expect(nameOf(gone)).not.toBe(`Yeni ${gone}`);
    },
    SLOW
  );
});
