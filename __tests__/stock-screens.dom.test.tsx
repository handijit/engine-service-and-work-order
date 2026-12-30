import { ProgramFrame } from "@handijitcom/app-kit/program-react";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ServiceProvider } from "../lib/react/kit";
import { PartPage } from "../lib/react/pages/part";
import { PartsPage } from "../lib/react/pages/parts";
import { partCard } from "./support/parts";
import { rowOf, save, SLOW, valueOf } from "./support/world";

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

const PIECE = 10_000;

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

/** A screen over the world's own channels, in the program's frame. */
const show = (screenOf: ReactElement): void => {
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
      newRecordKey
      bridge={bridge as never}
      initial={{ view: "parts" } as never}
      items={[]}
      settings={
        { id: "settings", route: { view: "settings" }, icon: null } as never
      }
      help={[]}
      helpScreenOf={() => "parts" as never}
    >
      {() => (
        <ServiceProvider
          bridge={bridge as never}
          profile={
            {
              sector: "x",
              terms: {},
              menu: ["parts"],
              customerTabs: [],
              modules: ["catalog", "parts", "party"],
              partsTabs: ["products", "packages"],
            } as never
          }
        >
          {screenOf}
        </ServiceProvider>
      )}
    </ProgramFrame>
  );
};
const click = async (element: HTMLElement): Promise<void> => {
  await act(async () => {
    fireEvent.click(element);
    await Promise.resolve();
  });
};

describe("the stock screens", () => {
  it(
    'filter the list to "Alış fiyatı eksik" and take the price in its cell',
    async () => {
      partCard(world, "DOLU");
      const bare = save(world, "catalog.product", {
        code: "BOS",
        name: "Fiyatsız parça",
      });
      show(<PartsPage />);
      await click(
        await screen.findByRole("button", { name: "Alış fiyatı eksik (1)" })
      );
      await vi.waitFor(() => expect(screen.queryByText("DOLU")).toBeNull());
      expect(screen.getByText("Fiyatsız parça")).toBeTruthy();
      await click(screen.getByRole("button", { name: /^Alış fiyatı/u }));
      const field = screen.getByRole("textbox", { name: "Alış fiyatı" });
      fireEvent.change(field, { target: { value: "125,50" } });
      await act(async () => {
        fireEvent.keyDown(field, { key: "Enter" });
        await Promise.resolve();
      });
      await vi.waitFor(() =>
        expect(
          rowOf(world.call("catalog.product:get", bare.id)).purchase_price
        ).toBe(1_255_000)
      );
    },
    SLOW
  );

  it(
    "say a card's price is missing and page its movements past the first ones",
    async () => {
      const card = save(world, "catalog.product", {
        code: "BOS",
        name: "Fiyatsız parça",
      });
      for (let count = 0; count < 205; count += 1)
        valueOf(
          world.call("parts.stock.enter", {
            product: card.id,
            quantity: PIECE,
            ...(count === 0 ? { note: "İlk giriş" } : {}),
          })
        );
      show(<PartPage id={card.id} />);
      expect(await screen.findByTestId("part-cost-missing")).toBeTruthy();
      await click(screen.getByRole("tab", { name: /Hareketler/ }));
      expect(screen.queryByText("İlk giriş")).toBeNull();
      await click(await screen.findByRole("button", { name: "3" }));
      expect(await screen.findByText("İlk giriş")).toBeTruthy();
    },
    SLOW
  );

  it(
    'open the new record with Ctrl+N where the button does not say "Yeni"',
    async () => {
      show(<PartsPage tab="packages" />);
      await screen.findAllByRole("button", { name: "Paket ekle" });
      expect(screen.queryByRole("dialog")).toBeNull();
      await act(async () => {
        fireEvent.keyDown(document.body, {
          key: "n",
          code: "KeyN",
          ctrlKey: true,
        });
        await Promise.resolve();
      });
      expect(await screen.findByRole("dialog")).toBeTruthy();
    },
    SLOW
  );

  /** Types a counted quantity over the one the cell shows. */
  const type = async (cell: RegExp, counted: string): Promise<void> => {
    await click(await screen.findByRole("button", { name: cell }));
    const field = document.activeElement as HTMLInputElement;
    fireEvent.change(field, { target: { value: counted } });
    await act(async () => {
      fireEvent.keyDown(field, { key: "Enter" });
      await Promise.resolve();
    });
  };
  const onHand = (product: string): number =>
    valueOf<{ stock: { onHand: number } }>(
      world.call("parts.part.view", { product })
    ).stock.onHand;

  it(
    "take the counted quantity in the parts list, a service's cell closed",
    async () => {
      const part = partCard(world, "BALATA").id;
      partCard(world, "SERI", { tracking: "serial" });
      show(<PartsPage />);
      await screen.findByText("Parça SERI");
      // The serial part changes with its numbers: only one stock cell opens.
      expect(screen.getAllByRole("button", { name: /^Stok:? /u })).toHaveLength(
        1
      );
      await type(/^Stok:? /u, "12");
      await vi.waitFor(() => expect(onHand(part)).toBe(12 * PIECE));
    },
    SLOW
  );

  it(
    "take it on the part's page, and take it back from its movements",
    async () => {
      const part = partCard(world, "BALATA").id;
      show(<PartPage id={part} tab="stock" />);
      await type(/^Elde:? /u, "7");
      await vi.waitFor(() => expect(onHand(part)).toBe(7 * PIECE));
      await click(screen.getByRole("tab", { name: /Hareketler/ }));
      expect(await screen.findByText("Stok düzeltmesi")).toBeTruthy();
      const table = screen.getByRole("table");
      await click(within(table).getByRole("button", { name: "Geri al" }));
      await vi.waitFor(() => expect(onHand(part)).toBe(0));
      expect(await screen.findByText("Stok düzeltmesi iptali")).toBeTruthy();
      expect(
        within(table).queryByRole("button", { name: "Geri al" })
      ).toBeNull();
    },
    SLOW
  );
});
