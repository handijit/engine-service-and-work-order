import {
  addedQualityClasses,
  modelFits,
  modelKey,
  qualityClassesOf,
  serviceTexts,
  termGaps,
  termOf,
} from "@handijitcom/engine-service-and-work-order";
import {
  SERVICE_SAMPLE_DATA,
  workshopSampleScript,
} from "@handijitcom/engine-service-and-work-order/sqlite";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  deliver,
  refusalOf,
  rowOf,
  save,
  SLOW,
  valueOf,
} from "../support/world";

const textOf = (html: string): string =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** A phone repair's words and lists (the telefon tamiri sector's shape). */
const PHONE_TERMS = {
  object: "Cihaz",
  "object.plural": "Cihazlar",
  "object.acc": "cihazı",
  workOrder: "Onarım",
  "workOrder.plural": "Onarımlar",
  "workOrder.acc": "onarımı",
  "workOrder.gen": "onarımın",
  "workOrder.dat": "onarıma",
  "workOrder.abl": "onarımdan",
  "workOrder.document": "ONARIM FİŞİ",
  resource: "Teknisyen",
  "resource.plural": "Teknisyenler",
  "resource.acc": "teknisyeni",
};
type Job = (typeof SERVICE_SAMPLE_DATA.jobs)[number];

const PHONE_CLASSES = [
  { code: "original", label: "Orijinal", supportDays: 180 },
  { code: "service_pack", label: "Servis paketi", supportDays: 180 },
  { code: "equivalent", label: "Muadil", supportDays: 90 },
];

let world: TestWorld;
let now = Date.parse("2026-12-01T09:00:00.000Z");
beforeEach(() => {
  now = Date.parse("2026-12-01T09:00:00.000Z");
  world = createTestWorld({
    now: () => now,
    sector: {
      terms: PHONE_TERMS,
      settings: {
        "catalog.qualityClasses": PHONE_CLASSES,
        "asset.imeiTypes": ["TELEFON"],
      },
    },
  });
});
afterEach(() => {
  world.close();
});

/** A phone type, its owner and a phone of it; the ids. */
const phone = (code = "35 209900 176148 1") => {
  const type = save(world, "asset.type", {
    code: "TELEFON",
    name: "Telefon",
    identity_label: "IMEI ya da seri no",
  });
  const owner = save(world, "party.account", {
    name: "Ayşe Yılmaz",
    kind: "individual",
  });
  const device = save(world, "asset.object", {
    type: type.id,
    code,
    name: "Apple iPhone 13",
    status: "active",
    owner: owner.id,
  });
  const work = save(world, "workorder.type", {
    code: "EKRAN",
    name: "Ekran",
  });
  return { type: type.id, owner: owner.id, device: device.id, work: work.id };
};

const render = (
  output: string,
  record: string,
  params?: Record<string, unknown>
): string =>
  textOf(
    valueOf<{ html: string }>(
      world.call("outputs.render", {
        output,
        record,
        ...(params === undefined ? {} : { params }),
      })
    ).html
  );

