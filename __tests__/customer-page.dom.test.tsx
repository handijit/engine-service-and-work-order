import { ProgramFrame } from "@handijitcom/app-kit/program-react";
import { defineServiceProgram } from "@handijitcom/engine-service-and-work-order";
import { ServiceProvider } from "@handijitcom/engine-service-and-work-order/react";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CustomerPage,
  CustomersPage,
  ObjectPage,
} from "../lib/react/pages/customers";
import { SupportPeriodFacts } from "../lib/react/pages/support-period";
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
/** A customer who had their car's engine out three years ago and owes half of it. */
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
  const type = save(world, "workorder.type", { code: "B", name: "Bakım" });
  car = save(world, "vehicle.profile", {
    plate: "34 ABC 123",
    make: "Renault",
    model: "Clio",
    owner: ali,
  }).object as string;
  const job = save(world, "workorder.work-order", {
    type: type.id,
    account: ali,
    object: car,
  }).id;
  setLabour(world, job, { unitPrice: 20_000_000, name: "Motor indirme" });
  deliver(world, job);
  valueOf(
    world.call("billing.payment.collect", {
      account: ali,
      amount: 100_000,
      method: "cash",
    })
  );
});
afterEach(() => {
  releaseClock();
  world.close();
});

const show = (page: ReactNode, profile = PROFILE): void => {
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
        <ServiceProvider bridge={bridge as never} profile={profile as never}>
          {page}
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
const headings = (): string[] =>
  [...document.querySelectorAll("thead th")]
    .map((cell) => cell.textContent)
    .filter((text) => text !== "");
const cellsOf = (row: Element): string[] =>
  [...row.querySelectorAll("td")].map((cell) => cell.textContent);
const statement = (): string[][] =>
  [...document.querySelectorAll("tbody tr")].map(cellsOf);
const press = async (name: string | RegExp): Promise<void> =>
  settle(() => fireEvent.click(screen.getByRole("button", { name })));

describe("the lists of customers and vehicles", () => {
  it(
    "say what each owns, owes and last came for, and no column nobody has a word for",
    async () => {
      show(<CustomersPage tab="customers" />);
      await screen.findByText("Ali Can");
      expect(headings()).toEqual([
        "Ad",
        "Araçlar",
        "Kalan borç",
        "Toplam ciro",
        "Son iş",
        "Son geliş",
      ]);
      const text = document.querySelector("tbody tr")?.textContent ?? "";
      for (const word of [
        "34 ABC 123",
        "1.000,00 TL borçlu",
        "Motor indirme",
        "2.000,00 TL",
      ])
        expect(text).toContain(word);
    },
    SLOW
  );

  it(
    "say whose a vehicle is, its last job and what is left of it",
    async () => {
      show(<CustomersPage tab="objects" />);
      await screen.findByText("Renault Clio");
      expect(headings()).toEqual([
        "Plaka",
        "Marka ve model",
        "Sahibi",
        "Son iş",
        "Son iş tutarı",
        "Kalan",
        "Son geliş",
      ]);
    },
    SLOW
  );
});

describe("a vehicle's head", () => {
  it(
    "keeps what was spent on it and its currency on one line",
    async () => {
      show(<ObjectPage id={car} />);
      await waitFor(() =>
        expect(document.body.textContent).toMatch(/Toplam 2\.000,00\sTL/)
      );
      expect(document.body.textContent).toContain("Toplam 2.000,00\u00a0TL");
    },
    SLOW
  );
});

describe("a device's support period", () => {
  it(
    "is left out where nothing was repaired with a supported part",
    async () => {
      show(<SupportPeriodFacts object={car} />);
      await settle(() => undefined);
      await act(() => new Promise<void>((done) => setTimeout(done, 100)));
      expect(screen.queryByText("Destek süresi")).toBeNull();
    },
    SLOW
  );
});

describe("a customer's page", () => {
  it(
    "gives what was done the room its customer's column leaves, which the list of all has not",
    async () => {
      const roomy = (): (string | null)[] =>
        [...document.querySelectorAll(".hd-service-one-line--roomy")].map(
          (each) => each.textContent
        );
      show(<CustomersPage tab="customers" />);
      await screen.findByText("Motor indirme");
      expect(roomy()).toEqual([]);
      cleanup();
      show(<CustomerPage id={ali} tab="summary" />);
      await waitFor(() => expect(roomy()).toEqual(["Motor indirme"]));
    },
    SLOW
  );

  it(
    "writes a debt by hand, corrects it, deletes it and puts it back, each from the statement",
    async () => {
      show(<CustomerPage id={ali} tab="account" />);
      await waitFor(() => expect(statement()).toHaveLength(2));
      expect(statement().map((cells) => cells.join(" | "))).toEqual([
        // The newest first.
        expect.stringMatching(/Tahsilat.*-1\.000,00/),
        expect.stringMatching(/İş emri.*34 ABC 123.*Motor indirme.*2\.000,00/),
      ]);
      await press(/^Diğer işlemler/);
      await settle(() =>
        fireEvent.click(screen.getByRole("menuitem", { name: "Borç yaz" }))
      );
      const dialog = await screen.findByRole("dialog", { name: /Borç/ });
      await settle(() =>
        fireEvent.change(within(dialog).getByLabelText(/^Tutar/), {
          target: { value: "250" },
        })
      );
      await settle(() =>
        fireEvent.change(within(dialog).getByLabelText(/^Açıklama/), {
          target: { value: "Çekici" },
        })
      );
      await settle(() =>
        fireEvent.click(within(dialog).getByRole("button", { name: "Kaydet" }))
      );
      await waitFor(() => expect(statement()).toHaveLength(3));
      const row = (): Element =>
        [...document.querySelectorAll("tbody tr")].find((each) =>
          each.textContent.includes("Çekici")
        ) as Element;
      expect(row().textContent).toMatch(/Borç.*Çekici.*250,00/);
      // It has no number of its own, so the number's cell is empty.
      expect(cellsOf(row()).filter((text) => text === "Borç")).toHaveLength(1);
      // Opened from its row: deleted, and put back from the message.
      await settle(() => fireEvent.click(row()));
      const card = await screen.findByTestId("charge-card");
      const remove = await within(card).findByRole("button", { name: "Sil" });
      await settle(() => fireEvent.click(remove));
      await waitFor(() => expect(statement()).toHaveLength(2));
      // Only the last change can be taken back: the notice of the writing closed.
      await waitFor(() =>
        expect(screen.getAllByRole("button", { name: "Geri al" })).toHaveLength(
          1
        )
      );
      await press("Geri al");
      await waitFor(() => expect(statement()).toHaveLength(3));
      expect(row().textContent).toMatch(/250,00/);
      // Corrected from what stands now; changed again elsewhere, its way back writes nothing.
      await settle(() => fireEvent.click(row()));
      const again = await screen.findByTestId("charge-card");
      const correct = await within(again).findByRole("button", {
        name: "Düzelt",
      });
      await settle(() => fireEvent.click(correct));
      const amount = await screen.findByLabelText(/^Tutar/);
      const form = amount.closest("dialog") as HTMLElement;
      await settle(() =>
        fireEvent.change(amount, {
          target: { value: "300" },
        })
      );
      await settle(() =>
        fireEvent.click(within(form).getByRole("button", { name: "Kaydet" }))
      );
      await waitFor(() => expect(row().textContent).toMatch(/300,00/));
      const { documentId } = valueOf<{
        rows: { document: string; documentId: string }[];
      }>(world.call("billing.statement", { account: ali })).rows.find(
        (each) => each.document === "charge"
      ) as { documentId: string };
      valueOf(
        world.call("party.charge.change", {
          charge: documentId,
          amount: 40_000,
          date: "2026-12-01",
          description: "Çekici",
        })
      );
      await press("Geri al");
      await screen.findByText("Bu borç sonradan değişti; geri alınmadı.");
      expect(
        valueOf(world.call("party.charge.get", { charge: documentId }))
      ).toMatchObject({ amount: 40_000 });
    },
    SLOW
  );

  it(
    "heads a vehicle with its owner, last visit, sum and what is left",
    async () => {
      show(<ObjectPage id={car} />);
      await screen.findByText(/Toplam 2\.000,00 TL/);
      expect(document.body.textContent).toContain("Kalan 1.000,00 TL");
      await screen.findByText("Motor indirme");
    },
    SLOW
  );

  it(
    "edits a device's card in the program's own words",
    async () => {
      const type = save(world, "asset.type", {
        code: "tel",
        name: "Telefon",
      }).id;
      const phone = save(world, "asset.object", {
        type,
        code: "356938035643809",
        name: "Galaxy A54",
        owner: ali,
      }).id;
      show(
        <ObjectPage id={phone} />,
        defineServiceProgram({
          sector: "test",
          terms: { object: "Cihaz", "object.plural": "Cihazlar" },
          menu: ["today", "work-orders", "customers", "staff", "reports"],
          customerTabs: ["customers", "objects"],
          intake: {
            receives: "work-order",
            title: "Cihaz kabul",
            codeLabel: "IMEI",
            codePlaceholder: "IMEI",
            finishLabel: "Bitir",
          },
          modules: [],
        } as never)
      );
      fireEvent.click(
        await screen.findByRole("button", { name: "Diğer işlemler" })
      );
      fireEvent.click(await screen.findByRole("menuitem", { name: "Düzenle" }));
      const card = within(await screen.findByRole("dialog"));
      expect((await card.findByLabelText("IMEI")).getAttribute("value")).toBe(
        "356938035643809"
      );
      expect(card.getByLabelText("Model")).toBeDefined();
      expect(card.getByLabelText("İkinci IMEI")).toBeDefined();
      expect(card.queryByText(/kimlik/iu)).toBeNull();
    },
    SLOW
  );
});
