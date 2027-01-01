// A record's summary: each fact once, in the tight order of `Facts`, and nothing for what is not
// written; a customer's says its last jobs and movements too. A phone is typed as it is read.
import { ProgramFrame } from "@handijitcom/app-kit/program-react";
import { defineServiceProgram } from "@handijitcom/engine-service-and-work-order";
import { ServiceProvider } from "@handijitcom/engine-service-and-work-order/react";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CustomerPage,
  CustomersPage,
  ObjectPage,
} from "../lib/react/pages/customers";
import { IntakeCells } from "../lib/react/pages/intake-cells";
import type { IntakeCell } from "../lib/react/pages/intake-cells";
import { PartPage } from "../lib/react/pages/part";
import { releaseClock, setClock } from "./support/clock";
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
const facts = (): string[] =>
  [...document.querySelectorAll("dl.hd-facts dt")].map(
    ({ textContent }) => textContent
  );
const timesOf = (text: string): number =>
  document.body.textContent.split(text).length - 1;

describe("a record's summary", () => {
  it(
    "says a closed account in its header alone, and its phone once",
    async () => {
      show(<CustomerPage id={ali} />);
      const vehicle = await screen.findByRole("button", { name: "34 ABC 123" });
      expect(vehicle.closest("dl.hd-facts")).not.toBeNull();
      expect(timesOf("0532 111 22 33")).toBe(1);
      expect(timesOf("Borç yok")).toBe(1);
      expect(screen.queryByText("Güncel borç")).toBeNull();
      expect(screen.queryByTestId("customer-last-jobs")).toBeNull();
      expect(screen.queryByTestId("customer-last-movements")).toBeNull();
    },
    SLOW
  );

  it(
    "says what a customer owes, its last jobs and its last movements",
    async () => {
      const type = save(world, "workorder.type", { code: "B", name: "Bakım" });
      for (let at = 0; at < 6; at += 1) {
        const job = save(world, "workorder.work-order", {
          type: type.id,
          account: ali,
          object: car,
        }).id;
        setLabour(world, job, {
          unitPrice: 20_000_000,
          name: `Motor ${String(at)}`,
        });
        deliver(world, job);
      }
      show(<CustomerPage id={ali} />);
      const jobs = await screen.findByTestId("customer-last-jobs");
      const moves = await screen.findByTestId("customer-last-movements");
      await within(moves).findByText("Motor 5");
      for (const table of [jobs, moves])
        expect(table.querySelectorAll("tbody tr")).toHaveLength(5);
      expect(screen.getByText("Güncel borç")).toBeDefined();
      // What the tables say is not said again among the facts.
      expect(facts()).toEqual(["Araç", "Toplam ciro"]);
    },
    SLOW
  );

  it(
    "writes the last movements as the statement does: a collection with its sign, what is owed in words",
    async () => {
      const type = save(world, "workorder.type", { code: "B", name: "Bakım" });
      const job = save(world, "workorder.work-order", {
        type: type.id,
        account: ali,
        object: car,
      }).id;
      setLabour(world, job, { unitPrice: 20_000_000, name: "Bakım" });
      deliver(world, job);
      valueOf(
        world.call("billing.payment.collect", {
          account: ali,
          amount: 150_000,
          method: "cash",
          accept: [],
        })
      );
      show(<CustomerPage id={ali} />);
      const moves = await screen.findByTestId("customer-last-movements");
      await within(moves).findByText("Tahsilat");
      expect(
        within(moves).getByRole("heading", { name: "Son hareketler" })
      ).toBeDefined();
      const heads = [...moves.querySelectorAll("thead th")].map(
        ({ textContent }) => textContent?.trim()
      );
      const rows = [...moves.querySelectorAll("tbody tr")].map((row) =>
        Object.fromEntries(
          [...row.querySelectorAll("td")].map(({ textContent }, at) => [
            heads[at],
            textContent?.trim(),
          ])
        )
      );
      expect(rows).toHaveLength(2);
      for (const row of rows) {
        expect(row["Bakiye"]).toMatch(/borçlu$/u);
        expect(row["Tutar"]?.startsWith("−")).toBe(row["Tür"] === "Tahsilat");
      }
    },
    SLOW
  );

  it(
    "says of a vehicle only what its header does not",
    async () => {
      show(<ObjectPage id={car} tab="summary" />);
      await screen.findByText("Son geliş");
      expect(facts()).toEqual(["Son geliş"]);
    },
    SLOW
  );

  it(
    "says of a part only what is written and its header does not",
    async () => {
      const part = save(world, "catalog.product", {
        code: "P-1",
        name: "Filtre",
        sale_price: 1_000_000,
      }).id;
      show(<PartPage id={part} />);
      await screen.findByText("Satış fiyatı");
      expect(facts()).toContain("Satış fiyatı");
      for (const blank of ["Stok kodu", "Barkod", "Marka", "Muadil no"])
        expect(facts()).not.toContain(blank);
    },
    SLOW
  );
});

it(
  "a phone is typed as it is read, not in its stored form",
  async () => {
    show(<CustomersPage tab="customers" />);
    await screen.findByText("Ali Can");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /0532 111 22 33/ }));
      await Promise.resolve();
    });
    expect(
      document.querySelector<HTMLInputElement>("input[type=tel]")?.value
    ).toBe("0532 111 22 33");
  },
  SLOW
);

it("each group of the intake's fields starts on a row of its own", () => {
  const cells = (count: number, of: string): IntakeCell[] =>
    Array.from({ length: count }, (_, at) => ({
      key: `${of}${String(at)}`,
      node: of,
    }));
  render(
    <IntakeCells groups={[cells(5, "a"), cells(3, "b"), cells(6, "c")]} />
  );
  const widths = [...document.querySelectorAll("[data-of]")].map((cell) =>
    Number(cell.getAttribute("data-of"))
  );
  expect(widths).toEqual([5, 5, 5, 5, 5, 3, 3, 3, 3, 3, 3, 3, 3, 3]);
});