describe("a phone repair's device, model prices and support periods", () => {
  it(
    "keeps an IMEI bare once its check digit holds, refuses a wrong one, keeps a serial as typed",
    () => {
      const { type, device } = phone();
      expect(rowOf(world.call("asset.object:get", device)).code).toBe(
        "352099001761481"
      );
      // A wrong one is kept as it was typed: the counter is told, never stopped.
      expect(
        save(world, "asset.object", {
          type,
          code: "35-209900-176148-0",
          status: "active",
        }).code
      ).toBe("35-209900-176148-0");
      expect(
        rowOf(
          world.call(
            "asset.object:get",
            save(world, "asset.object", {
              type,
              code: "F2LXK0ABC",
              status: "active",
            }).id
          )
        ).code
      ).toBe("F2LXK0ABC");
      // A type outside `asset.imeiTypes` keeps any code as typed.
      const other = save(world, "asset.type", {
        code: "TABLET2",
        name: "Saat",
        identity_label: "Seri no",
      });
      expect(
        save(world, "asset.object", {
          type: other.id,
          code: "12345",
          status: "active",
        }).code
      ).toBe("12345");
      // The intake finds the phone by its IMEI typed with its groups.
      const found = valueOf<{
        objects: { object: { id: string }; support: unknown }[];
      }>(world.call("intake.start", { code: "35-209900-176148-1" }));
      expect(found.objects.map((each) => each.object.id)).toEqual([device]);
      expect(found.objects[0]?.support).toBeNull();
    },
    SLOW
  );

  it(
    "brings a model price's part inside its price, and makes a job already open the repair's free return",
    () => {
      const { device, work } = phone();
      const part = save(world, "catalog.product", {
        code: "EKR13",
        name: "iPhone 13 ekran",
        kind: "stock",
        unit: "adet",
        sale_price: 30_000_000,
        purchase_price: 20_000_000,
        vat_rate: 2000,
        tracking: "none",
      }).id;
      const price = {
        name: "Ekran değişimi",
        model: "iPhone 13",
        qualityClass: "equivalent",
        price: 36_000_000,
        vatRate: 2000,
      };
      // Kept without its part first, as an earlier version's prices are.
      const screen = valueOf<string>(world.call("catalog.service.save", price));
      valueOf(
        world.call("catalog.service.save", {
          ...price,
          id: screen,
          isPackage: true,
          parts: [{ product: part, quantity: 10_000 }],
        })
      );
      const job = (): string =>
        valueOf<{ workOrder: { id: string } }>(
          world.call("intake.finish", { object: device, type: work })
        ).workOrder.id;
      const add = (order: string): void => {
        valueOf(
          world.call("workorder.line.addService", {
            workOrder: order,
            service: screen,
          })
        );
      };
      const linesOf = (order: string) =>
        valueOf<{
          lines: { description: string; unitPrice: number }[];
          amount: { gross: number };
        }>(world.call("workorder.line.list", { workOrder: order }));
      const first = job();
      const makeReturn = (order: string) =>
        world.call("warranty.returnJob.set", { workOrder: order });
      // Nothing repaired before: there is no repair to come back from.
      expect(refusalOf(makeReturn(first)).reason).toBe("noSupport");
      add(first);
      expect(linesOf(first).lines.map((line) => line.description)).toEqual(
        expect.arrayContaining([
          "Ekran değişimi",
          "iPhone 13 ekran (fiyata dahil)",
        ])
      );
      expect(linesOf(first).amount.gross).toBe(360_000);
      deliver(world, first);
      expect(
        world.read("SELECT SUM(direction * quantity) AS n FROM stock_movement")
      ).toEqual([{ n: -10_000 }]);

      now = Date.parse("2026-12-20T09:00:00.000Z");
      const second = job();
      add(second);
      valueOf(makeReturn(second));
      expect(
        rowOf(world.call("workorder.work-order:get", second)).coverage_type
      ).toBe("free_revisit");
      expect(linesOf(second).amount.gross).toBe(0);
      expect(
        refusalOf(makeReturn("01a26e49-0000-7000-8000-000000000000")).code
      ).toBe("NOT_FOUND");
    },
    SLOW
  );

  it(
    "prices a repair by model and class, adds it with its class, supports it for the class's days and prints it so",
    () => {
      const { device, work, owner } = phone();
      // A model price: a Hizmet card with its model and its part's quality class.
      const screen = valueOf<string>(
        world.call("catalog.service.save", {
          name: "Ekran değişimi",
          model: "iPhone 13",
          qualityClass: "original",
          price: 75_000_000,
          vatRate: 2000,
        })
      );
      const other = valueOf<string>(
        world.call("catalog.service.save", {
          name: "Ekran değişimi",
          model: "iPhone 13 Pro",
          qualityClass: "equivalent",
          supportDays: 60,
          price: 40_000_000,
          vatRate: 2000,
        })
      );
      const free = valueOf<string>(
        world.call("catalog.service.save", {
          name: "Yazılım güncelleme",
          price: 5_000_000,
          vatRate: 2000,
        })
      );
      type Price = {
        id: string;
        version: number;
        model: string | null;
        qualityClass: string | null;
        supportDays: number | null;
        fits: boolean;
      };
      const list = (input: object) =>
        valueOf<{ rows: Price[] }>(world.call("catalog.service.list", input))
          .rows;
      // The device's own model first; "iPhone 13 Pro" is not an "iPhone 13".
      expect(
        list({ device: "Apple iPhone 13" }).map((row) => [row.id, row.fits])
      ).toEqual([
        [screen, true],
        [other, false],
        [free, false],
      ]);
      expect(list({ search: "13 pro" }).map((row) => row.id)).toEqual([other]);
      const saved = list({}).find((row) => row.id === other) as Price;
      expect(saved).toMatchObject({
        model: "iPhone 13 Pro",
        qualityClass: "equivalent",
        supportDays: 60,
      });
      // A model emptied leaves the card's other codes; the card is any model's again.
      valueOf(
        world.call("catalog.service.save", {
          id: other,
          version: saved.version,
          name: "Ekran değişimi",
          model: "",
          price: 40_000_000,
          vatRate: 2000,
        })
      );
      expect(list({}).find((row) => row.id === other)?.model).toBeNull();
      // A part of the phone's own class (a sector's class saves on a card).
      const battery = save(world, "catalog.product", {
        code: "BAT13",
        name: "iPhone 13 batarya",
        kind: "stock",
        unit: "adet",
        sale_price: 12_000_000,
        purchase_price: 7_000_000,
        vat_rate: 2000,
        tracking: "none",
        quality_class: "service_pack",
      });
      expect(battery.quality_class).toBe("service_pack");

      // Intake with the screen lock; the fields kept with the order and changed there.
      const intake = valueOf<{
        workOrder: { id: string; code: string };
        prints: { output: string }[];
      }>(
        world.call("intake.finish", {
          object: device,
          type: work,
          complaint: "Ekran kırık",
          fields: { screen_lock: " 1234 ", accessories: "" },
        })
      );
      const order = intake.workOrder.id;
      expect(
        valueOf(world.call("workorder.fields.get", { workOrder: order }))
      ).toEqual({ screen_lock: "1234" });
      expect(
        valueOf(
          world.call("workorder.fields.save", {
            workOrder: order,
            fields: { screen_lock: "L deseni", accessories: "Kılıf" },
          })
        )
      ).toEqual({ accessories: "Kılıf", screen_lock: "L deseni" });
      expect(
        valueOf(
          world.call("workorder.fields.save", {
            workOrder: order,
            fields: { screen_lock: "L deseni", accessories: " " },
          })
        )
      ).toEqual({ screen_lock: "L deseni" });
      expect(
        refusalOf(
          world.call("workorder.fields.save", {
            workOrder: order,
            fields: { "Ekran kilidi": "1" },
          })
        ).code
      ).toBe("INVALID");
      expect(
        refusalOf(
          world.call("workorder.fields.get", {
            workOrder: "01a26e49-0000-7000-8000-000000000000",
          })
        ).code
      ).toBe("NOT_FOUND");

      // The reports name the work order in the sector's word.
      const groups = valueOf<{ module: string; label: string }[]>(
        world.call("dashboard.report.list")
      );
      expect(groups.find((group) => group.module === "workorder")?.label).toBe(
        "Onarım"
      );
      // The device label: its name in the frame and its IMEI, the order's number coded.
      const label = render("label", order, { kind: "workOrder" });
      expect(label).toContain("Apple iPhone 13");
      expect(label).toContain("IMEI 352099001761481");
      expect(label).not.toContain("km");
      // The slip has no meter for a phone (its type has none); the order's word on it.
      const slip = render("intake-receipt", order);
      expect(slip).toContain(`Onarım no ${intake.workOrder.code}`);
      expect(slip).not.toContain("Sayaç");

      // The model price on its own line with its class; a part of its own class beside it.
      valueOf(
        world.call("workorder.line.addService", {
          workOrder: order,
          service: screen,
        })
      );
      valueOf(
        world.call("workorder.line.add", {
          workOrder: order,
          product: battery.id,
          quantity: 10_000,
          deductStock: false,
        })
      );
      // Under way it has no support yet; handed over a week later it is supported from that day.
      expect(
        valueOf(world.call("warranty.supportPeriod.check", { object: device }))
      ).toBeNull();
      now = Date.parse("2026-12-08T09:00:00.000Z");
      deliver(world, order);
      const delivered = valueOf<{
        workOrder: { id: string };
        lines: { className: string; days: number }[];
      }>(world.call("warranty.supportPeriod.check", { object: device }));
      expect(delivered).toMatchObject({
        workOrder: { id: order },
        startedOn: "2026-12-08",
        until: "2027-06-06",
        daysLeft: 180,
        isActive: true,
      });
      expect(
        delivered.lines.map((line) => [line.className, line.days])
      ).toEqual([
        ["Orijinal", 180],
        ["Servis paketi", 180],
      ]);
      // The delivery slip prints each class and its days.
      const slipOut = render("delivery-receipt", order);
      expect(slipOut).toContain("Hizmet Miktar Kalite Destek (gün)");
      expect(slipOut).toContain("Ekran değişimi 1 Orijinal 180");
      expect(slipOut).toContain("iPhone 13 batarya 1 Servis paketi 180");
      expect(
        valueOf<{ title: string }>(
          world.call("outputs.render", { output: "work-order", record: order })
        ).title
      ).toBe("Onarım");
      // The list's last days; an object never repaired has none.
      const plain = save(world, "asset.object", {
        type: rowOf(world.call("asset.object:get", device)).type,
        code: "F17KX0ABC",
        status: "active",
        owner,
      });
      expect(
        valueOf(
          world.call("warranty.supportPeriod.list", {
            objects: [device, plain.id],
          })
        )
      ).toEqual({
        [device]: { until: "2027-06-06", daysLeft: 180, isActive: true },
      });
      expect(
        valueOf(
          world.call("warranty.supportPeriod.check", { object: plain.id })
        )
      ).toBeNull();
      // A device with a serial number and no name: its code in the label's frame, "Seri no".
      const serial = valueOf<{ workOrder: { id: string } }>(
        world.call("intake.finish", { object: plain.id, type: work })
      ).workOrder.id;
      expect(render("label", serial, { kind: "workOrder" })).toContain(
        "Seri no F17KX0ABC"
      );

      // Back within its support: a free return job of that repair, paid by nobody.
      now = Date.parse("2027-01-10T09:00:00.000Z");
      const again = valueOf<{
        objects: { support: { isActive: boolean; daysLeft: number } }[];
      }>(world.call("intake.start", { code: "352099001761481" }));
      expect(again.objects[0]?.support).toMatchObject({
        isActive: true,
        daysLeft: 147,
      });
      const back = valueOf<{ workOrder: { id: string } }>(
        world.call("intake.finish", {
          object: device,
          type: work,
          complaint: "Ekranda çizgi",
          supportReturn: true,
        })
      ).workOrder.id;
      const returned = rowOf(world.call("workorder.work-order:get", back));
      expect(returned).toMatchObject({
        type: work,
        complaint: "Ekranda çizgi",
        coverage_type: "free_revisit",
      });
      // A second return of the same repair with nothing written: no complaint.
      const bare = valueOf<{ workOrder: { id: string } }>(
        world.call("intake.finish", {
          object: device,
          type: work,
          supportReturn: true,
        })
      ).workOrder.id;
      expect(rowOf(world.call("workorder.work-order:get", bare))).toMatchObject(
        {
          complaint: null,
          coverage_type: "free_revisit",
        }
      );
      // Past its support: no free return.
      now = Date.parse("2027-07-01T09:00:00.000Z");
      expect(
        refusalOf(
          world.call("intake.finish", {
            object: device,
            type: work,
            supportReturn: true,
          })
        )
      ).toMatchObject({ code: "WRONG_STATUS", reason: "supportOver" });
      expect(
        valueOf<{ isActive: boolean; daysLeft: number }>(
          world.call("warranty.supportPeriod.check", { object: device })
        )
      ).toMatchObject({ isActive: false, daysLeft: -25 });
    },
    SLOW
  );

  it(
    "asks no support period without the warranty module",
    () => {
      world.close();
      world = createTestWorld({
        now: () => now,
        modules: [
          "core",
          "party",
          "attachments",
          "messaging",
          "catalog",
          "staff",
          "asset",
          "forms",
          "workorder",
          "billing",
          "planning",
          "outputs",
          "dashboard",
          "transfer",
          "sample",
          "shell",
          "intake",
          "parts",
        ],
        sector: { terms: PHONE_TERMS },
      });
      const { device, work } = phone("F2LXK0ABC");
      const found = valueOf<{ objects: { support: unknown }[] }>(
        world.call("intake.start", { code: "F2LXK0ABC" })
      );
      expect(found.objects[0]?.support).toBeNull();
      expect(
        refusalOf(
          world.call("intake.finish", {
            object: device,
            type: work,
            supportReturn: true,
          })
        ).reason
      ).toBe("supportOver");
      expect(
        refusalOf(
          world.call("warranty.supportPeriod.check", { object: device })
        ).code
      ).toBe("ENGINE_MODULE_OFF");
    },
    SLOW
  );
});

