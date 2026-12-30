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
import { CustomersPage } from "../lib/react/pages/customers";
import { TodayPage } from "../lib/react/pages/today";
import type { ServiceRoute } from "../lib/react/routes";
import { EARLIER_NOW, withEarlier } from "./support/earlier";
import { refusalOf, save, SLOW, valueOf } from "./support/world";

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

/** A program without the reminders' module, as a phone repair is. */
const MODULES = [
  "core",
  "party",
  "attachments",
  "messaging",
  "catalog",
  "staff",
  "asset",
  "forms",
  "workorder",
  "billing",
  "planning",
  "outputs",
  "dashboard",
  "transfer",
  "sample",
  "shell",
  "intake",
  "parts",
  "warranty",
  "commission",
  "personnel",
];
const PROFILE = defineServiceProgram({
  sector: "test",
  terms: {},
  menu: ["today", "work-orders", "customers", "staff", "reports"],
  customerTabs: ["customers", "objects"],
  modules: ["commission", "personnel"],
});
const DUE_DAY = Date.parse("2026-12-22T07:00:00.000Z");

type Deferred = {
  rows: { id: string; version: number; title: string; status: string }[];
  total: number;
  due: number;
};
let world: TestWorld;
let clock = EARLIER_NOW;
const listed = (input: object = { limit: 10 }): Deferred =>
  valueOf<Deferred>(world.call("workorder.deferred.list", input));
const answer = (
  { id, version }: { id: string; version: number },
  given: string
): unknown =>
  world.call("workorder.deferred.answer", { id, version, answer: given });

