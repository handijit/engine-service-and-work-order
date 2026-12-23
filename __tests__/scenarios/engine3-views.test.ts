import { readdirSync, readFileSync } from "node:fs";

import { SETTINGS_SECTION_NAMES } from "@handijitcom/app-kit/react";
import {
  appointmentStatus,
  approvalStatus,
  defineServiceProgram,
  hasModule,
  invoiceStatus,
  lineApprovalStatus,
  partWaitStatus,
  purchaseOrderStatus,
  recallStatus,
  safekeepingStatus,
  SERVICE_BRIDGE_EXTRA,
  SERVICE_EXTENSION_CHANNELS,
  SERVICE_NAV,
  intakeOf,
  objectIdentity,
  SERVICE_PROFILE_MODULES,
  serviceShell,
  workOrderStatus,
  workOrderTransitions,
} from "@handijitcom/engine-service-and-work-order";
import { SERVICE_SAMPLE_SCRIPT } from "@handijitcom/engine-service-and-work-order/sqlite";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { orderSetup, partCard, partLine } from "../support/parts";
import { refusalOf, rowOf, save, SLOW, valueOf } from "../support/world";

type Page<T> = { rows: T[]; total: number };

/** A screen's source (lib/react is measured in a built program; its shape is guarded here). */
const screen = (name: string): string =>
  readFileSync(new URL(`../../lib/react/${name}`, import.meta.url), "utf8");

const PROFILE = {
  sector: "test",
  terms: {},
  menu: ["today", "work-orders", "staff", "reports"] as const,
  intake: {
    title: "Cihaz kabul",
    codeLabel: "Seri no",
    codePlaceholder: "SN1",
    isVehicle: false,
    finishLabel: "Servis fişini aç",
  },
  customerTabs: ["customers"] as const,
  modules: [],
};