describe("a device's support periods", () => {
  it(
    "takes a part's own days, skips a class without days and keeps the longest period",
    () => {
      world.close();
      world = createTestWorld({
        now: () => now,
        sector: {
          terms: PHONE_TERMS,
          settings: {
            // Muadil's days left empty in Ayarlar: its parts are supported by no period.
            "catalog.qualityClasses": [
              { code: "original", label: "Orijinal", supportDays: 180 },
              { code: "equivalent", label: "Muadil", supportDays: null },
            ],
            "asset.imeiTypes": ["TELEFON"],
          },
        },
      });
      const { device, work } = phone();
      const part = (code: string, fields: Record<string, unknown>) =>
        save(world, "catalog.product", {
          code,
          name: code,
          kind: "stock",
          unit: "adet",
          sale_price: 1_000_000,
          purchase_price: 500_000,
          vat_rate: 2000,
          tracking: "none",
          ...fields,
        }).id;
      const ownDays = part("KABLO", { support_days: 30 });
      const original = part("EKRAN", { quality_class: "original" });
      const noDays = part("KAPAK", { quality_class: "equivalent" });
      const repair = (parts: readonly string[]): string => {
        const order = valueOf<{ workOrder: { id: string } }>(
          world.call("intake.finish", { object: device, type: work })
        ).workOrder.id;
        for (const product of parts)
          valueOf(
            world.call("workorder.line.add", {
              workOrder: order,
              product,
              quantity: 10_000,
              deductStock: false,
            })
          );
        deliver(world, order);
        return order;
      };
      const first = repair([ownDays, original, noDays]);
      // Ten days on, a repair whose only part holds 30 days: shorter than the first's.
      now = Date.parse("2026-12-11T09:00:00.000Z");
      repair([ownDays]);
      const period = valueOf<{
        workOrder: { id: string };
        until: string;
        lines: { className: string | null; days: number }[];
      }>(world.call("warranty.supportPeriod.check", { object: device }));
      expect(period.workOrder.id).toBe(first);
      expect(period.until).toBe("2027-05-30");
      expect(period.lines.map((line) => [line.className, line.days])).toEqual([
        [null, 30],
        ["Orijinal", 180],
      ]);
    },
    SLOW
  );
});

