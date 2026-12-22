import { ProgramFrame } from "@handijitcom/app-kit/program-react";
import { defineServiceProgram } from "@handijitcom/engine-service-and-work-order";
import type { ServiceProgramProfile } from "@handijitcom/engine-service-and-work-order";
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

import { ServiceProvider } from "../lib/react/kit";
import { IntakeWizard } from "../lib/react/pages/intake";
import { TyreIntakeWizard } from "../lib/react/pages/storage-intake";
import type { ServiceRoute } from "../lib/react/routes";
import { save, SLOW } from "./support/world";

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

const programOf = (
  receives: "work-order" | "tyre-set"
): ServiceProgramProfile =>
  defineServiceProgram({
    sector: "test",
    terms: { object: "Araç" },
    menu: ["today", "intake", "work-orders", "storage", "staff", "reports"],
    intake: {
      title: "Kabul",
      codeLabel: "Plaka",
      codePlaceholder: "34 ABC 123",
      isVehicle: true,
      finishLabel: "Bitir",
      receives,
    },
    customerTabs: ["customers", "objects"],
    modules: ["safekeeping"],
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

/** The intake in the program's frame, over the world's own channels, with one way out in the menu. */
const show = async (
  receives: "work-order" | "tyre-set",
  code?: string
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
              : channel === "attachments:photos"
                ? { outcomes: [{ status: "added" }] }
                : []
      ),
  };
  const Intake = receives === "tyre-set" ? TyreIntakeWizard : IntakeWizard;
  await settle(() => {
    render(
      <ProgramFrame<ServiceRoute>
        name="Program"
        glyph={"wrench" as never}
        bridge={bridge as never}
        initial={{ view: "intake" }}
        items={
          [
            { id: "reports", label: "Raporlar", route: { view: "reports" } },
          ] as never
        }
        settings={{ id: "settings", route: { view: "settings" }, icon: null }}
        help={[]}
        helpScreenOf={() => "parts"}
      >
        {(route) => (
          <ServiceProvider
            bridge={bridge as never}
            profile={programOf(receives)}
          >
            {route.view === "intake" ? (
              <Intake {...(code === undefined ? {} : { code })} />
            ) : (
              <p>{`left to ${route.view}`}</p>
            )}
          </ServiceProvider>
        )}
      </ProgramFrame>
    );
  });
};

const type = (name: RegExp, value: string): Promise<void> =>
  settle(() =>
    fireEvent.change(screen.getByLabelText(name), { target: { value } })
  );
const press = (name: string): Promise<void> =>
  settle(() => fireEvent.click(screen.getByRole("button", { name })));
const toMenu = (): Promise<void> =>
  settle(() => fireEvent.click(screen.getByRole("link", { name: "Raporlar" })));
/** The question before what was entered is dropped, or null. */
const question = (): HTMLElement | null =>
  screen.queryByRole("button", { name: "Kaydetmeden devam et" });

/** Leaves by the menu, is asked, stays: the step and what it holds are still there. */
const staysAsked = async (heading: string): Promise<void> => {
  await toMenu();
  await waitFor(() => expect(question()).not.toBeNull());
  await settle(() =>
    fireEvent.click(
      within(
        question()?.closest(
          "dialog, [role=alertdialog], [role=dialog]"
        ) as HTMLElement
      ).getByRole("button", { name: "Vazgeç" })
    )
  );
  await waitFor(() => expect(question()).toBeNull());
  screen.getByRole("heading", { name: heading });
};
const leavesUnasked = async (view: string): Promise<void> => {
  await screen.findByText(`left to ${view}`);
  expect(question()).toBeNull();
};
const dropPhoto = async (): Promise<void> => {
  await screen.findByRole("heading", { name: "Fotoğraf" });
  const input = document.querySelector("input[type=file]") as HTMLElement;
  fireEvent.change(input, {
    target: { files: [new File(["x"], "on.jpg", { type: "image/jpeg" })] },
  });
  await screen.findByRole("img", { name: "on.jpg" });
};
/** The first step: a vehicle not on record yet, registered with its owner. */
const register = async (): Promise<void> => {
  await type(/^Plaka/, "34 KYP 101");
  await staysAsked("Araç");
  expect(screen.getByLabelText<HTMLInputElement>(/^Plaka/).value).toBe(
    "34 KYP 101"
  );
  await press("İleri");
  await screen.findByLabelText(/^Sahibinin adı/);
  await type(/^Sahibinin adı/, "Deneme Kişi");
  await press("İleri");
};

describe("leaving an intake", () => {
  it(
    "asks on every step of a vehicle's that holds something, and not once it is done",
    async () => {
      // The only work type: the wizard chooses it.
      save(world, "workorder.type", {
        code: "B",
        name: "Bakım",
        stage_set: "standart",
      });
      await show("work-order");
      await register();
      await screen.findByRole("heading", { name: "Şikâyet ve kabul" });
      await type(/^Şikâyet$/, "Fren sesi");
      await staysAsked("Şikâyet ve kabul");
      expect(screen.getByLabelText<HTMLInputElement>(/^Şikâyet$/).value).toBe(
        "Fren sesi"
      );
      await press("İleri");
      // The work order is open; the photo is not on it yet.
      await dropPhoto();
      await staysAsked("Fotoğraf");
      screen.getByRole("img", { name: "on.jpg" });
      await press("İleri");
      await screen.findByRole("heading", { name: "Özet" });
      await press("Bitir");
      await leavesUnasked("work-order");
    },
    SLOW
  );

  it(
    "asks on every step of a tyre set's, its fields changed after it was taken in too",
    async () => {
      await show("tyre-set");
      await register();
      await screen.findByRole("heading", { name: "Takım bilgisi" });
      await type(/^Ebat/, "205/55 R16");
      await staysAsked("Takım bilgisi");
      expect(screen.getByLabelText<HTMLInputElement>(/^Ebat/).value).toBe(
        "205/55 R16"
      );
      await press("İleri");
      await dropPhoto();
      await staysAsked("Fotoğraf");
      await press("İleri");
      await screen.findByRole("heading", { name: "Göz ve etiket" });
      const back = (): Promise<void> =>
        settle(() =>
          fireEvent.click(
            within(screen.getByTestId("tyre-intake")).getByRole("button", {
              name: "Geri",
            })
          )
        );
      await back();
      await back();
      await type(/^Ebat/, "195/65 R15");
      await staysAsked("Takım bilgisi");
      await press("İleri");
      await screen.findByRole("heading", { name: "Fotoğraf" });
      // The change is written, the photo attached: nothing is left to lose.
      await toMenu();
      await leavesUnasked("reports");
    },
    SLOW
  );

  it(
    "asks nothing of an intake opened with its code until something is entered",
    async () => {
      await show("work-order", "34 KYP 102");
      await toMenu();
      await leavesUnasked("reports");
    },
    SLOW
  );
});
