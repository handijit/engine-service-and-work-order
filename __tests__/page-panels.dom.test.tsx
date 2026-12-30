import { ProgramFrame } from "@handijitcom/app-kit/program-react";
import { defineServiceProgram } from "@handijitcom/engine-service-and-work-order";
import type { ServiceProgramProfile } from "@handijitcom/engine-service-and-work-order";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ServiceProvider } from "../lib/react/kit";
import { CallsPage } from "../lib/react/pages/calls";
import { CustomersPage } from "../lib/react/pages/customers";
import { PartsPage } from "../lib/react/pages/parts";
import { PersonnelPage } from "../lib/react/pages/personnel";
import { StaffPage } from "../lib/react/pages/staff";
import { StoragePage } from "../lib/react/pages/storage";
import { WorkOrdersPage } from "../lib/react/pages/work-orders";
import type { ServiceRoute } from "../lib/react/routes";
import { SLOW, valueOf } from "./support/world";

// The frame around a program's screens: its updates and licence are other packages' screens.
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

/** A profile with everything a service program may have on these pages. */
const PROFILE = defineServiceProgram({
  sector: "test",
  terms: {},
  menu: [
    "today",
    "intake",
    "calls",
    "work-orders",
    "storage",
    "customers",
    "parts",
    "staff",
    "reports",
  ],
  intake: {
    title: "Cihaz kabul",
    codeLabel: "Seri no",
    codePlaceholder: "SN1",
    isVehicle: false,
    finishLabel: "Servis fişini aç",
  },
  customerTabs: ["customers", "objects", "quotes", "contracts", "recalls"],
  modules: ["safekeeping", "personnel", "commission", "warranty"],
  qualityClasses: true,
});

let world: TestWorld;
beforeEach(() => {
  world = createTestWorld();
  (window as unknown as { desktop: object }).desktop = {
    invoke: () => Promise.resolve(null),
    on: () => () => undefined,
    platform: "darwin",
  };
});
afterEach(() => {
  world.close();
});

const settle = async (work: () => void): Promise<void> => {
  await act(async () => {
    work();
    await Promise.resolve();
  });
};

/** The program's frame on a route, over the world's own channels. */
const show = async (
  initial: ServiceRoute,
  draw: (route: ServiceRoute) => ReactElement,
  profile: ServiceProgramProfile = PROFILE
): Promise<void> => {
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
  await settle(() => {
    render(
      <ProgramFrame<ServiceRoute>
        name="Program"
        glyph={"wrench" as never}
        bridge={bridge as never}
        initial={initial}
        items={[]}
        settings={{ id: "settings", route: { view: "settings" }, icon: null }}
        help={[]}
        helpScreenOf={() => "parts"}
      >
        {(route) => (
          <ServiceProvider bridge={bridge as never} profile={profile}>
            {draw(route)}
          </ServiceProvider>
        )}
      </ProgramFrame>
    );
  });
};

const tabNames = (): string[] =>
  screen
    .getAllByRole("tab")
    .map((tab) => (tab.textContent ?? "").replace(/\d+$/u, "").trim());

/** A tab route's page, drawn anew for each tab as the program does. */
const PAGES = [
  {
    view: "work-orders",
    after: ["İş türleri"],
    open: ["Yeni iş türü"],
    draw: (tab?: string) => <WorkOrdersPage key={tab} tab={tab as never} />,
  },
  {
    view: "calls",
    after: ["Kurallar"],
    open: ["Yeni kural"],
    draw: (tab?: string) => <CallsPage key={tab} tab={tab as never} />,
  },
  {
    view: "customers",
    after: ["Markalar"],
    open: ["Yeni marka"],
    draw: (tab?: string) => <CustomersPage key={tab} tab={tab as never} />,
  },
  {
    view: "parts",
    after: ["Kurallar"],
    open: ["Orijinal: destek süresi (gün)"],
    draw: (tab?: string) => <PartsPage key={tab} tab={tab as never} />,
  },
  {
    view: "staff",
    after: ["Kurallar"],
    open: ["Yeni prim kuralı"],
    draw: (tab?: string) => <PersonnelPage key={tab} tab={tab as never} />,
  },
  {
    view: "storage",
    after: ["Raf ve kurallar"],
    open: ["Yeni blok", "Kış sezonu başlangıcı"],
    draw: (tab?: string) => <StoragePage key={tab} tab={tab as never} />,
  },
] as const;

// TASARIM section 2 "Menü mü, Ayarlar mı": small lists and rules are tabs of their subject's page.
describe("the lists and rules of a page", () => {
  it.each(PAGES)(
    "$view: they follow the states, at most nine tabs, each opens with one primary",
    async ({ view, after, open, draw }) => {
      await show({ view }, (route) => draw((route as { tab?: string }).tab));
      await vi.waitFor(() => expect(tabNames()).not.toEqual([]));
      const names = tabNames();
      expect(names.slice(-after.length)).toEqual([...after]);
      expect(names.length).toBeLessThanOrEqual(9);
      for (const [index, name] of after.entries()) {
        await settle(() => {
          fireEvent.click(screen.getByRole("tab", { name }));
        });
        const what = open[index] as string;
        await vi.waitFor(() =>
          expect(
            screen.queryAllByText(what).length +
              screen.queryAllByLabelText(what).length
          ).toBeGreaterThan(0)
        );
        expect(screen.queryByRole("searchbox")).toBeNull();
      }
    },
    SLOW
  );

  it(
    "Personel without the Personel module is the staff's list, found by name, role or phone",
    async () => {
      valueOf(
        world.call("staff.employee:save", {
          name: "Ali Usta",
          title: "Teknisyen",
          phone: "0532 111 22 33",
        })
      );
      valueOf(world.call("staff.employee:save", { name: "Veli Çırak" }));
      await show({ view: "staff" }, () => <StaffPage />);
      expect(await screen.findByText("Ali Usta")).toBeTruthy();
      expect(
        screen.getByRole("button", { name: "Yeni personel" })
      ).toBeTruthy();
      const search = screen.getByRole("searchbox");
      for (const words of ["teknis", "0532 111"]) {
        await settle(() => {
          fireEvent.change(search, { target: { value: words } });
        });
        expect(screen.getByText("Ali Usta")).toBeTruthy();
        expect(screen.queryByText("Veli Çırak")).toBeNull();
      }
    },
    SLOW
  );
});
