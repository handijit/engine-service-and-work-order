import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createDataContext } from "@handijitcom/data/sqlite";
import { createPartyStore } from "@handijitcom/domain-party/sqlite";

import {
  refusalOf,
  rowOf,
  save,
  SLOW,
  valueOf,
  writer,
} from "../support/world";

let world: TestWorld;
beforeEach(() => {
  world = createTestWorld();
});
afterEach(() => {
  world.close();
});

type Page = {
  rows: { id: string; name?: string; kind?: string }[];
  total: number;
  nextCursor: string | null;
};

describe("party: accounts (Hesap)", () => {
  it(
    "adds a card with its account, lists, finds and changes it",
    () => {
      const ayse = save(world, "party.account", {
        name: "Ayşe Yılmaz",
        kind: "individual",
        phone: "0532 123 45 67",
        email: "ayse@example.com",
        tax_number: "10000000146",
      });
      expect(ayse).toMatchObject({
        name: "Ayşe Yılmaz",
        kind: "individual",
        phone: "+905321234567",
        balance: 0,
        parent_account: null,
      });
      const fleet = save(world, "party.account", {
        name: "Kuzey Lojistik",
        kind: "fleet",
      });
      const member = save(world, "party.account", {
        name: "Kuzey Şube",
        kind: "corporate",
        parent_account: fleet.id,
      });
      expect(member.parent_account).toBe(fleet.id);
      save(world, "party.account", { name: "Parçacı", kind: "supplier" });
      save(world, "party.account", { name: "Holding", kind: "parent" });

      const all = world.call<Page>("party.account:list", { limit: 2 });
      expect(all.total).toBe(5);
      expect(all.nextCursor).toBe("2");
      const next = world.call<Page>("party.account:list", {
        limit: 2,
        cursor: all.nextCursor,
      });
      expect(next.rows).toHaveLength(2);
      expect(
        world.call<Page>("party.account:list", { cursor: "x" }).rows
      ).toHaveLength(5);
      expect(
        world
          .call<Page>("party.account:list", { search: "ayse" })
          .rows.map((row) => row.id)
      ).toEqual([ayse.id]);
      expect(
        world
          .call<Page>("party.account:list", {
            filters: { kind: ["fleet", "supplier"] },
          })
          .rows.map((row) => row.name)
      ).toEqual(["Kuzey Lojistik", "Parçacı"]);
      expect(
        world.call<Page>("party.account:list", {
          filters: { parent: [fleet.id] },
        }).rows
      ).toMatchObject([{ id: member.id }]);
      expect(
        world.call<Page>("party.account:list", { deleted: "only" }).total
      ).toBe(0);

      const changed = save(world, "party.account", {
        id: ayse.id,
        version: ayse.version,
        kind: "insurance",
        parent_account: null,
      });
      expect(changed).toMatchObject({
        kind: "insurance",
        name: "Ayşe Yılmaz",
        version: 2,
      });
      expect(
        world.read("SELECT kind FROM party_account WHERE id = ?", ayse.id)
      ).toEqual([{ kind: "insurance" }]);
      expect(rowOf(world.call("party.account:get", ayse.id)).kind).toBe(
        "insurance"
      );
    },
    SLOW
  );

  it(
    "refuses what is wrong, removes a card and brings it back",
    () => {
      expect(
        refusalOf(world.call("party.account:save", { kind: "individual" }))
      ).toMatchObject({ code: "INVALID", fields: ["name"] });
      expect(
        refusalOf(
          world.call(
            "party.account:get",
            "01a26e49-0000-7000-8000-000000000000"
          )
        )
        // TODO(package): engine-kit's serviceRecordOps refuses a missing record without
        // `details.reason`.
      ).toMatchObject({ code: "NOT_FOUND" });
      expect(
        refusalOf(
          world.call("party.location:save", {
            account: "01a26e49-e395-7122-8200-46968eb6c0e1",
            label: "Merkez",
            address: "Cadde 1",
            city: "İstanbul",
            district: "Kadıköy",
          })
        )
      ).toMatchObject({ code: "NOT_FOUND", reason: "accountNotFound" });
      const card = save(world, "party.account", {
        name: "Silinecek",
        kind: "individual",
      });
      const removed = rowOf(
        world.call("party.account:remove", {
          id: card.id,
          version: card.version,
        })
      );
      expect(removed.version).toBe(card.version + 1);
      expect(removed.deleted_at).not.toBeNull();
      expect(world.call<Page>("party.account:list", {}).total).toBe(0);
      const back = rowOf(
        world.call("party.account:restore", {
          id: card.id,
          version: removed.version,
        })
      );
      expect(back).toMatchObject({ id: card.id, name: "Silinecek" });
      expect(world.call<Page>("party.account:list", {}).total).toBe(1);
      expect(
        refusalOf(
          world.call("party.account:restore", {
            id: "01a26e49-0000-7000-8000-000000000000",
            version: 2,
          })
        )
      ).toMatchObject({ code: "NOT_FOUND" });
    },
    SLOW
  );

  it(
    "reads the kind of a card the engine did not write from domain-party's own kinds",
    () => {
      const ids = ["individual", "corporate", "supplier"].map(
        (kind) => save(world, "party.account", { name: kind, kind }).id
      );
      const db = writer(world);
      db.exec("UPDATE party_contact SET roles = '[]'");
      db.exec("UPDATE party_account SET kind = NULL WHERE name = 'individual'");
      db.close();
      expect(
        ids.map((id) => rowOf(world.call("party.account:get", id)).kind)
      ).toEqual(["individual", "corporate", "supplier"]);
    },
    SLOW
  );
});