describe("a device workshop's sample with two technicians", () => {
  it(
    "books the coming days' appointments and the staff's entries in turn",
    () => {
      world.close();
      // A phone repair's modules: no reminders (no recall scan), Personel with the prim.
      world = createTestWorld({
        now: () => now,
        modules: [
          "core",
          "party",
          "attachments",
          "messaging",
          "catalog",
          "staff",
          "asset",
          "forms",
          "workorder",
          "billing",
          "planning",
          "outputs",
          "dashboard",
          "transfer",
          "sample",
          "shell",
          "intake",
          "parts",
          "warranty",
          "commission",
          "personnel",
        ],
        sector: {
          terms: PHONE_TERMS,
          settings: { "catalog.qualityClasses": PHONE_CLASSES },
          sample: workshopSampleScript({
            ...SERVICE_SAMPLE_DATA,
            // A job that changes a named part, one without a part, the others any part.
            jobs: [
              { ...(SERVICE_SAMPLE_DATA.jobs[0] as Job), part: "Buji" },
              { ...(SERVICE_SAMPLE_DATA.jobs[1] as Job), part: null },
              ...SERVICE_SAMPLE_DATA.jobs.slice(2),
            ],
            // The parts of one device model, and a maker's.
            partBrands: ["iPhone 13", "Samsung"],
            technicians: ["Emre Kaya", "Selin Acar"],
            vehicles: undefined,
            platePrefix: undefined,
            devices: [
              { type: "TELEFON", brand: "Apple", model: "iPhone 13" },
              { type: "TELEFON", brand: "Samsung", model: "Galaxy A54" },
              { type: "TELEFON", brand: "Oppo", model: "A78" },
            ],
            serialPrefix: "SN",
          }),
        },
      });
      save(world, "asset.type", {
        code: "TELEFON",
        name: "Telefon",
        identity_label: "IMEI ya da seri no",
      });
      valueOf(world.call("sample.load", {}));
      // Each device's part lines are its own model's or maker's; a job without a part has none.
      const parts = world.read<{ device: string; part: string; job: string }>(
        `SELECT o.name AS device, l.description AS part, t.name AS job
           FROM workorder_line l JOIN workorder_work_order w ON w.id = l.work_order_id
           JOIN asset_object o ON o.id = w.object_id JOIN workorder_type t ON t.id = w.type_id
          WHERE l.kind = 'part'`
      );
      for (const row of parts) {
        if (row.device === "Apple iPhone 13")
          expect(row.part).toMatch(/iPhone 13/u);
        if (row.device === "Samsung Galaxy A54")
          expect(row.part).toMatch(/Samsung/u);
        expect(row.job).not.toBe(SERVICE_SAMPLE_DATA.jobs[1]?.name);
      }
      expect(
        parts.some(
          (row) =>
            row.device === "Apple iPhone 13" &&
            row.job === SERVICE_SAMPLE_DATA.jobs[0]?.name &&
            row.part.startsWith("Buji iPhone 13")
        )
      ).toBe(true);
      expect(
        (
          world.call("planning.appointment:list", { limit: 10 }) as {
            rows: unknown[];
          }
        ).rows
      ).toHaveLength(3);
    },
    SLOW
  );
});

