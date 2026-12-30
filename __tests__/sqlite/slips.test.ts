import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  deliver,
  rowOf,
  save,
  setLabour,
  SLOW,
  valueOf,
} from "../support/world";

const PAPERS = ["A4", "A5", "receipt-80"];
let world: TestWorld;
let clock: string;
let owner: { id: string; version: number };
let type: string;

beforeEach(() => {
  clock = "2026-12-18T09:00:00.000Z";
  world = createTestWorld({ now: () => Date.parse(clock) });
  owner = save(world, "party.account", {
    name: "Ahmet Demir",
    kind: "individual",
    phone: "0532 123 45 67",
  });
  type = save(world, "workorder.type", {
    code: "BAKIM",
    name: "Bakım",
  }).id;
});
afterEach(() => {
  world.close();
});

const vehicle = (plate: string, card: object = {}): string =>
  save(world, "vehicle.profile", { plate, owner: owner.id, ...card })
    .object as string;
const take = (object: string, more: object = {}): string =>
  valueOf<{ workOrder: { id: string } }>(
    world.call("intake.finish", { object, type, ...more })
  ).workOrder.id;
const version = (id: string): number =>
  rowOf(world.call("workorder.work-order:get", id)).version;
const change = (id: string, fields: object): void => {
  save(world, "workorder.work-order", { id, version: version(id), ...fields });
};
const rename = (name: string): void => {
  save(world, "party.account", {
    id: owner.id,
    version: rowOf(world.call("party.account:get", owner.id)).version,
    name,
  });
};
type Given = {
  slips: { slip: string; issuedOn: string }[];
  current: string | null;
  isChanged: boolean;
};
const slipsOf = (output: string, record: string, layout = "A4"): Given =>
  valueOf<Given>(world.call("outputs.slips", { output, record, layout }));
const keep = (
  output: string,
  record: string,
  params: object = {},
  layout = "A4"
): void => {
  valueOf(
    world.call("outputs.keep", { items: [{ output, record, layout, params }] })
  );
};
const sheet = (
  output: string,
  record: string,
  layout = "A4",
  params: object = {}
): string =>
  valueOf<{ html: string }>(
    world.call("outputs.render", { output, record, layout, params })
  ).html.replace(/<style[\s\S]*?<\/style>/g, "");
const slip = (...of: Parameters<typeof sheet>): string =>
  sheet(...of)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