describe("party: locations and contact persons", () => {
  it(
    "keeps an account's location tree and its people, an ended one staying",
    () => {
      const account = save(world, "party.account", {
        name: "Site Yönetimi",
        kind: "corporate",
      });
      const building = save(world, "party.location", {
        account: account.id,
        label: "A Blok",
        kind: "workplace",
        address: "Gül Sokak 3",
        city: "İzmir",
        district: "Bornova",
        neighborhood: "Erzene",
        access_note: "Kapı kodu 1234",
      });
      const flat = save(world, "party.location", {
        account: account.id,
        label: "Daire 12",
        kind: "home",
        address: "Gül Sokak 3/12",
        city: "İzmir",
        district: "Bornova",
        parent: building.id,
      });
      expect(flat).toMatchObject({
        parent: building.id,
        account: account.id,
        neighborhood: null,
      });
      expect(
        save(world, "party.location", {
          id: flat.id,
          version: flat.version,
          label: "D12",
        })
      ).toMatchObject({ label: "D12", address: "Gül Sokak 3/12" });
      const locations = world.call<Page>("party.location:list", {
        filters: { account: [account.id], kind: ["home"] },
      });
      expect(locations.rows.map((row) => row.id)).toEqual([flat.id]);
      expect(
        world.call<Page>("party.location:list", { search: "gul" }).total
      ).toBe(2);

      const manager = save(world, "party.contact-person", {
        account: account.id,
        name: "Mehmet Kaya",
        title: "Yönetici",
        phone: "0533 111 22 33",
        email: "mehmet@example.com",
        preferred_channel: "phone",
        starts_on: "2026-01-01",
        location: building.id,
      });
      expect(manager).toMatchObject({
        phone: "+905331112233",
        location: building.id,
      });
      const ended = save(world, "party.contact-person", {
        id: manager.id,
        version: manager.version,
        ends_on: "2026-06-30",
      });
      expect(ended).toMatchObject({
        ends_on: "2026-06-30",
        name: "Mehmet Kaya",
      });
      expect(
        refusalOf(
          world.call("party.contact-person:remove", {
            id: ended.id,
            version: ended.version,
          })
        )
      ).toMatchObject({ code: "WRONG_STATUS", reason: "personEnded" });
      const helper = save(world, "party.contact-person", {
        account: account.id,
        name: "Ali",
      });
      rowOf(
        world.call("party.contact-person:remove", {
          id: helper.id,
          version: helper.version,
        })
      );
      rowOf(
        world.call("party.location:remove", {
          id: flat.id,
          version: flat.version + 1,
        })
      );
      expect(refusalOf(world.call("party.location:get", flat.id)).code).toBe(
        "NOT_FOUND"
      );
      expect(
        refusalOf(world.call("party.contact-person:get", helper.id)).code
      ).toBe("NOT_FOUND");
      const people = world.call<Page>("party.contact-person:list", {
        search: "mehmet",
        filters: { account: [account.id] },
      });
      expect(people.rows.map((row) => row.id)).toEqual([manager.id]);
      // domain-party 1.2: a removed location and person come back by their channels.
      expect(
        rowOf(
          world.call("party.location:restore", {
            id: flat.id,
            version: flat.version + 2,
          })
        ).id
      ).toBe(flat.id);
      expect(
        rowOf(
          world.call("party.contact-person:restore", {
            id: helper.id,
            version: helper.version + 1,
          })
        ).name
      ).toBe("Ali");
    },
    SLOW
  );

  it(
    "keeps a card's preferred channel, source and tags; reads consent from the add-on",
    () => {
      const vip = save(world, "party.tag", { name: "VIP" });
      const lead = save(world, "party.tag", {
        name: "Filo adayı",
        tone: "info",
      });
      const card = save(world, "party.account", {
        name: "Zeynep Ak",
        kind: "individual",
        phone: "0532 111 22 33",
        preferred_channel: "sms",
        source: "Tavsiye",
        tags: [vip.id, lead.id],
      });
      expect(card).toMatchObject({
        preferred_channel: "sms",
        source: "Tavsiye",
        tags: [lead.id, vip.id],
        message_consent: null,
      });
      save(world, "party.account", { name: "Etiketsiz", kind: "individual" });
      const tagged = (tag: string) =>
        (
          world.call("party.account:list", { filters: { tag: [tag] } }) as {
            rows: { name: string }[];
          }
        ).rows.map((row) => row.name);
      expect(tagged(lead.id)).toEqual(["Zeynep Ak"]);
      const changed = save(world, "party.account", {
        id: card.id,
        version: card.version,
        tags: [vip.id],
      });
      expect(changed.tags).toEqual([vip.id]);
      expect(tagged(lead.id)).toEqual([]);
      const renamed = save(world, "party.tag", {
        id: vip.id,
        version: vip.version,
        name: "Önemli",
      });
      expect(renamed).toMatchObject({ name: "Önemli", tone: "neutral" });
      expect(
        (
          world.call("party.tag:list", { search: "önem" }) as {
            rows: unknown[];
          }
        ).rows
      ).toHaveLength(1);
      expect(
        (
          world.call("party.tag:remove", {
            id: renamed.id,
            version: renamed.version,
          }) as {
            ok: boolean;
          }
        ).ok
      ).toBe(true);
      expect(rowOf(world.call("party.account:get", card.id)).tags).toEqual([]);
      expect(
        (world.call("party.tag:get", renamed.id) as { code: string }).code
      ).toBe("NOT_FOUND");
      world.close();
      const allowed: string[] = [];
      world = createTestWorld({
        addons: {
          consent: {
            allows: ({ to }) => {
              allowed.push(to);
              return to === "+905321112233";
            },
          },
        },
      });
      const granted = save(world, "party.account", {
        name: "Zeynep Ak",
        kind: "individual",
        phone: "0532 111 22 33",
        email: "zeynep@example.com",
        preferred_channel: "sms",
      });
      expect(granted.message_consent).toBe("granted");
      const denied = save(world, "party.account", {
        name: "Ak Ticaret",
        kind: "corporate",
        email: "info@ak.example.com",
        preferred_channel: "email",
      });
      expect(denied.message_consent).toBe("denied");
      for (const [preferred, fields] of [
        ["phone", { phone: "0532 111 22 34" }],
        ["whatsapp", {}],
        [null, {}],
      ] as const)
        expect(
          save(world, "party.account", {
            name: "Kanal",
            kind: "individual",
            preferred_channel: preferred,
            ...fields,
          }).message_consent
        ).toBeNull();
      expect(allowed).toEqual(["+905321112233", "info@ak.example.com"]);
    },
    SLOW
  );
});

