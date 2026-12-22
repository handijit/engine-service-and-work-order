import { ProgramFrame } from "@handijitcom/app-kit/program-react";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ServiceProvider } from "../lib/react/kit";
import { PartPage } from "../lib/react/pages/part";
import { PartsPage } from "../lib/react/pages/parts";
import { partCard } from "./support/parts";
import { save, SLOW, valueOf } from "./support/world";

// The frame around a program's screens: its updates and licence are other packages' screens.
vi.mock("@handijitcom/electron/renderer", () => ({
  syncTheme: () => () => undefined,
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
              partsTabs: ["products"],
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
    'filter the list to "Alış fiyatı eksik" and open the price from it',
    async () => {
      partCard(world, "DOLU");
      save(world, "catalog.product", { code: "BOS", name: "Fiyatsız parça" });
      show(<PartsPage />);
      await click(
        await screen.findByRole("button", { name: "Alış fiyatı eksik (1)" })
      );
      await vi.waitFor(() => expect(screen.queryByText("DOLU")).toBeNull());
      expect(screen.getByText("Fiyatsız parça")).toBeTruthy();
      await click(screen.getByRole("button", { name: "Fiyatı gir" }));
      expect(
        (await screen.findByTestId("record-dialog-product")).textContent
      ).toContain("Alış fiyatı (KDV hariç)");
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
});
