import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, expect, it } from "vitest";

import { orderSetup } from "../support/parts";
import { rowOf, save, SLOW, valueOf, writer } from "../support/world";

// What a living record keeps of its customer's card follows the card: an edit of it, and a merge
// and its taking back. A paper given, a closed call and what was typed otherwise stay.

let world: TestWorld;
beforeEach(() => {
  world = createTestWorld();
});
afterEach(() => world.close());

const OLD = {
  name: "Ayşe Yılmaz",
  phone: "0532 111 11 11",
  email: "ayse@ornek.com",
  tax_number: "1234567890",
  tax_office: "Beşiktaş",
  address: "Eski Sokak 1",
};
const NEW = {
  name: "Burcu Demir",
  phone: "0533 222 22 22",
  email: "burcu@ornek.com",
  tax_number: "9876543217",
  tax_office: "Kadıköy",
  address: "Yeni Cadde 2",
};
const card = (values: object): string =>
  save(world, "party.account", { kind: "individual", ...values }).id;
const cardOf = (id: string) => rowOf(world.call("party.account:get", id));
const change = (id: string, values: object): void =>
  void save(world, "party.account", {
    id,
    version: cardOf(id).version,
    ...values,
  });
const callOf = (account: string, more: object = {}): string =>
  valueOf<{ id: string }>(
    world.call("request.create", {
      account,
      name: OLD.name,
      phone: OLD.phone,
      address: OLD.address,
      description: "Ses geliyor",
      ...more,
    })
  ).id;
const quoteOf = (account: string): string =>
  valueOf<{ id: string }>(
    world.call("sales.quote.create", { account, subject: "Bakım" })
  ).id;

const versionOf = (table: string, id: string): number =>
  read(`SELECT version FROM ${table} WHERE id = ?`, id).version as number;
/** Gives a quote with one labour to the customer. */
const give = (id: string): void => {
  const version = () => versionOf("commercialdocument_document", id);
  valueOf(
    world.call("sales.quote.line.save", {
      id,
      version: version(),
      option: "s1",
      kind: "labour",
      quantity: 10_000,
      description: "Bakım",
      unitPrice: 1_000_000,
    })
  );
  valueOf(world.call("sales.quote.give", { id, version: version() }));
};

const DOCUMENT =
  "SELECT party_name, party_phone, party_email, party_tax_number, party_tax_office, search FROM commercialdocument_document WHERE id = ?";
const CALL =
  "SELECT caller_name, phone_e164, address, search FROM service_request WHERE id = ?";
const OWNER =
  "SELECT party_name FROM asset_ownership WHERE party_id = ? AND to_date IS NULL AND deleted_at IS NULL";
const read = (sql: string, id: string): Record<string, unknown> => {
  const file = writer(world);
  const row = file.prepare(sql).get(id) as Record<string, unknown>;
  file.close();
  return { ...row };
};
const NEW_DOCUMENT = {
  party_name: NEW.name,
  party_phone: "+905332222222",
  party_email: NEW.email,
  party_tax_number: NEW.tax_number,
  party_tax_office: NEW.tax_office,
};
const NEW_CALL = {
  caller_name: NEW.name,
  phone_e164: "+905332222222",
  address: NEW.address,
};

it(
  "follows an edit of the card, on what is not given yet alone",
  () => {
    const id = card(OLD);
    const [quote, given] = [quoteOf(id), quoteOf(id)];
    const [call, closed] = [callOf(id), callOf(id)];
    const another = callOf(id, {
      name: "Oğlu Can",
      phone: "0544 000 00 00",
      accept: ["keep_phone"],
    });
    give(given);
    valueOf(
      world.call("request.markLost", {
        id: closed,
        version: versionOf("service_request", closed),
        reason: "Vazgeçti",
      })
    );
    const before = [read(DOCUMENT, given), read(CALL, closed)];
    save(world, "vehicle.profile", {
      plate: "34 ABC 123",
      owner: id,
    });

    change(id, NEW);
    expect(read(DOCUMENT, quote)).toMatchObject(NEW_DOCUMENT);
    expect(String(read(DOCUMENT, quote).search)).not.toContain("ayse");
    expect(read(CALL, call)).toMatchObject(NEW_CALL);
    // Another caller for the customer is called back by their own name and number.
    expect(read(CALL, another)).toMatchObject({
      caller_name: "Oğlu Can",
      phone_e164: "+905440000000",
      address: NEW.address,
    });
    expect(read(OWNER, id).party_name).toBe(NEW.name);
    expect([read(DOCUMENT, given), read(CALL, closed)]).toEqual(before);
  },
  SLOW
);