describe("party: section 5.2's operations", () => {
  it(
    "replaces a person, sums a parent account, finds and merges duplicates, recognises a caller",
    () => {
      const fleet = save(world, "party.account", {
        name: "Filo A.Ş.",
        kind: "fleet",
      });
      const branch = save(world, "party.account", {
        name: "Filo Şube",
        kind: "corporate",
        parent_account: fleet.id,
      });
      const car = save(world, "vehicle.profile", {
        plate: "06 AB 1234",
        owner: branch.id,
      });
      const person = save(world, "party.contact-person", {
        account: fleet.id,
        name: "Eski Yetkili",
        phone: "0532 000 00 01",
      });
      const replaced = valueOf<string>(
        world.call("party.contactPerson.replace", {
          id: person.id,
          version: person.version,
          on: "2026-12-01",
          name: "Yeni Yetkili",
          phone: "0532 000 00 02",
        })
      );
      expect(rowOf(world.call("party.contact-person:get", replaced)).name).toBe(
        "Yeni Yetkili"
      );

      const summary = valueOf<{
        children: { id: string }[];
        objects: string[];
        balance: number;
      }>(world.call("party.parentAccount.summary", { account: fleet.id }));
      expect(summary.children.map((child) => child.id)).toEqual([branch.id]);
      expect(summary.objects).toHaveLength(1);
      expect(summary.balance).toBe(0);
      expect(car.owner).toBe(branch.id);

      const twin = save(world, "party.account", {
        name: "Filo AŞ",
        kind: "fleet",
        phone: "0532 000 00 02",
      });
      const found = valueOf<{ account: string; reasons: string[] }[]>(
        world.call("party.duplicates.find", {
          phone: "05320000002",
          exclude: fleet.id,
        })
      );
      expect(found.map((one) => one.account)).toEqual([twin.id]);
      expect(
        valueOf<unknown[]>(
          world.call("party.duplicates.find", { name: "Filo A.Ş." })
        ).length
      ).toBeGreaterThan(0);
      const contact = world.read<{ version: number }>(
        "SELECT c.version FROM party_contact c JOIN party_account a ON a.contact_id = c.id WHERE a.id = ?",
        twin.id
      )[0] as { version: number };
      valueOf(
        world.call("party.duplicates.merge", {
          keep: fleet.id,
          merge: twin.id,
          version: contact.version,
        })
      );
      expect(refusalOf(world.call("party.account:get", twin.id)).code).toBe(
        "NOT_FOUND"
      );

      const callers = valueOf<
        { account: string; person: unknown; objects: string[] }[]
      >(world.call("party.caller.lookup", { phone: "+90 532 000 00 02" }));
      expect(callers).toMatchObject([
        { account: fleet.id, person: { name: "Yeni Yetkili" } },
      ]);
      save(world, "party.location", {
        account: branch.id,
        label: "Depo",
        kind: "warehouse",
        address: "Organize Sanayi",
        city: "Ankara",
        district: "Sincan",
      });
      save(world, "party.account", {
        id: branch.id,
        version: branch.version,
        phone: "0312 444 55 66",
      });
      expect(
        valueOf<{ locations: unknown[]; objects: string[]; person: unknown }[]>(
          world.call("party.caller.lookup", { phone: "03124445566" })
        )
      ).toMatchObject([
        { person: null, locations: [{ label: "Depo" }], objects: [car.object] },
      ]);
      // A card of another currency only (domain-party's own screen made it): no account of the engine.
      const db = writer(world);
      createPartyStore(createDataContext(db)).contacts.save({
        kind: "customer",
        name: "Dolar Müşteri",
        currency: "USD",
        phone: "0212 555 44 33",
      });
      db.close();
      expect(
        valueOf(world.call("party.caller.lookup", { phone: "02125554433" }))
      ).toMatchObject([{ name: "Dolar Müşteri", objects: [] }]);
      expect(
        valueOf(world.call("party.duplicates.find", { name: "Dolar Müşteri" }))
      ).toMatchObject([{ name: "Dolar Müşteri" }]);
      expect(
        refusalOf(world.call("party.caller.lookup", { phone: "12" }))
      ).toMatchObject({
        code: "INVALID",
        reason: "phoneUnreadable",
      });
    },
    SLOW
  );

  it(
    "logs an interaction with or without the record it is about",
    () => {
      const account = save(world, "party.account", {
        name: "Müşteri",
        kind: "individual",
      });
      const first = valueOf<string>(
        world.call("party.interaction.log", {
          account: account.id,
          channel: "phone",
          direction: "in",
          summary: "Randevu istedi.",
        })
      );
      valueOf(
        world.call("party.interaction.log", {
          account: account.id,
          subjectType: "party.account",
          subjectId: account.id,
          channel: "phone",
          direction: "out",
          summary: "Geri arandı.",
        })
      );
      expect(first).toHaveLength(36);
      expect(
        world.read("SELECT id FROM communication_interaction")
      ).toHaveLength(2);
      expect(
        refusalOf(world.call("party.interaction.log", { account: account.id }))
      ).toMatchObject({
        code: "INVALID",
      });
    },
    SLOW
  );

  it(
    "refuses every channel of the module when it is off",
    () => {
      const other = createTestWorld({ modules: ["core", "attachments"] });
      try {
        expect(
          refusalOf(
            other.call(
              "party.account:get",
              "01a26e49-0000-7000-8000-000000000000"
            )
          ).code
        ).toBe("ENGINE_MODULE_OFF");
        expect(
          refusalOf(other.call("party.caller.lookup", { phone: "1" })).code
        ).toBe("ENGINE_MODULE_OFF");
        expect(() => other.call("party.account:list", {})).toThrow(
          /kapalı|açık değil|modül/i
        );
      } finally {
        other.close();
      }
    },
    SLOW
  );
});
