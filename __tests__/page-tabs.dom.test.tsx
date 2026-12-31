import { ProgramFrame } from "@handijitcom/app-kit/program-react";
import { useNavigation } from "@handijitcom/app-kit/react";
import { defineServiceProgram } from "@handijitcom/engine-service-and-work-order";
import type { ServiceProgramProfile } from "@handijitcom/engine-service-and-work-order";
import { ServiceProvider } from "@handijitcom/engine-service-and-work-order/react";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { readFileSync } from "node:fs";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { screenOf, TABS } from "../lib/react/program";
import type { ServiceRoute } from "../lib/react/routes";
import { releaseClock, setClock } from "./support/clock";
import { orderSetup, partCard } from "./support/parts";
import { deliver, save, setLabour, SLOW, valueOf } from "./support/world";

vi.mock("@handijitcom/electron/renderer", () => ({
  syncTheme: () => () => undefined,
  onThemeChange: () => () => undefined,
  getTheme: () => new Promise(() => undefined),
  log: { info: () => undefined, warn: () => undefined, error: () => undefined },
  updateClient: {},
}));
vi.mock("@handijitcom/electron/update-ui", () => ({
  UpdateGate: ({ children }: { children: ReactNode }) => children,
  UpdateBanner: () => null,
}));
vi.mock("@handijitcom/license/react", () => ({
  LicenseGate: ({ children }: { children: ReactNode }) => children,
  LicenseBanner: () => null,
  LicenseSettings: () => null,
  useLicense: () => ({ status: "active" }),
}));

const CUSTOMERS = {
  terms: { object: "Araç", "object.plural": "Araçlar" },
  customerTabs: ["customers", "objects", "recalls"],
};
/** A workshop, a program that goes to its customers and a tyre hotel: every page there is. */
const WORKSHOP = defineServiceProgram({
  sector: "test",
  ...CUSTOMERS,
  menu: [
    "today",
    "work-orders",
    "maintenance",
    "workshop",
    "customers",
    "parts",
    "services",
    "shipments",
    "billing",
    "staff",
    "reports",
  ],
  modules: ["personnel", "commission", "warranty"],
} as never);
const FIELD = defineServiceProgram({
  sector: "test",
  ...CUSTOMERS,
  customerTabs: ["customers", "objects", "contracts", "quotes"],
  menu: [
    "today",
    "calls",
    "work-orders",
    "day-plan",
    "customers",
    "billing",
    "staff",
    "reports",
  ],
  modules: ["personnel", "warranty"],
} as never);
const HOTEL = defineServiceProgram({
  sector: "test",
  ...CUSTOMERS,
  menu: ["today", "storage", "work-orders", "customers", "staff", "reports"],
  modules: ["personnel", "safekeeping"],
  intake: {
    receives: "tyre-set",
    title: "Takım kabul",
    codeLabel: "Plaka",
    finishLabel: "Takımı rafa koy",
  },
} as never);

let world: TestWorld;
let go: (route: ServiceRoute) => void;
beforeEach(() => {
  setClock();
  world = createTestWorld();
  (window as unknown as { desktop: object }).desktop = {
    invoke: () => Promise.resolve(null),
    on: () => () => undefined,
    platform: "darwin",
  };
});
afterEach(() => {
  releaseClock();
  world.close();
});

/** Gives the test the frame's own way to a page. */
const Way = ({ children }: { readonly children: ReactNode }): ReactNode => {
  const navigation = useNavigation<ServiceRoute>();
  go = navigation.navigate;
  return children;
};

/** A document as main draws it for the preview. */
const rendered = (asked: unknown): unknown => ({
  document: valueOf(
    world.call(
      "outputs.render",
      (asked as { readonly items: readonly unknown[] }).items[0]
    )
  ),
  error: null,
});

