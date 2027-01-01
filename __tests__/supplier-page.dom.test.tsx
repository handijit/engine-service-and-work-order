import { ProgramFrame } from "@handijitcom/app-kit/program-react";
import { ServiceProvider } from "@handijitcom/engine-service-and-work-order/react";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PartsPage } from "../lib/react/pages/parts";
import { SupplierPage } from "../lib/react/pages/supplier";
import { releaseClock, setClock } from "./support/clock";
import { orderAndReceive, partCard } from "./support/parts";
import { rowOf, SLOW, valueOf } from "./support/world";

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

const PIECE = 10_000;
let world: TestWorld;
let supplier: string;
let part: string;
beforeEach(() => {
  setClock();
  world = createTestWorld();
  supplier = valueOf<{ id: string }>(
    world.call("parts.supplier.open", { name: "Şen Yedek" })
  ).id;
  part = partCard(world, "BALATA").id;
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

const settle = async (work: () => void): Promise<void> => {
  await act(async () => {
    work();
    await Promise.resolve();
  });
};
const show = async (page: ReactNode): Promise<void> => {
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
          <ServiceProvider
            bridge={bridge as never}
            profile={
              { terms: {}, menu: ["parts"], modules: ["parts"] } as never
            }
          >
            {page}
          </ServiceProvider>
        )}
      </ProgramFrame>
    );
  });
};
const press = async (name: string | RegExp, within_?: HTMLElement) => {
  const from = within_ === undefined ? screen : within(within_);
  const button = await from.findByRole("button", { name });
  await settle(() => fireEvent.click(button));
};
const owed = (): number =>
  valueOf<{ owed: number }>(
    world.call("parts.supplier.view", { account: supplier })
  ).owed;

describe("a supplier's page", () => {
  it(
    "offers what is owed, writes the payment and takes it back from its row",
    async () => {
      orderAndReceive(world, [
        { supplier, product: part, quantity: 2 * PIECE },
      ]);
      // The money is there to pay with.
      valueOf(
        world.call("billing.cash.record", {
          direction: "in",
          amount: 500_000,
          description: "Sermaye",
          date: rowOf(world.call("party.account:get", supplier))
            .created_at?.toString()
            .slice(0, 10),
          method: "cash",
        })
      );
      await show(<SupplierPage id={supplier} />);
      await screen.findByText("960,00 TL borcunuz var");
      await press("Ödedim");
      const dialog = await screen.findByTestId("paid-dialog");
      expect(
        within(dialog).getByLabelText<HTMLInputElement>(/^Tutar/).value
      ).toContain("960");
      await press("Kaydet", dialog);
      await screen.findByText("Borç yok");
      expect(owed()).toBe(0);
      await screen.findByRole("button", { name: "Geri al" });
      const row = [...document.querySelectorAll("tbody tr")].find((each) =>
        each.textContent.includes("Ödeme")
      ) as Element;
      await settle(() => fireEvent.click(row));
      await press("Sil", await screen.findByTestId("supplier-entry"));
      await screen.findByText("960,00 TL borcunuz var");
      expect(owed()).toBe(96_000);
      // Deleted, there is nothing left to take back.
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: "Geri al" })).toBeNull()
      );
    },
    SLOW
  );

  it(
    "writes goods bought without a receipt as a debt, and deletes only a card nothing was bought from",
    async () => {
      await show(<SupplierPage id={supplier} />);
      await screen.findByText("Borç yok");
      await press(/^Diğer işlemler/);
      screen.getByRole("menuitem", { name: "Tedarikçiyi sil" });
      await settle(() =>
        fireEvent.keyDown(document.activeElement ?? document.body, {
          key: "Escape",
        })
      );
      await press("Borç yaz");
      const dialog = await screen.findByRole("dialog", { name: /Borç/ });
      await settle(() =>
        fireEvent.change(within(dialog).getByLabelText(/^Tutar/), {
          target: { value: "250" },
        })
      );
      await press("Kaydet", dialog);
      await screen.findByText("250,00 TL borcunuz var");
      await press(/^Diğer işlemler/);
      expect(
        screen.queryByRole("menuitem", { name: "Tedarikçiyi sil" })
      ).toBeNull();
    },
    SLOW
  );
});

