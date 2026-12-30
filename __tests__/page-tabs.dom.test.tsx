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
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { screenOf } from "../lib/react/program";
import type { ServiceRoute } from "../lib/react/routes";
import { releaseClock, setClock } from "./support/clock";
import { partCard } from "./support/parts";
import { save, SLOW } from "./support/world";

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

const open = (route: ServiceRoute, profile: ServiceProgramProfile): void => {
  const bridge = {
    invoke: (
      channel: string,
      input: { channel: string; input: unknown }
    ): Promise<unknown> =>
      Promise.resolve(
        channel === "program:invoke"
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
      items={[]}
      settings={{ id: "settings", route: { view: "settings" }, icon: null }}
      help={[]}
      helpScreenOf={() => "today"}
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