it(
  "takes a value the card gained or lost to the draft, never to the call",
  () => {
    const id = card({ name: OLD.name, phone: OLD.phone });
    const [quote, call] = [quoteOf(id), callOf(id)];
    change(id, { tax_number: NEW.tax_number, phone: "" });
    expect(read(DOCUMENT, quote)).toMatchObject({
      party_tax_number: NEW.tax_number,
      party_phone: null,
    });
    expect(read(CALL, call).phone_e164).toBe("+905321111111");
  },
  SLOW
);

const merge = (keep: string, gone: string): void =>
  void valueOf(
    world.call("party.duplicates.merge", {
      keep,
      merge: gone,
      version: cardOf(gone).version,
    })
  );

it(
  "follows a merge, and goes back with its search text when the merge is taken back",
  () => {
    const [kept, gone] = [card(NEW), card(OLD)];
    const contact = String(cardOf(gone).contact_id);
    const [quote, call] = [quoteOf(gone), callOf(gone)];
    const before = [read(DOCUMENT, quote), read(CALL, call)];
    merge(kept, gone);
    expect(read(DOCUMENT, quote)).toMatchObject(NEW_DOCUMENT);
    expect(read(CALL, call)).toMatchObject(NEW_CALL);
    // An edit of the card that stayed does not stand in the way.
    change(kept, { name: "Burcu Kaya" });
    expect(read(DOCUMENT, quote).party_name).toBe("Burcu Kaya");
    valueOf(world.call("party.duplicates.unmerge", { merge: contact }));
    expect([read(DOCUMENT, quote), read(CALL, call)]).toEqual(before);
  },
  SLOW
);

it(
  "puts right what an earlier version left behind, as the file opens",
  () => {
    const [id, kept, gone, typed] = [
      card(OLD),
      card({ name: "Kalan Kart" }),
      card({ name: "Giden Kart" }),
      card({ name: "Elle Yazılan" }),
    ] as [string, string, string, string];
    const [edited, merged, own] = [quoteOf(id), quoteOf(gone), quoteOf(typed)];
    change(id, { name: "Ara Ad" });
    change(id, NEW);
    merge(kept, gone);
    // As the earlier versions left them.
    const file = writer(world);
    file.exec(`UPDATE commercialdocument_document SET party_name = '${OLD.name}', party_phone = '+905321111111' WHERE id = '${edited}';
      UPDATE commercialdocument_document SET party_name = 'Giden Kart' WHERE id = '${merged}';
      UPDATE commercialdocument_document SET party_name = 'Hiç Olmayan' WHERE id = '${own}'`);
    // Written before the changes, whatever the test's clock says.
    file.exec(
      "UPDATE commercialdocument_document SET created_at = '2020-01-01T00:00:00.000Z'"
    );
    file.close();
    world.restart();
    expect(read(DOCUMENT, edited)).toMatchObject({
      party_name: NEW.name,
      party_phone: "+905332222222",
    });
    expect(read(DOCUMENT, merged).party_name).toBe("Kalan Kart");
    // No card ever said it: written so on purpose.
    expect(read(DOCUMENT, own).party_name).toBe("Hiç Olmayan");
  },
  SLOW
);

it(
  "names a quote given after the card was renamed by the new name",
  () => {
    const { account } = orderSetup(world);
    const quote = quoteOf(account.id);
    change(account.id, { name: NEW.name });
    give(quote);
    const { html } = valueOf<{ html: string }>(
      world.call("outputs.render", { output: "quote", record: quote })
    );
    expect(html).toContain(NEW.name);
  },
  SLOW
);