describe("goods received", () => {
  it(
    "say what will be owed at the prices typed, and write it",
    async () => {
      const [order] = valueOf<string[]>(
        world.call("parts.purchaseOrder.draft", {
          items: [{ supplier, product: part, quantity: 2 * PIECE }],
        })
      );
      const draft = rowOf(
        world.call("parts.purchase-order:get", order as string)
      );
      valueOf(
        world.call("parts.purchaseOrder.issue", {
          id: draft.id,
          version: draft.version,
        })
      );
      await show(<PartsPage tab="orders" />);
      await screen.findByText("Şen Yedek");
      // The heading of the buttons stands at the end, above them.
      const heading = screen.getByRole("columnheader", { name: "İşlemler" });
      const cell = screen
        .getByRole("button", { name: "Teslim al" })
        .closest("td");
      for (const part of [heading, cell])
        expect(part?.className).toMatch(/cell--end/);
      await press("Teslim al");
      // The part's own page is opened without the window left over the list.
      await press("Parça BALATA", await screen.findByTestId("receive-dialog"));
      await waitFor(() =>
        expect(screen.queryByTestId("receive-dialog")).toBeNull()
      );
      await press("Teslim al");
      const dialog = await screen.findByTestId("receive-dialog");
      const said = (): string =>
        within(dialog).getByTestId("receive-debt").textContent;
      await waitFor(() => expect(said()).toContain("960,00 TL borç yazılacak"));
      const price = within(dialog).getByLabelText(/^Alış fiyatı/);
      await settle(() => fireEvent.change(price, { target: { value: "500" } }));
      await waitFor(() => expect(said()).toContain("1.200,00 TL"));
      // With a price typed the part is no way out: it would be lost.
      expect(
        within(dialog).queryByRole("button", { name: "Parça BALATA" })
      ).toBeNull();
      await press("Teslim al", dialog);
      await waitFor(() => expect(owed()).toBe(120_000));
      // What came is not received again.
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: "Teslim al" })).toBeNull()
      );
    },
    SLOW
  );

  it(
    "come from a supplier whose card is opened on their own list",
    async () => {
      await show(<PartsPage tab="suppliers" />);
      await screen.findByText("Şen Yedek");
      await press("Yeni tedarikçi");
      const dialog = await screen.findByRole("dialog");
      await settle(() =>
        fireEvent.change(within(dialog).getByLabelText(/^Ad(?!res)/), {
          target: { value: "Ali Oto" },
        })
      );
      await press("Kaydet", dialog);
      await screen.findByText("Ali Oto");
      // Opened as a supplier: it is not among the customers.
      expect(
        valueOf<{ total: number }>(world.call("party.accounts.view", {})).total
      ).toBe(0);
    },
    SLOW
  );

  it(
    "name a supplier typed in the part's form, whose card is opened at once",
    async () => {
      await show(<PartsPage tab="products" />);
      await screen.findByText("Parça BALATA");
      await press(/^Yeni /);
      const dialog = await screen.findByRole("dialog");
      await settle(() =>
        fireEvent.click(within(dialog).getByText("Diğer bilgiler"))
      );
      const box = await within(dialog).findByRole<HTMLInputElement>(
        "combobox",
        { name: /^Tedarikçi/ }
      );
      await settle(() => {
        box.focus();
        fireEvent.change(box, { target: { value: "Çınar Parça" } });
      });
      const create = await screen.findByRole("option", {
        name: /Yeni tedarikçi: Çınar Parça/,
      });
      await settle(() => fireEvent.click(create));
      await waitFor(() => expect(box.value).toBe("Çınar Parça"));
      expect(
        valueOf<{ total: number }>(
          world.call("parts.supplier.list", { search: "Çınar" })
        ).total
      ).toBe(1);
    },
    SLOW
  );

  it(
    "without an order are written with whom they came from: the stock and the debt go up",
    async () => {
      await show(<PartsPage tab="orders" />);
      const [write] = await screen.findAllByRole("button", {
        name: "Gelen parçayı yaz",
      });
      await settle(() => fireEvent.click(write as Element));
      const dialog = await screen.findByTestId("unordered-goods");
      // Nothing written: each box says what it lacks.
      await press("Stoğa ekle", dialog);
      expect(
        within(dialog).getByText("Tedarikçinin adını yazın.")
      ).toBeTruthy();
      const pick = async (
        at: number,
        text: string,
        name: RegExp
      ): Promise<void> => {
        const box = within(dialog).getAllByRole("combobox")[at] as Element;
        await settle(() => fireEvent.click(box));
        await settle(() => fireEvent.change(box, { target: { value: text } }));
        const option = await screen.findByRole("option", { name });
        await settle(() => fireEvent.click(option));
      };
      const type = (label: string | RegExp, value: string): Promise<void> =>
        settle(() =>
          fireEvent.change(within(dialog).getByLabelText(label), {
            target: { value },
          })
        );
      await pick(0, "Şen", /^Şen Yedek/);
      // A part of no card is opened as its name is written.
      await pick(1, "Silecek", /Yeni parça: Silecek/);
      await waitFor(() =>
        expect(
          world.read("SELECT id FROM product_product WHERE name = 'Silecek'")
        ).toHaveLength(1)
      );
      await type("Adet", "3");
      await type(/^Tanesi/, "100");
      await press("Stoğa ekle", dialog);
      await waitFor(() => expect(owed()).toBe(36_000));
      expect(
        (
          world.call("catalog.product:list", { search: "Silecek" }) as {
            rows: { name: string; on_hand: number }[];
          }
        ).rows
      ).toMatchObject([{ name: "Silecek", on_hand: 3 * PIECE }]);
    },
    SLOW
  );
});
