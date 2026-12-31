// The lists of a service: what a row says in which column, and what its filters say of themselves.
import { ProgramFrame } from "@handijitcom/app-kit/program-react";
import { defineServiceProgram } from "@handijitcom/engine-service-and-work-order";
import { ServiceProvider } from "@handijitcom/engine-service-and-work-order/react";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CustomersPage } from "../lib/react/pages/customers";
import { DeviceFacts } from "../lib/react/pages/devices";
import { TodayPage } from "../lib/react/pages/today";
import { WorkOrdersPage } from "../lib/react/pages/work-orders";
import { releaseClock, setClock } from "./support/clock";
import { save, setLabour, SLOW, valueOf } from "./support/world";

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
  menu: ["today", "work-orders", "customers", "billing", "staff", "reports"],
  customerTabs: ["customers", "objects"],
  intake: {
    receives: "work-order",
    isVehicle: true,
    title: "Araç kabul",
    codeLabel: "Plaka",
    codePlaceholder: "34 ABC 123",
    finishLabel: "Bitir",
  },
  modules: [],
} as never);

let world: TestWorld;
let ali: string;
let car: string;
beforeEach(() => {
  setClock();
  world = createTestWorld();
  (window as unknown as { desktop: object }).desktop = {
    invoke: () => Promise.resolve(null),
    on: () => () => undefined,
    platform: "darwin",
  };
  ali = save(world, "party.account", {
    name: "Ali Can",
    kind: "individual",
    phone: "0532 111 22 33",
  }).id;
  save(world, "asset.type", { code: "arac", name: "Araç", meter_unit: "km" });
  car = save(world, "vehicle.profile", {
    plate: "34 ABC 123",
    make: "Renault",
    model: "Clio",
    owner: ali,
  }).object as string;
});
afterEach(() => {
  releaseClock();
  world.close();
});

const show = (page: ReactNode): void => {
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
        <ServiceProvider bridge={bridge as never} profile={PROFILE}>
          {page}
        </ServiceProvider>
      )}
    </ProgramFrame>
  );
};

const headers = (): string[] =>
  [...document.querySelectorAll("main thead th, thead th")].map(
    ({ textContent }) => textContent.trim()
  );
/** An open job of the customer and an object. */
const openJob = (object: string): string => {
  const type = save(world, "workorder.type", { code: "B", name: "Bakım" });
  const { id } = save(world, "workorder.work-order", {
    type: type.id,
    account: ali,
    object,
  });
  setLabour(world, id, { unitPrice: 20_000_000, name: "Motor" });
  return id;
};

describe("the list of jobs", () => {
  it(
    "has the phone under the name and no column of discounts none has",
    async () => {
      openJob(car);
      show(<WorkOrdersPage />);
      const name = await screen.findByRole("button", { name: "Ali Can" });
      expect(name.closest("td")?.textContent).toBe("Ali Can0532 111 22 33");
      expect(headers()).not.toContain("Telefon");
      expect(headers()).not.toContain("İskonto");
    },
    SLOW
  );

  it(
    "has the discounts' column once a job has one",
    async () => {
      const id = openJob(car);
      valueOf(
        world.call("workorder.change", {
          workOrder: id,
          discount: { rate: 1000 },
        })
      );
      show(<WorkOrdersPage />);
      await screen.findByRole("button", { name: "Ali Can" });
      expect(headers()).toContain("İskonto");
    },
    SLOW
  );

  it(
    "says what its period narrows",
    async () => {
      openJob(car);
      show(<WorkOrdersPage />);
      await screen.findByRole("button", { name: "Ali Can" });
      expect(screen.getByText("Geliş tarihi:")).toBeDefined();
    },
    SLOW
  );
});

describe("a device without its number", () => {
  it(
    "is opened by its name; that it has no number is no link",
    async () => {
      const device = save(world, "asset.type", {
        code: "klima",
        name: "Klima",
      });
      const made = save(world, "asset.object", {
        type: device.id,
        code: "Seri no yok",
        name: "Bosch klima",
        owner: ali,
      });
      openJob(made.id);
      show(<WorkOrdersPage />);
      await screen.findByRole("button", { name: "Bosch klima" });
      expect(screen.getByText("Seri no yok").closest("button")).toBeNull();
      document.body.innerHTML = "";
      // The customer's own list of what they have names it too.
      show(<CustomersPage tab="customers" />);
      await screen.findByText("Ali Can");
      expect(screen.getByTitle(/Bosch klima/)).toBeDefined();
      document.body.innerHTML = "";
      show(<CustomersPage tab="objects" />);
      await screen.findByRole("button", { name: "Bosch klima" });
      expect(screen.getByText("Seri no yok").closest("button")).toBeNull();
    },
    SLOW
  );
});

it(
  "the customers' list keeps the phone under the name, typed in its place",
  async () => {
    show(<CustomersPage tab="customers" />);
    await screen.findByText("Ali Can");
    expect(headers()).not.toContain("Telefon");
    expect(
      screen.getByRole("button", { name: /0532 111 22 33/ })
    ).toBeDefined();
  },
  SLOW
);

it(
  "Bugün has no tip over its boxes",
  async () => {
    show(<TodayPage />);
    await screen.findByText("Bekleyen işler");
    expect(screen.queryByText("Kutulara tıklayın")).toBeNull();
  },
  SLOW
);

describe("a device's own fields on its page", () => {
  it("are told where they are written, and left out where they are not", () => {
    const field = (key: string, label: string) => ({
      key,
      label,
      type: "text",
      choices: [],
      decimals: 0,
    });
    render(
      <DeviceFacts
        device={
          {
            type: { fields: [field("fuel", "Yakıt"), field("size", "Tip")] },
            custom: { fuel: "Doğalgaz", size: "" },
          } as never
        }
      />
    );
    expect(screen.getByText("Doğalgaz")).toBeDefined();
    expect(screen.queryByText("Tip")).toBeNull();
  });
});