const open = (
  route: ServiceRoute,
  profile: ServiceProgramProfile,
  { hasTabs = false } = {}
): void => {
  const bridge = {
    invoke: (
      channel: string,
      input: { channel: string; input: unknown }
    ): Promise<unknown> =>
      Promise.resolve(
        channel === "outputs:render"
          ? rendered(input)
          : channel === "program:invoke"
            ? world.call(input.channel, input.input)
            : channel === "program:info"
              ? { name: "Program", version: "1.0.0", readOnly: false }
              : channel === "encryption:state"
                ? { status: "off" }
                : []
      ),
  };
  render(
    <ProgramFrame<ServiceRoute>
      name="Program"
      glyph={"wrench" as never}
      bridge={bridge as never}
      initial={route}
      items={[
        {
          id: "billing",
          label: "Kasa ve faturalar",
          route: { view: "billing" },
          icon: null as never,
        },
      ]}
      settings={{ id: "settings", route: { view: "settings" }, icon: null }}
      help={[]}
      helpScreenOf={() => "today"}
      {...(hasTabs ? { tabs: TABS } : {})}
    >
      {(shown): ReactElement => (
        <ServiceProvider bridge={bridge as never} profile={profile}>
          <Way>{screenOf(shown, profile)}</Way>
        </ServiceProvider>
      )}
    </ProgramFrame>
  );
};
const settle = async (work: () => void): Promise<void> => {
  await act(async () => {
    work();
    await Promise.resolve();
  });
};
/** The page's own strip: its tabs' names and which one is open. */
const strip = async (): Promise<readonly HTMLElement[]> =>
  screen.findAllByRole("tab");
const chosen = (tabs: readonly HTMLElement[]): number =>
  tabs.findIndex((tab) => tab.getAttribute("aria-selected") === "true");

describe("a page with buttons over its list", () => {
  it.each(
    Object.entries({ WORKSHOP, FIELD, HOTEL }).flatMap(([name, profile]) =>
      profile.menu
        .filter(
          (view) =>
            !["today", "maintenance", "reports", "services"].includes(view)
        )
        .map((view) => [name, view, profile] as const)
    )
  )(
    "%s %s opens on the first of them",
    async (_name, view, profile) => {
      open({ view } as ServiceRoute, profile);
      const tabs = await strip();
      expect(tabs.length).toBeGreaterThan(1);
      expect(chosen(tabs)).toBe(0);
    },
    SLOW
  );

  it("shows the waiting jobs from Bugün, not every job there was", async () => {
    save(world, "workorder.type", { code: "B", name: "Bakım" });
    open({ view: "work-orders" }, WORKSHOP);
    const [first] = await strip();
    expect(first?.textContent).toMatch(/^Açık/);
  });
});

describe("a list's search box", () => {
  const typed = (): string =>
    (screen.getByRole("searchbox") as HTMLInputElement).value;
  const search = async (text: string): Promise<void> => {
    await settle(() =>
      fireEvent.change(screen.getByRole("searchbox"), {
        target: { value: text },
      })
    );
    expect(typed()).toBe(text);
  };
  const rowsAre = async (names: readonly string[]): Promise<void> => {
    await waitFor(() => {
      // The heads left out: a tab that is not looked at keeps its own table, unseen.
      const rows = screen.getAllByRole("row").slice(1);
      expect(rows).toHaveLength(names.length);
      for (const name of names)
        expect(rows.some((row) => row.textContent.includes(name))).toBe(true);
    });
  };
  const openTab = async (name: RegExp): Promise<void> =>
    settle(() => fireEvent.click(screen.getByRole("tab", { name })));

  it(
    "is empty after Süzgeci temizle on the parts running out: every part is back",
    async () => {
      for (const code of ["BALATA", "FILTRE"]) partCard(world, code);
      open({ view: "parts", isLow: true }, WORKSHOP, { hasTabs: true });
      await strip();
      await search("olmayan parça");
      await settle(() =>
        fireEvent.click(screen.getByRole("button", { name: "Süzgeci temizle" }))
      );
      await rowsAre(["Parça BALATA", "Parça FILTRE"]);
      expect(typed()).toBe("");
    },
    SLOW
  );

  it(
    "is empty on another tab of the customers and on the parts running out",
    async () => {
      for (const name of ["Ali Can", "Zeynep Ak"])
        save(world, "party.account", { name, kind: "individual" });
      for (const code of ["BALATA", "FILTRE"]) partCard(world, code);
      open({ view: "customers" }, WORKSHOP, { hasTabs: true });
      await rowsAre(["Ali Can", "Zeynep Ak"]);
      await search("Zeynep");
      await rowsAre(["Zeynep Ak"]);
      await openTab(/^Borçlular/);
      expect(typed()).toBe("");
      await openTab(/^Müşteriler/);
      await rowsAre(["Ali Can", "Zeynep Ak"]);
      // The bar's figure opens the list it counts, whatever was searched there before.
      await settle(() => go({ view: "parts" }));
      await rowsAre(["Parça BALATA", "Parça FILTRE"]);
      await search("BALATA");
      await rowsAre(["Parça BALATA"]);
      await settle(() => go({ view: "parts", isLow: true }));
      expect(typed()).toBe("");
    },
    SLOW
  );

  it(
    "is empty on the contracts and the quotes after the customers, both ways",
    async () => {
      save(world, "party.account", { name: "Ali Can", kind: "individual" });
      open({ view: "customers" }, FIELD, { hasTabs: true });
      await rowsAre(["Ali Can"]);
      for (const name of [/^Sözleşmeler/, /^Teklifler/, /^Müşteriler/]) {
        await search("Zeynep");
        await openTab(name);
        await waitFor(() => expect(typed()).toBe(""));
      }
      await rowsAre(["Ali Can"]);
    },
    SLOW
  );

  it(
    "is empty on another tab of the kept sets",
    async () => {
      open({ view: "storage" }, HOTEL, { hasTabs: true });
      await strip();
      await search("34 ABC");
      await openTab(/^Teslim alınmayanlar/);
      expect(typed()).toBe("");
      await openTab(/^Takımlar/);
      expect(typed()).toBe("");
    },
    SLOW
  );
});