// Satış Sonrası Hizmetler Yönetmeliği md. 11: what a service slip says.
describe("the intake and the delivery slip", () => {
  it(
    "names a device's kind, and the make and model in one box",
    () => {
      const kind = save(world, "asset.type", { code: "KOMBI", name: "Kombi" });
      const device = save(world, "asset.object", {
        type: kind.id,
        code: "SN-1",
        name: "Vaillant EcoTEC Pro 24",
        status: "active",
        owner: owner.id,
      }).id;
      const repair = take(device);
      const handed = take(device);
      deliver(world, handed);
      for (const ofDevice of [
        slip("intake-receipt", repair),
        slip("delivery-receipt", handed),
      ]) {
        expect(ofDevice).toContain("Cins Kombi");
        expect(ofDevice).toContain("Marka ve model Vaillant EcoTEC Pro 24");
      }

      const plate = vehicle("34 ABC 123", { make: "Renault", model: "Clio" });
      const unread = take(plate);
      const car = take(plate, { meter: 48_250 });
      for (const paper of PAPERS) {
        const ofCar = slip("intake-receipt", car, paper);
        expect(ofCar).toContain("Marka ve model Renault Clio");
        expect(ofCar).not.toContain("Cins");
        // The reading stands beside the plate.
        expect(ofCar).toMatch(
          /Plaka 34 ABC 123 Kilometre 48\.250 km Marka ve model/
        );
        // One not read is no empty box.
        expect(slip("intake-receipt", unread, paper)).not.toContain(
          "Kilometre"
        );
      }
    },
    SLOW
  );

  it(
    "gives the delivery slip the address, the complaint and the finding, each only when written",
    () => {
      const bare = take(vehicle("34 ABC 124"));
      deliver(world, bare);
      for (const paper of PAPERS) {
        const text = slip("delivery-receipt", bare, paper);
        for (const word of ["Adres", "Şikâyet", "ŞİKÂYET", "Tespit"])
          expect(text).not.toContain(word);
        expect(text).toContain("0532 123 45 67");
      }

      const full = take(vehicle("34 ABC 125"), { complaint: "Fren sesi" });
      rowOf(
        world.call("party.location:save", {
          account: owner.id,
          label: "Ev",
          address: "Atatürk Cad. 12",
          district: "Kadıköy",
          city: "İstanbul",
        })
      );
      change(full, { finding: "Balata bitmiş" });
      valueOf(
        world.call("workorder.line.add", {
          workOrder: full,
          description: "Fren balatası",
          quantity: 10_000,
          unitPrice: 1_000_000,
          vatRate: 2000,
        })
      );
      setLabour(world, full, {
        unitPrice: 1_000_000,
        workDone: "Disk taşlama",
      });
      deliver(world, full);
      for (const paper of PAPERS) {
        const text = slip("delivery-receipt", full, paper);
        expect(text).toContain("Adres Atatürk Cad. 12, Kadıköy/İstanbul");
        expect(text).toContain("Şikâyet Fren sesi");
        expect(text).toContain("Tespit Balata bitmiş");
        expect(text).toContain("Disk taşlama");
        expect(text).toContain("Fren balatası");
        // What one costs stands between how many and what they come to.
        expect(text).toMatch(/Parça Miktar .*Fiyat Tutar/);
        expect(text).toMatch(/Fren balatası 1 (?:– )*100,00 100,00 TL/);
      }
      // Its lines are the job's as they were: nothing to correct.
      keep("delivery-receipt", full);
      expect(slipsOf("delivery-receipt", full).isChanged).toBe(false);
    },
    SLOW
  );

  it(
    "keeps a slip once it is printed, not when it is only looked at",
    () => {
      const order = take(vehicle("34 ABC 126"), { complaint: "Fren sesi" });
      const seen = slip("intake-receipt", order);
      expect(slipsOf("intake-receipt", order)).toMatchObject({
        slips: [],
        isChanged: false,
      });
      rename("Ahmet Demirci");
      const given = slip("intake-receipt", order);
      expect(given).not.toBe(seen);
      keep("intake-receipt", order);
      rename("Ahmet Kaya");
      expect(slip("intake-receipt", order)).toBe(given);
      expect(slip("intake-receipt", order, "A5")).toContain("Ahmet Demirci");
    },
    SLOW
  );

  it(
    "gives a new slip of a corrected job today, beside the old one as it was",
    () => {
      const order = take(vehicle("34 ABC 127"), { complaint: "Fren sesi" });
      const given = slip("intake-receipt", order);
      // Given on the day of the intake: one date is enough.
      expect(given).toContain("Kabul tarihi 18.12.2026");
      expect(given).not.toContain("Fiş tarihi");
      keep("intake-receipt", order);
      expect(slipsOf("intake-receipt", order).isChanged).toBe(false);

      clock = "2026-12-20T09:00:00.000Z";
      change(order, { complaint: "Fren ve direksiyon sesi" });
      const { slips, isChanged } = slipsOf("intake-receipt", order);
      expect(isChanged).toBe(true);
      expect(slips.map((each) => each.issuedOn)).toEqual(["2026-12-18"]);
      // Until a new one is asked for, the printout is the one given.
      expect(slip("intake-receipt", order)).toBe(given);
      const next = slip("intake-receipt", order, "A4", { slip: "new" });
      expect(next).toContain("Şikâyet Fren ve direksiyon sesi");
      expect(next).toContain("Kabul tarihi 18.12.2026");
      expect(next).toContain("Fiş tarihi 20.12.2026");
      expect(slipsOf("intake-receipt", order).slips).toHaveLength(1);

      keep("intake-receipt", order, { slip: "new" });
      const after = slipsOf("intake-receipt", order);
      expect(after.isChanged).toBe(false);
      expect(after.slips.map((each) => each.issuedOn)).toEqual([
        "2026-12-20",
        "2026-12-18",
      ]);
      expect(after.current).toBe(after.slips[0]?.slip);
      expect(slip("intake-receipt", order)).toBe(next);
      expect(
        slip("intake-receipt", order, "A4", { slip: after.slips[1]?.slip })
      ).toBe(given);
    },
    SLOW
  );

  it(
    "keeps a delivery slip once handed over; handed over anew it is another",
    () => {
      const order = take(vehicle("34 ABC 128"));
      keep("delivery-receipt", order);
      expect(slipsOf("delivery-receipt", order).current).toBeNull();
      deliver(world, order);
      const first = slip("delivery-receipt", order);
      keep("delivery-receipt", order);
      // The money taken since is no correction of the slip.
      expect(slipsOf("delivery-receipt", order).isChanged).toBe(false);
      valueOf(
        world.call("workorder.transition", {
          id: order,
          version: version(order),
          transition: "reopen",
          reason: "Ses sürüyor",
        })
      );
      change(order, { work_done: "Balata yeniden takıldı" });
      deliver(world, order);
      expect(slip("delivery-receipt", order)).toContain("Balata yeniden");
      const { slips, isChanged } = slipsOf("delivery-receipt", order);
      expect([slips.length, isChanged]).toEqual([1, false]);
      expect(
        slip("delivery-receipt", order, "A4", { slip: slips[0]?.slip })
      ).toBe(first);
    },
    SLOW
  );

  it(
    "keeps a custody slip of each kind, never a pick list; its bin is where it lies now",
    () => {
      const { id: item, label } = valueOf<{ id: string; label: string }>(
        world.call("safekeeping.item.receive", {
          account: owner.id,
          type: "general",
          description: "Bagaj kutusu",
          pieces: 1,
        })
      );
      const paper = "safekeeping-receipt";
      keep(paper, item, {}, "A5");
      keep(paper, item, {}, "A5:pick");
      valueOf(world.call("safekeeping.bin.save", { code: "R-07" }));
      valueOf(
        world.call("safekeeping.place", { binScan: "R-07", labelScan: label })
      );
      expect(slip(paper, item, "A5")).toContain("R-07");
      expect(slipsOf(paper, item, "A5").slips).toHaveLength(1);
      expect(slipsOf(paper, item, "A5:pick").slips).toEqual([]);
      expect(slipsOf(paper, item, "A5:release").slips).toEqual([]);
      expect(slipsOf("work-order", item)).toEqual({
        slips: [],
        current: null,
        isChanged: false,
      });
      expect(slipsOf("bilinmeyen", item).slips).toEqual([]);
    },
    SLOW
  );

  it("is signed on every slip given, though the company once switched the boxes off", () => {
    const job = take(vehicle("34ABC123", { make: "Renault", model: "Clio" }));
    valueOf(world.call("core.document.choices.save", { signs: false }));
    const { id: item, label } = valueOf<{ id: string; label: string }>(
      world.call("safekeeping.item.receive", {
        account: owner.id,
        type: "general",
        description: "Bagaj kutusu",
        pieces: 1,
      })
    );
    valueOf(world.call("safekeeping.release", { item, labelScan: label }));
    const custody = "safekeeping-receipt";
    for (const [output, record, papers] of [
      ["intake-receipt", job, ["A4", "A5", "receipt-80"]],
      ["delivery-receipt", job, ["A4", "A5", "receipt-80"]],
      ["service-report", job, ["A4"]],
      [custody, item, ["A5", "receipt-80", "A5:release", "receipt-80:release"]],
    ] as const)
      for (const paper of papers) {
        const html = sheet(output, record, paper);
        expect(
          html.match(/class="hd-signs"/g),
          `${output} ${paper}`
        ).toHaveLength(1);
        expect(html).toMatch(/hd-sign__title">Teslim eden</);
        expect(html).toMatch(/hd-sign__title">Teslim alan</);
        expect(html).not.toMatch(/class="[^"]*hd-without-signs/);
      }
    expect(
      valueOf<{ offered: string[] }>(
        world.call("core.document.choices", undefined)
      ).offered
    ).not.toContain("signs");
  });

  it("follows the company's document choices, but keeps its phone on a slip given", () => {
    valueOf(
      world.call("shell.company.save", {
        name: "Örnek Servis",
        phone: "02161234567",
      })
    );
    const job = take(vehicle("34ABC123", { make: "Renault", model: "Clio" }));
    keep("intake-receipt", job);
    const choices = valueOf<{ offered: string[] }>(
      world.call("core.document.choices", undefined)
    );
    expect(choices.offered).toEqual(["logo", "phone", "photos", "note"]);
    valueOf(
      world.call("core.document.choices.save", {
        phone: false,
        note: "Bizi seçtiğiniz için teşekkürler.",
      })
    );
    const firm = /0216 123 45 67/;
    expect(slip("work-order", job)).not.toMatch(firm);
    expect(slip("work-order", job)).toContain("Bizi seçtiğiniz");
    expect(slip("delivery-receipt", job)).toMatch(firm);
    // Given before the choice: printed as it was.
    expect(slip("intake-receipt", job)).toMatch(firm);
    expect(slip("intake-receipt", job)).not.toContain("Bizi seçtiğiniz");
  });
});