beforeEach(() => {
  clock = EARLIER_NOW;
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
const openEarlier = (): void => {
  world = withEarlier("14.5.2", (file) =>
    createTestWorld({ now: () => clock, file, modules: MODULES })
  );
};

/** The program's frame over the world's own channels, from `initial` on. */
const show = (initial: ServiceRoute): void => {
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
      initial={initial as never}
      items={[]}
      settings={
        { id: "settings", route: { view: "settings" }, icon: null } as never
      }
      help={[]}
      helpScreenOf={() => "today" as never}
    >
      {(route: unknown) => {
        const { view, tab } = route as { view: string; tab?: string };
        return (
          <ServiceProvider bridge={bridge as never} profile={PROFILE}>
            {view === "today" ? (
              <TodayPage />
            ) : (
              <CustomersPage
                key={tab}
                {...(tab === undefined ? {} : { tab })}
              />
            )}
          </ServiceProvider>
        );
      }}
    </ProgramFrame>
  );
};
/** The work's row (a toast of the test before may name it too). */
const rowOfWork = (work: RegExp): HTMLElement =>
  screen.getByRole("row", { name: work });
const press = async (at: HTMLElement): Promise<void> => {
  await act(async () => {
    fireEvent.click(at);
    await Promise.resolve();
  });
};

describe("the works an earlier version deferred, in a program without reminders", () => {
  it(
    "have a tab of Müşteriler while one is waiting, and none after the last",
    async () => {
      openEarlier();
      expect(listed()).toMatchObject({ total: 3, due: 0 });
      show({ view: "customers", tab: "recalls" });
      await screen.findByRole("tab", { name: /Hatırlatmalar/u });
      await screen.findByRole("row", { name: /Rot değişimi/u });
      // Nothing is deferred anew, and no list of the module that is off.
      expect(screen.queryByRole("button", { name: "Ertele" })).toBeNull();
      await press(
        within(rowOfWork(/Rot değişimi/u)).getByRole("button", {
          name: "Aradım",
        })
      );
      await waitFor(() =>
        expect(rowOfWork(/Rot değişimi/u).textContent).toContain("Arandı")
      );
      for (let left = 3; left > 0; left -= 1) {
        await waitFor(() =>
          expect(
            screen.getAllByRole("button", { name: /^Diğer işlemler, /u })
          ).toHaveLength(left)
        );
        await press(
          screen.getAllByRole("button", {
            name: /^Diğer işlemler, /u,
          })[0] as HTMLElement
        );
        await press(
          await screen.findByRole("menuitem", { name: "Listeden kaldır" })
        );
      }
      await waitFor(() =>
        expect(screen.queryByRole("tab", { name: /Hatırlatmalar/u })).toBeNull()
      );
      await screen.findByRole("tab", { name: /Müşteriler/u, selected: true });
      expect(listed()).toMatchObject({ total: 0, due: 0 });
    },
    SLOW
  );

  it(
    "are said on Bugün from their day on, which opens the tab",
    async () => {
      openEarlier();
      show({ view: "today" });
      await screen.findByTestId("today-page");
      await screen.findByText("Bekleyen işler");
      expect(screen.queryByText("Ertelenen işler")).toBeNull();
      cleanup();
      clock = DUE_DAY;
      show({ view: "today" });
      await screen.findByText(/1 işin günü geldi/u);
      await press(screen.getByText("Ertelenen işler"));
      await screen.findByRole("row", { name: /Rot değişimi/u });
    },
    SLOW
  );

  it(
    "are booked from the row, asked about again on the appointment's day",
    async () => {
      openEarlier();
      clock = DUE_DAY;
      save(world, "planning.resource", {
        name: "Cemal",
        employee: save(world, "staff.employee", { name: "Cemal" }).id,
      });
      show({ view: "customers", tab: "recalls" });
      await screen.findByRole("row", { name: /Rot değişimi/u });
      await press(
        within(rowOfWork(/Rot değişimi/u)).getByRole("button", {
          name: "Randevu ver",
        })
      );
      const dialog = await screen.findByRole("dialog");
      fireEvent.change(within(dialog).getByLabelText(/Gün ve saat/u), {
        target: { value: "2026-12-24T10:00" },
      });
      await press(within(dialog).getByRole("button", { name: "Randevu ver" }));
      await waitFor(() =>
        expect(rowOfWork(/Rot değişimi/u).textContent).toMatch(
          /24\.12\.2026.*Randevu verildi/u
        )
      );
      expect(listed()).toMatchObject({ total: 3, due: 0 });
      clock = Date.parse("2026-12-24T07:00:00.000Z");
      expect(listed().due).toBe(1);
    },
    SLOW
  );

  it(
    "leave with the next job of their device, once called",
    () => {
      openEarlier();
      const [first] = listed().rows as [Deferred["rows"][number]];
      valueOf(answer(first, "called"));
      const { object, account } = first as unknown as {
        object: string;
        account: string;
      };
      const type = valueOf<{ rows: { id: string }[] }>({
        ok: true,
        value: world.call("workorder.type:list", { limit: 1 }),
      }).rows[0]?.id;
      save(world, "workorder.work-order", { type, account, object });
      expect(listed().rows.map(({ id }) => id)).not.toContain(first.id);
      expect(listed({ search: "yok böyle biri", limit: 10 }).total).toBe(0);
      // A closed one takes no answer.
      const [second] = listed().rows as [Deferred["rows"][number]];
      valueOf(answer(second, "dismissed"));
      expect(
        refusalOf(answer({ ...second, version: second.version + 1 }, "called"))
          .code
      ).toBe("WRONG_STATUS");
    },
    SLOW
  );

  it(
    "are nowhere in a file that has none",
    async () => {
      world = createTestWorld({ now: () => clock, modules: MODULES });
      expect(listed({})).toEqual({ rows: [], total: 0, due: 0 });
      show({ view: "customers" });
      await screen.findByRole("tab", { name: /Müşteriler/u });
      await screen.findByText("Henüz müşteri yok.");
      expect(screen.queryByRole("tab", { name: /Hatırlatmalar/u })).toBeNull();
      cleanup();
      show({ view: "today" });
      await screen.findByText("Bekleyen işler");
      expect(screen.queryByText("Ertelenen işler")).toBeNull();
    },
    SLOW
  );
});