describe("the day end", () => {
  const open_ = (): readonly string[] =>
    [...document.querySelectorAll(".hd-tab-strip__name")].map(
      (tab) => tab.textContent
    );
  const count = (): Promise<HTMLInputElement> =>
    screen.findByRole("textbox", { name: /^Sayılan tutar/ });
  const start = async (): Promise<void> => {
    await strip();
    await settle(() =>
      fireEvent.click(screen.getByRole("button", { name: "Gün sonu" }))
    );
    await count();
  };

  it(
    "stands in a tab of its own: the menu leads to the list, a count typed in part stays",
    async () => {
      open({ view: "billing" }, WORKSHOP, { hasTabs: true });
      await start();
      const field = await count();
      await settle(() => {
        fireEvent.change(field, { target: { value: "120" } });
      });
      await settle(() =>
        fireEvent.click(screen.getByRole("link", { name: "Kasa ve faturalar" }))
      );
      expect(chosen(await strip())).toBe(0);
      expect(open_()).toHaveLength(2);
      await settle(() =>
        fireEvent.click(
          document.querySelectorAll(".hd-tab-strip__name")[1] as HTMLElement
        )
      );
      expect((await count()).value).toBe("120");
    },
    SLOW
  );

  it(
    "closes its tab when it is given up, on the list tab it was opened from",
    async () => {
      open({ view: "billing" }, WORKSHOP, { hasTabs: true });
      const tabs = await strip();
      await settle(() => fireEvent.click(tabs[2] as HTMLElement));
      await start();
      await settle(() =>
        fireEvent.click(screen.getByRole("button", { name: "Vazgeç" }))
      );
      await waitFor(async () => expect(chosen(await strip())).toBe(2));
      expect(open_()).toHaveLength(1);
    },
    SLOW
  );
});

describe("a day closed", () => {
  it(
    "shows its report over the list, its own tab gone",
    async () => {
      open({ view: "billing" }, WORKSHOP, { hasTabs: true });
      await strip();
      await settle(() =>
        fireEvent.click(screen.getByRole("button", { name: "Gün sonu" }))
      );
      const field = await screen.findByRole("textbox", {
        name: /^Sayılan tutar/,
      });
      await settle(() => {
        fireEvent.change(field, { target: { value: "0" } });
      });
      await settle(() =>
        fireEvent.click(screen.getByRole("button", { name: "Kasayı kapat" }))
      );
      await screen.findByRole("button", { name: "PDF kaydet", hidden: true });
      expect(chosen(await strip())).toBe(0);
      expect(document.querySelectorAll(".hd-tab-strip__name")).toHaveLength(1);
      expect(
        screen.getAllByRole("button", { name: "Yazdır", hidden: true })
      ).toHaveLength(1);
    },
    SLOW
  );
});

