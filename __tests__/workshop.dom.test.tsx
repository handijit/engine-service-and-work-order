import { ProgramFrame } from "@handijitcom/app-kit/program-react";
import { defineServiceProgram } from "@handijitcom/engine-service-and-work-order";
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

import { ServiceProvider } from "../lib/react/kit";
import { WorkshopPage } from "../lib/react/pages/workshop";
import { save, SLOW, valueOf } from "./support/world";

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

const PROFILE = defineServiceProgram({
  sector: "test",
  terms: {},
  menu: ["today", "workshop", "customers", "staff", "reports"],
  intake: {
    title: "Kabul",
    codeLabel: "Plaka",
    codePlaceholder: "34 ABC 123",
    isVehicle: true,
    finishLabel: "Bitir",
    receives: "work-order",
  },
  customerTabs: ["customers", "objects"],
  modules: [],
});

type Row = {
  id: string;
  customer: string;
  phone: string;
  plate: string;
  title: string | null;
  starts_at: string;
  resources: string[];
};
let world: TestWorld;
const listed = (): readonly Row[] =>
  valueOf<{ rows: Row[] }>(world.call("planning.appointments", {})).rows;

beforeEach(() => {
  world = createTestWorld({ now: () => Date.now() });
  (window as unknown as { desktop: object }).desktop = {
    invoke: () => Promise.resolve(null),
    on: () => () => undefined,
    platform: "darwin",
  };
});
afterEach(() => {
  cleanup();
  world.close();
});

const press = async (element: HTMLElement): Promise<void> => {
  await act(async () => {
    fireEvent.click(element);
    await Promise.resolve();
  });
};
const show = (): void => {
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
      initial={{ view: "workshop", tab: "appointments" } as never}
      items={[]}
      settings={
        { id: "settings", route: { view: "settings" }, icon: null } as never
      }
      help={[]}
      helpScreenOf={() => "today" as never}
    >
      {() => (
        <ServiceProvider bridge={bridge as never} profile={PROFILE}>
          <WorkshopPage tab="appointments" />
        </ServiceProvider>
      )}
    </ProgramFrame>
  );
};
const openNew = async (): Promise<HTMLElement> => {
  await screen.findByText("Randevu yok.");
  await press(
    screen.getAllByRole("button", { name: "Yeni randevu" })[0] as HTMLElement
  );
  const dialog = await screen.findByRole("dialog");
  // Today or the next working morning is in it already.
  await waitFor(() =>
    expect(
      within(dialog).getByLabelText<HTMLInputElement>(/Gün ve saat/u).value
    ).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:00$/u)
  );
  return dialog;
};
/** Types in the one box and takes the row that carries `label`. */
const choose = async (
  dialog: HTMLElement,
  text: string,
  label: RegExp
): Promise<void> => {
  const field = within(dialog).getByRole("combobox", {
    name: /ya da müşteri/u,
  });
  await press(field);
  fireEvent.change(field, { target: { value: text } });
  await press(await screen.findByRole("option", { name: label }));
};
const book = (dialog: HTMLElement): Promise<void> =>
  press(within(dialog).getByRole("button", { name: "Randevu ver" }));

describe("the appointments of the workshop", () => {
  it(
    "are given by a plate on record, with nobody chosen yet",
    async () => {
      const owner = save(world, "party.account", {
        name: "Ahmet Demir",
        kind: "individual",
        phone: "0532 111 22 33",
      });
      save(world, "vehicle.profile", {
        plate: "34 ABC 123",
        owner: owner.id,
      });
      show();
      const dialog = await openNew();
      await book(dialog);
      await within(dialog).findByText("Kimin geleceğini yazın.");
      // Said at its own field, not as a failure of the program.
      expect(within(dialog).queryByText(/İşlem yapılamadı/u)).toBeNull();
      await choose(dialog, "34ABC", /34 ABC 123/u);
      await book(dialog);
      const row = await screen.findByRole("row", { name: /34 ABC 123/u });
      expect(row.textContent).toMatch(/Ahmet Demir/u);
      expect(row.textContent).toMatch(/Seçilmedi/u);
      expect(listed()).toMatchObject([{ resources: [] }]);
    },
    SLOW
  );

  it(
    "take somebody new with a name and a phone, are put right and deleted",
    async () => {
      show();
      const dialog = await openNew();
      await choose(dialog, "Elif Arslan", /Yeni: Elif Arslan/u);
      expect(
        within(dialog).getByLabelText<HTMLInputElement>(/adı/u).value
      ).toBe("Elif Arslan");
      const phone = within(dialog).getByLabelText(/Telefon/u);
      fireEvent.change(phone, { target: { value: "12" } });
      await book(dialog);
      // The unreadable phone is said at its own box.
      await waitFor(() =>
        expect(phone.getAttribute("aria-invalid")).toBe("true")
      );
      fireEvent.change(phone, { target: { value: "0533 444 55 66" } });
      await book(dialog);
      const row = await screen.findByRole("row", { name: /Elif Arslan/u });
      await press(within(row).getByRole("button", { name: /işlem/iu }));
      await press(await screen.findByRole("menuitem", { name: "Düzelt" }));
      const again = await screen.findByRole("dialog");
      fireEvent.change(within(again).getByLabelText(/Ne için/u), {
        target: { value: "Fren sesi" },
      });
      await press(within(again).getByRole("button", { name: "Kaydet" }));
      await waitFor(() =>
        expect(listed()).toMatchObject([
          { customer: "Elif Arslan", title: "Fren sesi" },
        ])
      );
      const changed = await screen.findByRole("row", { name: /Fren sesi/u });
      await press(within(changed).getByRole("button", { name: /işlem/iu }));
      await press(await screen.findByRole("menuitem", { name: "Sil" }));
      await press(
        within(
          await screen.findByRole("dialog", { name: "Randevu silinsin mi?" })
        ).getByRole("button", {
          name: "Sil",
        })
      );
      await waitFor(() => expect(listed()).toEqual([]));
    },
    SLOW
  );

  it(
    "keep a plate nobody knows in their words",
    async () => {
      show();
      const dialog = await openNew();
      await choose(dialog, "06 yen 01", /Yeni: 06 yen 01/iu);
      expect(
        within(dialog).getByLabelText<HTMLInputElement>(/adı/u).value
      ).toBe("");
      await book(dialog);
      await waitFor(() =>
        expect(listed()).toMatchObject([{ customer: "", title: "06 YEN 01" }])
      );
    },
    SLOW
  );
});
