import { ProgramFrame } from "@handijitcom/app-kit/program-react";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { act, render } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ServiceProvider, useCellSave, usePhoneSave } from "../lib/react/kit";
import { rowOf, save, SLOW, valueOf } from "./support/world";
import type { Row } from "./support/world";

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
const show = async (screenOf: ReactElement): Promise<void> => {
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
      initial={{ view: "customers" } as never}
      items={[]}
      settings={
        { id: "settings", route: { view: "settings" }, icon: null } as never
      }
      help={[]}
      helpScreenOf={() => "customers" as never}
    >
      {() => (
        <ServiceProvider
          bridge={bridge as never}
          profile={
            {
              sector: "x",
              terms: {},
              menu: ["customers"],
              customerTabs: [],
              modules: ["party"],
            } as never
          }
        >
          {screenOf}
        </ServiceProvider>
      )}
    </ProgramFrame>
  );
  await act(async () => {
    await new Promise((done) => setTimeout(done, 50));
  });
};
describe("a table's cells over other records", () => {
  it(
    "writes a customer's phone on the card, unless the card's changed since the list was read",
    async () => {
      const account = save(world, "party.account", {
        name: "Ayşe Demir",
        kind: "individual",
        phone: "0532 111 22 33",
      });
      const reload = vi.fn();
      let savePhone!: ReturnType<typeof usePhoneSave>;
      const Probe = (): null => {
        savePhone = usePhoneSave(reload);
        return null;
      };
      await show(<Probe />);
      const phoneOf = (): unknown =>
        rowOf(world.call("party.account:get", account.id)).phone;
      const read = phoneOf() as string;
      let answer: string | null = "";
      await act(async () => {
        answer = await savePhone(account.id, read, "0532 444 55 66");
      });
      expect(answer).toBeNull();
      expect(phoneOf()).toBe("+905324445566");
      await act(async () => {
        answer = await savePhone(account.id, read, "0532 777 88 99");
      });
      expect(answer).toBe(
        "Bu telefon başka yerde değişti; yenisi gösteriliyor."
      );
      expect(phoneOf()).toBe("+905324445566");
      expect(reload).toHaveBeenCalledTimes(2);
    },
    SLOW
  );

  it(
    "writes a device's name and a staff member's duty with the version its list carries",
    async () => {
      const type = save(world, "asset.type", { code: "K", name: "Kombi" });
      save(world, "asset.object", {
        type: type.id,
        code: "KMB-1",
        name: "Eski ad",
        status: "active",
      });
      valueOf(
        world.call("personnel.staff.create", {
          name: "Cemal",
          title: "Usta",
          hiredOn: "2026-01-05",
          salary: 0,
          isPlanned: false,
        })
      );
      const saves: Record<string, ReturnType<typeof useCellSave>> = {};
      const Probe = (): null => {
        saves.object = useCellSave("asset.object", () => undefined);
        saves.staff = useCellSave("staff.employee", () => undefined);
        return null;
      };
      await show(<Probe />);
      const firstOf = (channel: string): Row & { version: number } =>
        valueOf<{ rows: (Row & { version: number })[] }>(
          world.call(channel, {})
        ).rows[0] as Row & { version: number };
      await act(async () => {
        expect(
          await saves.object?.(firstOf("workorder.view.objects"), {
            name: "Demirdöküm Nitromix",
          })
        ).toBeNull();
        expect(
          await saves.staff?.(firstOf("personnel.summary"), {
            title: "Kalfa",
          })
        ).toBeNull();
      });
      expect(firstOf("workorder.view.objects").name).toBe(
        "Demirdöküm Nitromix"
      );
      expect(firstOf("personnel.summary").title).toBe("Kalfa");
    },
    SLOW
  );
});