describe("a job handed over", () => {
  it(
    "names who did it by the way to their page",
    async () => {
      const usta = save(world, "staff.employee", { name: "Ali Usta" }).id;
      const { type, account } = orderSetup(world);
      const job = save(world, "workorder.work-order", {
        type: type.id,
        account: account.id,
      }).id;
      setLabour(world, job, { unitPrice: 10_000_000, employee: usta });
      deliver(world, job);
      open({ view: "work-order", id: job }, WORKSHOP, { hasTabs: true });
      const name = await screen.findByRole("button", { name: "Ali Usta" });
      await settle(() => fireEvent.click(name));
      await screen.findByRole("heading", { name: /^Ali Usta/ });
    },
    SLOW
  );
});

describe("the program's pages", () => {
  it("are drawn anew for another record, never for another tab or filter of a list", () => {
    const source = readFileSync("lib/react/program.tsx", "utf8");
    const keys = [...source.matchAll(/<(\w+)[^<]*?\bkey=\{([^\n]*)\}\n/gu)].map(
      ([, page, key]) => ({ page, key })
    );
    expect(keys.length).toBeGreaterThan(10);
    // The intakes start over for another vehicle; every other page with a key shows one record.
    expect(
      keys.filter(
        ({ page, key }) =>
          key !== "route.id" && !(page ?? "").endsWith("IntakeWizard")
      )
    ).toEqual([]);
  });
});

describe("a record's page", () => {
  /** One record of each kind with a page of tabs, and the tab to leave open. */
  const records = (): readonly (readonly [ServiceRoute, string])[] => {
    const customer = save(world, "party.account", {
      name: "Ali Can",
      kind: "individual",
    }).id;
    save(world, "asset.type", { code: "arac", name: "Araç", meter_unit: "km" });
    const car = save(world, "vehicle.profile", {
      plate: "34 ABC 123",
      owner: customer,
    }).object as string;
    const type = save(world, "workorder.type", { code: "B", name: "Bakım" });
    const job = save(world, "workorder.work-order", {
      type: type.id,
      account: customer,
      object: car,
    }).id;
    const part = partCard(world, "BALATA").id;
    const person = save(world, "staff.employee", { name: "Ali Usta" }).id;
    return [
      [{ view: "customer", id: customer }, "Hesap"],
      [{ view: "object", id: car }, ""],
      [{ view: "work-order", id: job }, ""],
      [{ view: "part", id: part }, "Hareketler"],
      [{ view: "person", id: person }, ""],
    ];
  };

  it(
    "comes back with the tab that was open when another page is left with Geri",
    async () => {
      open({ view: "today" }, WORKSHOP);
      await waitFor(() => expect(go).toBeTypeOf("function"));
      for (const [route, wanted] of records()) {
        await settle(() => go(route));
        await waitFor(() =>
          expect(screen.queryAllByRole("tab").length).toBeGreaterThan(1)
        );
        await waitFor(() =>
          expect(document.querySelector("[aria-busy=true]")).toBeNull()
        );
        const tabs = await strip();
        const at =
          wanted === ""
            ? tabs.length - 1
            : tabs.findIndex((tab) => tab.textContent.startsWith(wanted));
        expect(at, `${route.view} ${wanted}`).toBeGreaterThan(0);
        await settle(() => fireEvent.click(tabs[at] as HTMLElement));
        await waitFor(async () => expect(chosen(await strip())).toBe(at));
        await settle(() => go({ view: "maintenance" }));
        await waitFor(() => expect(screen.queryAllByRole("tab")).toEqual([]));
        await settle(() =>
          fireEvent.click(screen.getByRole("button", { name: /^Geri/ }))
        );
        await waitFor(async () =>
          expect(chosen(await strip()), route.view).toBe(at)
        );
      }
    },
    SLOW
  );
});
