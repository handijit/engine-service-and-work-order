import { ProgramFrame } from "@handijitcom/app-kit/program-react";
import { defineServiceProgram } from "@handijitcom/engine-service-and-work-order";
import { ServiceProvider } from "@handijitcom/engine-service-and-work-order/react";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BillingPage } from "../lib/react/pages/billing";
import { CustomersPage } from "../lib/react/pages/customers";
import { PartsPage } from "../lib/react/pages/parts";
import { PersonnelPage } from "../lib/react/pages/personnel";
import { WorkOrdersPage } from "../lib/react/pages/work-orders";
import { WorkshopPage } from "../lib/react/pages/workshop";
import { releaseClock, setClock } from "./support/clock";
import { SLOW } from "./support/world";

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

const PROFILE = defineServiceProgram({
  sector: "test",
  terms: { object: "Araç", "object.plural": "Araçlar" },
  menu: [
    "today",
    "work-orders",
    "workshop",
    "customers",
    "parts",
    "billing",
    "staff",
    "reports",
  ],
  customerTabs: ["customers", "objects"],
  modules: ["personnel", "commission"],
} as never);

let world: TestWorld;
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

const draw = (page: ReactElement): void => {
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
    <ProgramFrame
      name="Program"
      glyph={"wrench" as never}
      bridge={bridge as never}
      initial={{ view: "today" } as never}
      items={[]}
      settings={
        { id: "settings", route: { view: "settings" }, icon: null } as never
      }
      help={[]}
      helpScreenOf={() => "today" as never}
    >
      {() => (
        <ServiceProvider bridge={bridge as never} profile={PROFILE as never}>
          {page}
        </ServiceProvider>
      )}
    </ProgramFrame>
  );
};

const PAGES: readonly (readonly [
  name: string,
  page: (tab?: string) => ReactElement,
])[] = [
  ["Kasa ve faturalar", (tab) => <BillingPage {...(tab && { tab })} />],
  ["Personel", (tab) => <PersonnelPage {...(tab && { tab })} />],
  ["Müşteriler", (tab) => <CustomersPage {...(tab && { tab })} />],
  ["İş emirleri", (tab) => <WorkOrdersPage {...(tab && { tab })} />],
  ["Parça ve stok", (tab) => <PartsPage {...(tab && { tab })} />],
  ["Atölye", (tab) => <WorkshopPage {...(tab && { tab })} />],
];
const TAB_IDS: Readonly<Record<string, readonly string[]>> = {
  "Kasa ve faturalar": ["invoices", "unpaid", "collections", "money"],
  Personel: ["active", "left", "rules"],
  Müşteriler: ["customers", "debtors", "objects"],
  "İş emirleri": ["open", "over", "all", "types"],
  "Parça ve stok": ["products", "to-order", "orders", "movements"],
  Atölye: ["calendar", "appointments"],
};

/** What stands over the strip: whether the heading has its second line, before and after the reads. */
const lines = (): number =>
  document.querySelectorAll(".hd-tpl--list .hd-tpl__subtitle").length;

describe("the strip of tabs stays where it is", () => {
  it.each(PAGES)(
    "%s: every tab has the same lines over it, from its first moment",
    async (name, page) => {
      const seen: number[] = [];
      for (const tab of TAB_IDS[name] as readonly string[]) {
        draw(page(tab));
        await vi.waitFor(() => {
          expect(document.querySelector(".hd-tpl--list")).not.toBeNull();
        });
        seen.push(lines());
        await screen.findAllByRole("tab");
        await vi.waitFor(() => {
          expect(document.querySelector("[aria-busy=true]")).toBeNull();
        });
        seen.push(lines());
        cleanup();
      }
      expect(new Set(seen).size).toBe(1);
    },
    SLOW
  );
});
