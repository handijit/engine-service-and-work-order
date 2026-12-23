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
/** The photos' channel is cut (the disk, the window). */
let photosFail = false;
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
                ? photosFail
                  ? Promise.reject(new Error("cut"))
                  : { outcomes: [{ status: "added" }] }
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
  // The screen's own title may carry the step's name too.
  expect(
    screen.getAllByRole("heading", { name: heading }).length
  ).toBeGreaterThan(0);
};
const leavesUnasked = async (view: string): Promise<void> => {
  await screen.findByText(`left to ${view}`);
  expect(question()).toBeNull();
};
const dropPhoto = async (): Promise<void> => {
  const input = document.querySelector("input[type=file]") as HTMLElement;
  fireEvent.change(input, {
    target: { files: [new File(["x"], "on.jpg", { type: "image/jpeg" })] },
  });
  await screen.findByRole("img", { name: "on.jpg" });
};
/** A vehicle not on record yet: its owner's fields open under its plate as it is typed. */
const register = async (): Promise<void> => {
  await type(/^Plaka/, "34kyp101");
  await staysAsked("Kabul");
  expect(screen.getByLabelText<HTMLInputElement>(/^Plaka/).value).toBe(
    "34 KYP 101"
  );
  await type(await ownerField(), "Deneme Kişi");
};
const ownerField = async (): Promise<RegExp> => {
  await screen.findByLabelText(/^Sahibinin adı/);
  return /^Sahibinin adı/;
};
const count = (table: string): number =>
  world.read<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`)[0]?.n ?? 0;

describe("leaving an intake", () => {
  it(
    "asks on a vehicle's one screen while it holds something, and not once it is done",
    async () => {
      // The only work type: the wizard chooses it.
      save(world, "workorder.type", {
        code: "B",
        name: "Bakım",
        stage_set: "standart",
      });
      await show("work-order");
      await register();
      await type(/^Şikâyet$/, "Fren sesi");
      await dropPhoto();
      await staysAsked("Kabul");
      expect(screen.getByLabelText<HTMLInputElement>(/^Şikâyet$/).value).toBe(
        "Fren sesi"
      );
      screen.getByRole("img", { name: "on.jpg" });
      await press("Kabul et");
      await screen.findByRole("heading", { name: "Özet" });
      await press("Bitir");
      await leavesUnasked("work-order");
    },
    SLOW
  );

  it(
    "opens one work order and one customer when the photos are cut and it is accepted again",
    async () => {
      save(world, "workorder.type", {
        code: "B",
        name: "Bakım",
        stage_set: "standart",
      });
      photosFail = true;
      await show("work-order");
      await register();
      await dropPhoto();
      await press("Kabul et");
      await screen.findByText(/Fotoğraflar eklenemedi/);
      photosFail = false;
      await press("Kabul et");
      await screen.findByRole("heading", { name: "Özet" });
      expect(count("workorder_work_order")).toBe(1);
      expect(count("party_account")).toBe(1);
      expect(count("asset_object")).toBe(1);
    },
    SLOW
  );

  it(
    "says what is missing of a new vehicle and registers nothing",
    async () => {
      save(world, "workorder.type", {
        code: "B",
        name: "Bakım",
        stage_set: "standart",
      });
      await show("work-order");
      await type(/^Plaka/, "34 KYP 103");
      await press("Kabul et");
      await screen.findByText(/Bu plaka kayıtlı değil/);
      expect(count("asset_object")).toBe(0);
    },
    SLOW
  );

  it(
    "asks on a tyre set's one screen, its fields changed after it was taken in too",
    async () => {
      await show("tyre-set");
      await register();
      await type(/^Ebat/, "205/55 R16");
      await staysAsked("Kabul");
      expect(screen.getByLabelText<HTMLInputElement>(/^Ebat/).value).toBe(
        "205/55 R16"
      );
      await dropPhoto();
      await press("Kabul et");
      await screen.findByRole("heading", { name: "Göz ve etiket" });
      await settle(() =>
        fireEvent.click(
          within(screen.getByTestId("tyre-intake")).getByRole("button", {
            name: "Geri",
          })
        )
      );
      await type(/^Ebat/, "195/65 R15");
      await staysAsked("Kabul");
      await press("Kabul et");
      await screen.findByRole("heading", { name: "Göz ve etiket" });
      // The change is written, the photo attached: nothing is left to lose.
      await toMenu();
      await leavesUnasked("reports");
    },
    SLOW
  );

  it(
    "takes in a job of a past day that is already handed over",
    async () => {
      save(world, "workorder.type", {
        code: "B",
        name: "Bakım",
        stage_set: "standart",
      });
      await show("work-order");
      expect(screen.queryByTestId("past-over")).toBeNull();
      await register();
      await type(/^Kabul tarihi/, "2026-12-01");
      await settle(() =>
        fireEvent.click(screen.getByLabelText("Bu iş teslim edildi"))
      );
      await type(/^Teslim tarihi/, "2026-12-03");
      await press("Kabul et");
      await screen.findByRole("heading", { name: "Özet" });
      screen.getByText(/03\.12\.2026 tarihinde teslim edildi/);
      expect(
        world.read("SELECT received_on, delivered_on FROM service_past_job")
      ).toEqual([{ received_on: "2026-12-01", delivered_on: "2026-12-03" }]);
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