// Engine 3.0's pure surface: the profile's checks and the status colours by meaning.
describe("engine 3.0: the program's profile and the status colours", () => {
  it("keeps Bugün first and Raporlar last, no item twice, and no limit on the items", () => {
    expect(
      defineServiceProgram({ ...PROFILE, menu: [...PROFILE.menu] }).menu
    ).toEqual(PROFILE.menu);
    // Guard (7.0): the sidebar has no limit; nine items and more are a valid menu.
    const nine = [
      "today",
      "intake",
      "work-orders",
      "workshop",
      "day-plan",
      "customers",
      "parts",
      "billing",
      "staff",
      "reports",
    ] as const;
    expect(defineServiceProgram({ ...PROFILE, menu: nine }).menu).toEqual(nine);
    expect(() =>
      defineServiceProgram({ ...PROFILE, menu: ["reports", "today"] })
    ).toThrow(/first menu item/);
    expect(() =>
      defineServiceProgram({ ...PROFILE, menu: ["today", "parts"] })
    ).toThrow(/last menu item/);
    expect(() =>
      defineServiceProgram({
        ...PROFILE,
        menu: ["today", "parts", "parts", "staff", "reports"],
      })
    ).toThrow(/twice/);
    // The staff is a record of its own, with or without the Personel module (TASARIM section 2).
    expect(() =>
      defineServiceProgram({ ...PROFILE, menu: ["today", "reports"] })
    ).toThrow(/menu has staff/);
  });

  it("fixes the modules at build time: no switch, a module's menu item only with it", () => {
    // Guard (7.0): no feature switches; a profile names its modules and the screens ask `has`.
    const profile = defineServiceProgram({
      ...PROFILE,
      modules: ["commission", "personnel"],
      menu: ["today", "staff", "reports"],
    });
    expect(hasModule(profile, "commission")).toBe(true);
    expect(hasModule(profile, "safekeeping")).toBe(false);
    expect(Object.isFrozen(profile.modules)).toBe(true);
    expect(SERVICE_PROFILE_MODULES).toEqual([
      "safekeeping",
      "commission",
      "personnel",
      "approval",
      "warranty",
      "faults",
      "measurements",
    ]);
    // The usta primi is Personel's (7.0): a profile with the prim has Personel.
    expect(() =>
      defineServiceProgram({ ...PROFILE, modules: ["commission"] })
    ).toThrow(/commission needs the module personnel/);
    expect("features" in profile).toBe(false);
    expect(() =>
      defineServiceProgram({ ...PROFILE, modules: ["feedback" as never] })
    ).toThrow(/no module "feedback"/);
    expect(() =>
      defineServiceProgram({
        ...PROFILE,
        modules: ["personnel", "personnel"],
      })
    ).toThrow(/a module twice/);
    // Rafta bekleyenler belongs to safekeeping: without the module the program has no such item.
    expect(() =>
      defineServiceProgram({
        ...PROFILE,
        menu: ["today", "storage", "staff", "reports"],
      })
    ).toThrow(/storage needs the module safekeeping/);
    expect(
      defineServiceProgram({
        ...PROFILE,
        modules: ["safekeeping"],
        menu: ["today", "storage", "staff", "reports"],
      }).menu
    ).toEqual(["today", "storage", "staff", "reports"]);
    // Every menu item has its screen: Gönderimler is the external service's.
    expect(
      defineServiceProgram({
        ...PROFILE,
        menu: ["today", "shipments", "staff", "reports"],
      }).menu
    ).toEqual(["today", "shipments", "staff", "reports"]);
    // 12.0: Bugün's tiles are their modules'; a tyre set's intake is the tyre hotel's.
    expect(() =>
      defineServiceProgram({
        ...PROFILE,
        home: { tiles: ["inside", "approval"], nextUp: "work-orders" },
      })
    ).toThrow(/tile approval needs the module approval/);
    // A call-led program's tiles open their screens: Çağrılar, Gün planı, Müşteriler' reminders.
    const callLed = {
      ...PROFILE,
      menu: [
        "today",
        "calls",
        "day-plan",
        "customers",
        "staff",
        "reports",
      ] as const,
      customerTabs: ["customers", "recalls"] as const,
      home: {
        tiles: ["calls.urgent", "field.today", "calls.callback", "recalls"],
        nextUp: "work-orders",
      },
    } as const;
    expect(defineServiceProgram(callLed).home?.tiles).toEqual([
      "calls.urgent",
      "field.today",
      "calls.callback",
      "recalls",
    ]);
    expect(() =>
      defineServiceProgram({ ...callLed, menu: ["today", "staff", "reports"] })
    ).toThrow(/tile calls.urgent opens calls, which the program has not/);
    expect(() =>
      defineServiceProgram({ ...callLed, customerTabs: ["customers"] })
    ).toThrow(
      /tile recalls opens customers.recalls, which the program has not/
    );
    expect(() =>
      defineServiceProgram({
        ...PROFILE,
        intake: { ...PROFILE.intake, receives: "tyre-set" },
      })
    ).toThrow(/tyre set's intake needs the module safekeeping/);
    expect(
      defineServiceProgram({
        ...PROFILE,
        modules: ["safekeeping"],
        intake: { ...PROFILE.intake, receives: "tyre-set" },
        home: { tiles: ["storage.out", "storage.free"], nextUp: "storage" },
      }).home?.tiles
    ).toEqual(["storage.out", "storage.free"]);
    // A program whose job starts with a call has no intake: no Kabul in its menu, its objects'
    // identity a serial number.
    const devices = defineServiceProgram({
      ...PROFILE,
      intake: undefined,
      menu: ["today", "customers", "staff", "reports"],
    } as never);
    expect(objectIdentity(devices)).toEqual({
      codeLabel: "Seri no",
      isVehicle: false,
    });
    expect(objectIdentity(PROFILE)).toEqual({
      codeLabel: PROFILE.intake?.codeLabel,
      isVehicle: PROFILE.intake?.isVehicle,
    });
    expect(() =>
      defineServiceProgram({
        ...PROFILE,
        intake: undefined,
        menu: ["today", "intake", "staff", "reports"],
      } as never)
    ).toThrow(/intake needs the intake/);
    // What is kept in custody comes in with the intake: its screens always find it.
    expect(() =>
      defineServiceProgram({
        ...PROFILE,
        intake: undefined,
        modules: ["safekeeping"],
        menu: ["today", "customers", "staff", "reports"],
      } as never)
    ).toThrow(/safekeeping needs the intake/);
    expect(intakeOf(PROFILE)).toBe(PROFILE.intake);
    expect(() => intakeOf(devices)).toThrow(/no intake/);
  });

  it("colours every status by its meaning and says an unknown one as it is", () => {
    expect(workOrderStatus("awaiting_parts")).toEqual({
      label: "Parça bekliyor",
      tone: "warning",
    });
    expect(workOrderStatus("completed").tone).toBe("success");
    expect(workOrderStatus(null)).toEqual({ label: "–", tone: "neutral" });
    // The work under way in the sector's word (a tyre hotel's "Montajda"), the engine's without.
    expect(workOrderStatus("in_progress")).toEqual({
      label: "Onarımda",
      tone: "info",
    });
    expect(
      workOrderStatus("in_progress", (key) =>
        key === "workOrder.inProgress" ? "Montajda" : key
      )
    ).toEqual({ label: "Montajda", tone: "info" });
    expect(workOrderStatus("completed", () => "Montajda").label).toBe("Hazır");
    expect(workOrderStatus("other")).toEqual({
      label: "other",
      tone: "neutral",
    });
    expect(approvalStatus("locked").tone).toBe("danger");
    expect(lineApprovalStatus("pending").tone).toBe("warning");
    expect(partWaitStatus("to_order").tone).toBe("warning");
    expect(safekeepingStatus("stored").tone).toBe("info");
    expect(invoiceStatus("final").label).toBe("Kesildi");
    expect(purchaseOrderStatus("closed").tone).toBe("success");
    expect(appointmentStatus("no_show").tone).toBe("danger");
    expect(recallStatus("listed").label).toBe("Aranacak");
  });

  it("names the extension's channels for the preload and keeps the engine's flows and menu", () => {
    expect(Object.keys(SERVICE_BRIDGE_EXTRA.invoke)).toEqual([
      ...SERVICE_EXTENSION_CHANNELS,
    ]);
    expect(workOrderTransitions("field").map((step) => step.key)).toContain(
      "set_out"
    );
    const shell = serviceShell(["shell", "core"]);
    expect(
      shell.sectorItem?.({ id: "x", label: "X", items: [] } as never)
    ).toEqual({
      id: "sector:x",
      label: "X",
      module: "shell",
    });
  });
});

describe("no complaints (7.0.0, ORTAK section 14)", () => {
  it("has no Şikâyetler menu item, customer tab or screen", () => {
    expect(
      SERVICE_NAV.flatMap((group) => group.items).filter(
        (item) => item.id === "feedback" || item.module === "feedback"
      )
    ).toEqual([]);
    expect(screen("pages/customers.tsx")).not.toMatch(/complaints|feedback/u);
    expect(screen("program.tsx")).not.toMatch(/"feedback|feedback\./u);
  });
});

// The order rules of TASARIM §6: a table with its toolbar and totals is
// one TableCard; nothing stands bare on the page ground. The screens run in a built program (qa
// measures them); their shape is guarded here.
describe("the order rules (a card, print in sight) in the engine's screens", () => {
  /** The sources between an opening tag and its closing one, for each occurrence. */
  const blocks = (source: string, tag: string): string[] =>
    source
      .split(`<${tag}`)
      .slice(1)
      .map((part) => part.split(`</${tag}>`)[0] ?? "");

  it("draws the work order's Kalemler as one TableCard with the row that adds a line and the totals", () => {
    const [card = ""] = blocks(
      screen("pages/work-order-lines.tsx"),
      "TableCard"
    );
    expect(card).toContain("<DataTable<Line>");
    expect(card).toMatch(/<LineRow/u);
    expect(card).toMatch(/totals=\{\s*<TotalsList/u);
    // While the job is in the workshop: Parça bekliyor (ux/oto-servis.md 1.7).
    expect(screen("pages/work-order.tsx")).toMatch(
      /toolbar: \([\s\S]{0,300}Parça bekliyor/u
    );
  });

  it("puts every small list of a page in a TableCard, its add button in the top bar", () => {
    const lists = {
      "pages/work-types.tsx": "Yeni iş türü",
      "pages/prim-rules.tsx": "Yeni prim kuralı",
      "pages/priority-rules.tsx": "Yeni kural",
      "pages/settings-sections.tsx": "Yeni blok",
      "pages/faults.tsx": "Yeni marka",
    };
    for (const [file, button] of Object.entries(lists)) {
      const source = screen(file);
      const cards = blocks(source, "TableCard").filter((card) =>
        card.includes("<DataTable")
      );
      expect(cards).toHaveLength(source.split("<DataTable").length - 1);
      expect(
        [...source.matchAll(/<PanelAdd\s+label="([^"]+)"/gu)].map(
          (found) => found[1]
        )
      ).toEqual([button]);
      // The top bar's button is the one primary: a card has none of its own.
      expect(cards.join("")).not.toContain("UIVariant.PRIMARY");
    }
    expect(screen("pages/prim-rules.tsx")).toContain('"commission.rule:list"');
  });

  it("keeps in Ayarlar only what belongs to the program (TASARIM section 2, the closed list)", () => {
    const source = screen("pages/settings.tsx");
    const page = source.slice(source.indexOf("<SettingsPage"));
    // app-kit gives every section its name and place; an id outside its list is a type error.
    expect(
      [
        ...page.matchAll(
          /^ {10}id: (?:"(\w+)"|LICENSE_SECTION)|\{ id: "(\w+)"/gmu
        ),
      ].map((found) => found[1] ?? found[2] ?? "license")
    ).toEqual([
      "company",
      "documents",
      "messages",
      "transfer",
      "backup",
      "sample",
      "license",
    ]);
    // İçe aktarma is app-kit's page over the engine's own records and answers.
    expect(source).toMatch(
      /<EngineProvider[\s\S]*records=\{SERVICE_RECORDS[\s\S]*<ImportScreen \/>/u
    );
  });

  it("sends no text to a section Ayarlar has not", () => {
    const files = readdirSync(new URL("../../lib", import.meta.url), {
      recursive: true,
      encoding: "utf8",
    }).filter((name) => /\.tsx?$/u.test(name));
    const sent = files.flatMap((name) =>
      [
        ...readFileSync(new URL(`../../lib/${name}`, import.meta.url), "utf8")
          .replace(/[\s*]+/gu, " ")
          .matchAll(/Ayarlar\s*(?:>|›|&gt;)[\s/*]*([\p{L} ]+)/gu),
      ].map((found) => (found[1] ?? "").trim())
    );
    expect(sent.length).toBeGreaterThan(5);
    // The names are app-kit's; the program has no document series and no devices there.
    const { series, devices, ...shown } = SETTINGS_SECTION_NAMES;
    expect([series, devices]).not.toContain(undefined);
    const names = Object.values(shown);
    expect(
      sent.filter((text) => !names.some((name) => text.startsWith(name)))
    ).toEqual([]);
  });

  it("keeps each print action findable by app-kit's rule: id print or Yazdır / PDF in its label", () => {
    const isPrint = (id: string, label: string): boolean =>
      id === "print" || /yazdır|\bpdf\b/iu.test(label);
    const workOrder = screen("pages/work-order.tsx");
    expect(workOrder).toMatch(
      /id: "print",\s*label: `\$\{term\("workOrder"\)\} yazdır`/u
    );
    expect(screen("pages/billing.tsx")).toMatch(
      /id: "print",\s*label: "Yazdır"/u
    );
    expect(screen("pages/customers.tsx")).toContain(
      'label: "Bu ayın servis dökümünü yazdır"'
    );
    expect(screen("pages/customers.tsx")).toContain(
      'label: "Arama listesini yazdır"'
    );
    expect(isPrint("period", "Bu ayın servis dökümünü yazdır")).toBe(true);
    expect(isPrint("call-list", "Arama listesini yazdır")).toBe(true);
  });
});

describe("engine 3.0: the screens' views", () => {
  it(
    "lists work orders with their names, searched by number, plate, customer or phone, counted by state",
    () => {
      const world = createTestWorld({
        sector: { sample: SERVICE_SAMPLE_SCRIPT } as never,
        now: () => Date.parse("2026-12-15T09:00:00.000Z"),
      });
      try {
        valueOf(world.call("sample.load", {}));
        const all = valueOf<
          Page<{
            id: string;
            code: string;
            customerId: string;
            objectId: string;
            customer: string;
            objectCode: string;
            objectName: string;
          }>
        >(world.call("workorder.view.list", { limit: 500 }));
        expect(all.total).toBeGreaterThan(10);
        const first = all.rows[0] as (typeof all.rows)[number];
        expect(first.customer).not.toBe("");
        expect(first.objectName).not.toBe("");
        const counts = valueOf<Record<string, number>>(
          world.call("workorder.view.counts", {})
        );
        expect(counts.all).toBe(all.total);
        const open = valueOf<Page<unknown>>(
          world.call("workorder.view.list", { statuses: ["open"], limit: 500 })
        );
        expect(open.total).toBe(counts.open ?? 0);
        expect(
          valueOf<Page<{ code: string }>>(
            world.call("workorder.view.list", { search: first.code })
          ).rows[0]?.code
        ).toBe(first.code);
        expect(
          valueOf<Page<unknown>>(
            world.call("workorder.view.list", { search: first.objectCode })
          ).total
        ).toBeGreaterThan(0);
        expect(
          valueOf<Page<unknown>>(
            world.call("workorder.view.list", { search: "905329000003" })
          ).total
        ).toBeGreaterThan(0);
        expect(
          valueOf<Page<unknown>>(
            world.call("workorder.view.list", { account: first.customerId })
          ).total
        ).toBeGreaterThan(0);
        expect(
          valueOf<Page<unknown>>(
            world.call("workorder.view.list", { object: first.objectId })
          ).total
        ).toBeGreaterThan(0);

        const objects = valueOf<
          Page<{
            id: string;
            owner: string;
            ownerId: string;
            lastVisit: string | null;
          }>
        >(world.call("workorder.view.objects", { limit: 500 }));
        expect(objects.total).toBeGreaterThan(0);
        const owned = objects.rows.find(
          (row) => row.ownerId !== null
        ) as (typeof objects.rows)[number];
        expect(
          valueOf<Page<{ id: string }>>(
            world.call("workorder.view.objects", { owner: owned.ownerId })
          ).rows.map((row) => row.id)
        ).toContain(owned.id);
        expect(
          valueOf<Page<unknown>>(
            world.call("workorder.view.objects", {
              search: owned.owner.split(" ")[0],
            })
          ).total
        ).toBeGreaterThan(0);

        // A collection made from an invoice of the sample is listed with its customer.
        const invoices = world.call("billing.invoice:list", { limit: 50 }) as {
          rows: { id: string; open_amount: number; status: string }[];
        };
        const unpaid = invoices.rows.find(
          (row) => row.open_amount > 0 && row.status !== "draft"
        );
        if (unpaid !== undefined)
          valueOf(
            world.call("billing.payment.collect", {
              invoice: unpaid.id,
              amount: unpaid.open_amount,
              method: "cash",
            })
          );
        const movements = valueOf<
          Page<{ product: string; direction: number; workOrder: string | null }>
        >(world.call("workorder.view.stockMovements", { limit: 50 }));
        expect(movements.total).toBeGreaterThan(0);
        // A part given to a work order names it as the movement's document.
        expect(movements.rows.some((row) => row.workOrder !== null)).toBe(true);
        const named = movements.rows[0]?.product.slice(0, 4) ?? "";
        expect(
          valueOf<Page<unknown>>(
            world.call("workorder.view.stockMovements", { search: named })
          ).total
        ).toBeGreaterThan(0);
        const collections = valueOf<Page<{ customer: string }>>(
          world.call("workorder.view.collections", { limit: 50 })
        );
        expect(collections.total).toBeGreaterThan(0);
        expect(
          valueOf<Page<unknown>>(
            world.call("workorder.view.collections", { search: "zzzz" })
          ).total
        ).toBe(0);
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "answers a work order's invoices, a short search and a refused request",
    async () => {
      const world = createTestWorld({
        sector: { sample: SERVICE_SAMPLE_SCRIPT } as never,
        now: () => Date.parse("2026-12-15T09:00:00.000Z"),
      });
      try {
        valueOf(world.call("sample.load", {}));
        const invoices = world.call("billing.invoice:list", { limit: 5 }) as {
          rows: { work_order: string }[];
        };
        const order = invoices.rows[0]?.work_order as string;
        const own = world.call("billing.invoice:list", {
          filters: { "work-order": [order] },
        }) as { rows: { work_order: string }[] };
        expect(own.rows.every((row) => row.work_order === order)).toBe(true);
        expect(
          valueOf<Page<unknown>>(
            world.call("workorder.view.list", { search: "Al" })
          ).total
        ).toBeGreaterThanOrEqual(0);
        await expect(
          world.data.request({
            type: "copy-to",
            path: "/nonexistent/x/y.sqlite",
          } as never)
        ).rejects.toThrow();
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it("answers empty views where the vehicle and billing modules are off", () => {
    const world = createTestWorld({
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
      ],
    });
    try {
      expect(
        valueOf<Page<unknown>>(world.call("workorder.view.objects", {})).total
      ).toBe(0);
      expect(
        valueOf<Page<unknown>>(world.call("workorder.view.collections", {}))
      ).toEqual({ rows: [], total: 0 });
    } finally {
      world.close();
    }
  });

  it(
    "reads a work order's head, a form's fields and a part line's stock; makes the company of a new file",
    () => {
      const world = createTestWorld();
      try {
        const company = valueOf<{ name: string; version: number }>(
          world.call("shell.company.save", { phone: "0532 000 00 00" })
        );
        expect(company.name).toBe("Firmam");
        valueOf(world.call("shell.company.save", { name: "Yeni Servis" }));
        expect(
          valueOf<{ name: string }>(
            world.call("shell.company.save", { phone: "0532 111 22 33" })
          ).name
        ).toBe("Yeni Servis");

        const { type, account } = orderSetup(world);
        const order = save(world, "workorder.work-order", {
          type: type.id,
          account: account.id,
        });
        expect(
          valueOf<{ customer: { name: string } }>(
            world.call("workorder.head", { id: order.id })
          ).customer.name
        ).toBe("Ayşe Yılmaz");
        const card = partCard(world, "P1");
        const line = partLine(world, order.id, card.id, 10_000);
        const options = valueOf<{ tracking: string; missing: number }>(
          world.call("parts.line.stockOptions", { line })
        );
        expect(options.tracking).toBe("none");

        const made = valueOf<{ id: string }>(
          world.call("forms.template.fields.save", {
            code: "K1",
            name: "Kabul",
            kind: "intake",
            fields: [{ code: "f", label: "Soru", section: "", kind: "yes_no" }],
          })
        );
        expect(
          valueOf<{ fields: unknown[] }>(
            world.call("forms.template.fields.get", { id: made.id })
          ).fields
        ).toHaveLength(1);
        expect(
          refusalOf(
            world.call("forms.template.fields.get", {
              id: "01a276b0-0000-7000-8000-000000000000",
            })
          ).code
        ).toBe("NOT_FOUND");
        expect(rowOf(world.call("workorder.work-order:get", order.id)).id).toBe(
          order.id
        );
        // A printout asked for without parameters (a work order from its page).
        expect(
          valueOf<{ html: string }>(
            world.call("outputs.render", {
              output: "work-order",
              record: order.id,
            })
          ).html
        ).toContain("IE");
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