describe("the pure helpers of quality classes, models and words", () => {
  it("reads a setting's classes and the ones a sector adds", () => {
    expect(
      qualityClassesOf([
        ...PHONE_CLASSES,
        { code: "", label: "x", supportDays: 1 },
        { code: "a", label: 1, supportDays: 1 },
        { code: "b", label: "b", supportDays: -1 },
        { code: "c", label: "c", supportDays: 1.5 },
        { code: "d", label: "d", supportDays: "1" },
        null,
        "original",
      ])
    ).toEqual(PHONE_CLASSES);
    expect(qualityClassesOf({})).toEqual([]);
    expect(addedQualityClasses(PHONE_CLASSES)).toEqual(["service_pack"]);
    expect(addedQualityClasses(undefined)).toEqual([]);
  });

  it("matches a model by the device's name or its end", () => {
    expect(modelKey("  iPhone   13 ")).toBe("iphone 13");
    expect(modelFits("Apple iPhone 13", "iPhone 13")).toBe(true);
    expect(modelFits("IPHONE 13", "iPhone 13")).toBe(true);
    expect(modelFits("Apple iPhone 13 Pro", "iPhone 13")).toBe(false);
    expect(modelFits("Apple iPhone 13", " ")).toBe(false);
  });

  it("asks a renamed work order for its cases and its printout's title", () => {
    expect(termGaps({ workOrder: "Onarım" })).toEqual([
      "workOrder.plural",
      "workOrder.acc",
      "workOrder.gen",
      "workOrder.dat",
      "workOrder.abl",
      "workOrder.document",
    ]);
    expect(termGaps(PHONE_TERMS)).toEqual([]);
    const texts = serviceTexts({}, termOf(PHONE_TERMS));
    expect(texts.invoiceExists).toBe("Bu onarımın faturası zaten hazırlandı.");
    expect(texts.jobLocked).toBe(
      "Onarım teslim edilmiş. Değiştirmek için önce “Yeniden aç”ı seçin."
    );
  });
});

describe("a job of no device", () => {
  it("is nobody's free return", () => {
    const { work } = phone();
    const order = save(world, "workorder.work-order", {
      type: work,
      account: save(world, "party.account", {
        name: "Can Su",
        kind: "individual",
      }).id,
    });
    expect(
      refusalOf(world.call("warranty.returnJob.set", { workOrder: order.id }))
        .reason
    ).toBe("noSupport");
  });

  it("offers the device names written before, of the type asked", () => {
    const { device } = phone();
    const { type } = rowOf(world.call("asset.object:get", device));
    const names = (input: object): string[] =>
      valueOf<string[]>(
        world.call("workorder.view.known", { field: "name", ...input })
      );
    expect(names({ search: "iphone" })).toEqual(["Apple iPhone 13"]);
    expect(names({ type })).toEqual(["Apple iPhone 13"]);
    const other = save(world, "asset.type", { code: "TABLET", name: "Tablet" });
    expect(names({ type: other.id })).toEqual([]);
  });
});
