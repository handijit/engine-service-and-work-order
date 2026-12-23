import { ProgramFrame } from "@handijitcom/app-kit/program-react";
import { defineServiceProgram } from "@handijitcom/engine-service-and-work-order";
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
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ServiceProvider } from "../lib/react/kit";
import { WorkOrderPage } from "../lib/react/pages/work-order";
import { orderSetup, partCard, partLine, step } from "./support/parts";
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

const PROFILE = defineServiceProgram({
  sector: "test",
  terms: { object: "Araç" },
  menu: ["today", "work-orders", "customers", "staff", "reports"],

  customerTabs: ["customers"],
  modules: ["approval"],
});

let world: TestWorld;
let order: string;
let part: string;
beforeEach(() => {
  world = createTestWorld();
  (window as unknown as { desktop: object }).desktop = {
    invoke: () => Promise.resolve(null),
    on: () => () => undefined,
    platform: "darwin",
  };
  const { type, account } = orderSetup(world);
  part = partCard(world, "BALATA").id;
  order = save(world, "workorder.work-order", {
    type: type.id,
    account: account.id,
    complaint: "Fren sesi",
  }).id;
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
      initial={{ view: "work-order", id: order } as never}
      items={[]}
      settings={
        { id: "settings", route: { view: "settings" }, icon: null } as never
      }
      help={[]}
      helpScreenOf={() => "parts" as never}
    >
      {() => (
        <ServiceProvider bridge={bridge as never} profile={PROFILE}>
          {screenOf}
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
const row = (): HTMLElement => screen.getByTestId("line-row");
const field = (name: RegExp): HTMLInputElement =>
  within(row()).getByLabelText<HTMLInputElement>(name);
const type = (name: RegExp, value: string): Promise<void> =>
  settle(() => fireEvent.change(field(name), { target: { value } }));
/** Types in the row's list and takes its row of that name. */
const choose = async (list: RegExp, text: string, name: RegExp) => {
  await settle(() =>
    fireEvent.click(within(row()).getByRole("combobox", { name: list }))
  );
  const box = await screen
    .findByRole("textbox", { hidden: true, name: /arayın/ })
    .catch(() => screen.getByPlaceholderText(/arayın/));
  await settle(() => fireEvent.change(box, { target: { value: text } }));
  const option = await screen.findByRole("option", { name, hidden: true });
  await settle(() => fireEvent.click(option));
};
const enter = (): Promise<void> => settle(() => fireEvent.submit(row()));
const lines = (): readonly {
  kind: string;
  description: string;
  quantity: number;
}[] =>
  valueOf<{ lines: { kind: string; description: string; quantity: number }[] }>(
    world.call("workorder.line.list", { workOrder: order })
  ).lines;

describe("a work order's lines", () => {
  it(
    "are added one after another in the row under the list, as typed or from the list",
    async () => {
      show(<WorkOrderPage id={order} />);
      await screen.findByTestId("line-row");
      // Nothing written: said under the fields, nothing added.
      await enter();
      screen.getByText("Listeden seçin ya da yapılan işi yazın.");
      expect(lines()).toHaveLength(0);

      await choose(/yapılan iş/, "Balata değişimi", /Balata değişimi/);
      expect(document.activeElement).toBe(field(/^İşçilik ücreti/));
      await type(/^İşçilik ücreti/, "750");
      // Enter twice in a hurry adds one line.
      await settle(() => {
        fireEvent.submit(row());
        fireEvent.submit(row());
      });
      await screen.findByText("Balata değişimi");
      expect(lines()).toHaveLength(1);
      await waitFor(() => expect(field(/^İşçilik ücreti/).value).toBe(""));
      expect(document.activeElement).toBe(
        within(row()).getByRole("combobox", { name: /yapılan iş/ })
      );

      await settle(() =>
        fireEvent.click(within(row()).getByRole("radio", { name: "Parça" }))
      );
      await choose(/ya da açıklama/, "BALATA", /Parça BALATA/);
      expect(document.activeElement).toBe(field(/^Miktar/));
      within(row()).getByLabelText("Stoktan düş");
      await type(/^Miktar/, "2");
      await enter();
      await waitFor(() => expect(lines()).toHaveLength(2));
      expect(lines()[1]).toMatchObject({ kind: "part", quantity: 20_000 });
    },
    SLOW
  );

  it(
    "are changed in the same row and removed after a question",
    async () => {
      partLine(world, order, part, 10_000);
      show(<WorkOrderPage id={order} />);
      await settle(() => undefined);
      const cell = await screen.findByRole("cell", { name: "Parça" });
      await settle(() => fireEvent.click(cell));
      await waitFor(() =>
        expect(row().getAttribute("aria-label")).toBe("Kalemi düzenle")
      );
      await type(/^Miktar/, "3");
      await enter();
      await waitFor(() => expect(lines()[0]?.quantity).toBe(30_000));
      await waitFor(() =>
        expect(row().getAttribute("aria-label")).toBe("Yeni kalem")
      );
      await settle(() =>
        fireEvent.click(screen.getByRole("button", { name: /^Sil:/ }))
      );
      await settle(() =>
        fireEvent.click(
          screen.getByRole("button", { name: "Kalemi sil", hidden: true })
        )
      );
      await waitFor(() => expect(lines()).toHaveLength(0));
    },
    SLOW
  );

  it(
    "are only read once the job is done; the rest is told in Bilgiler",
    async () => {
      partLine(world, order, part, 10_000);
      step(world, order, "start");
      show(<WorkOrderPage id={order} />);
      await screen.findByRole("button", { name: "Parça bekliyor" });
      step(world, order, "complete");
      await settle(() =>
        fireEvent.click(screen.getByRole("tab", { name: "Bilgiler" }))
      );
      await screen.findByText("Fren sesi");
      screen.getByRole("heading", { name: "Fatura ve tahsilat" });
      screen.getByRole("heading", { name: "Geçmiş" });
      expect(screen.getAllByRole("tab")).toHaveLength(2);
    },
    SLOW
  );
});
