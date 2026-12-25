import { ProgramFrame } from "@handijitcom/app-kit/program-react";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ServiceProvider, todayIso } from "../lib/react/kit";
import { BillingPage, CashCloseWizard } from "../lib/react/pages/billing";
import { DayPlanPage } from "../lib/react/pages/day-plan";
import { WorkshopPage } from "../lib/react/pages/workshop";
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

/** A page as the program draws it: anew for each tab of its route. */
const show = (
  view: string,
  pageOf: (tab: string | undefined) => ReactElement
): void => {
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
      initial={{ view } as never}
      items={[]}
      settings={
        { id: "settings", route: { view: "settings" }, icon: null } as never
      }
      help={[]}
      helpScreenOf={() => "today" as never}
    >
      {(route: unknown) => (
        <ServiceProvider
          bridge={bridge as never}
          profile={
            {
              sector: "x",
              terms: {},
              menu: [],
              customerTabs: [],
              modules: ["parts", "party", "field", "planning", "warranty"],
              partsTabs: ["products"],
            } as never
          }
        >
          {pageOf((route as { tab?: string }).tab)}
        </ServiceProvider>
      )}
    </ProgramFrame>
  );
};

/** What the tabs read: their names with their counts. */
const tabs = (): string[] =>
  screen.getAllByRole("tab").map((tab) => tab.textContent);

/** One technician's field job of today, planned at ten. */
const plannedJob = (): void => {
  const technician = save(world, "planning.resource", {
    name: "Cemal",
    employee: save(world, "staff.employee", { name: "Cemal Usta" }).id,
  });
  const order = save(world, "workorder.work-order", {
    type: save(world, "workorder.type", {
      code: "SAHA",
      name: "Saha onarımı",
      flow: "field",
    }).id,
    account: save(world, "party.account", {
      name: "Ayşe Yılmaz",
      kind: "individual",
      phone: "0532 111 22 33",
    }).id,
    complaint: "Soğutmuyor",
  });
  valueOf(
    world.call("planning.assign", {
      workOrder: order.id,
      resources: [technician.id],
      startsAt: `${todayIso()}T10:00`,
      durationMin: 60,
    })
  );
};

describe("the counts on a page's tabs", () => {
  it(
    "stay on Gün planı's two tabs, whichever is open",
    async () => {
      plannedJob();
      show("day-plan", (tab) => (
        <DayPlanPage
          key={tab ?? "calendar"}
          {...(tab === undefined ? {} : { tab })}
        />
      ));
      const both = ["Takvim1", "Saha dönüşü1"];
      await vi.waitFor(() => expect(tabs()).toEqual(both));
      for (const name of [/Saha dönüşü/, /Takvim/]) {
        await act(async () => {
          fireEvent.click(screen.getByRole("tab", { name }));
          await Promise.resolve();
        });
        await vi.waitFor(() => {
          expect(
            screen.getByRole("tab", { name }).getAttribute("aria-selected")
          ).toBe("true");
          expect(tabs()).toEqual(both);
        });
      }
    },
    SLOW
  );

  it(
    "say how many jobs Atölye's calendar has",
    async () => {
      plannedJob();
      show("workshop", (tab) => (
        <WorkshopPage {...(tab === undefined ? {} : { tab })} />
      ));
      await vi.waitFor(() =>
        expect(tabs().find((tab) => tab.startsWith("Takvim"))).toBe("Takvim1")
      );
    },
    SLOW
  );

  it(
    "read Marka hakedişi's claims before the tab is opened",
    async () => {
      const read = vi.spyOn(world, "call");
      show("billing", (tab) => (
        <BillingPage
          key={tab ?? "invoices"}
          {...(tab === undefined ? {} : { tab })}
        />
      ));
      await screen.findByRole("tab", { name: /Marka hakedişi/ });
      await vi.waitFor(() =>
        expect(read.mock.calls.map(([channel]) => channel)).toContain(
          "warranty.brandClaim.list"
        )
      );
    },
    SLOW
  );

  it(
    "asks for a brand on Marka hakedişi only once the month has one",
    async () => {
      show("billing", (tab) => (
        <BillingPage
          key={tab ?? "invoices"}
          {...(tab === undefined ? {} : { tab })}
        />
      ));
      fireEvent.click(
        await screen.findByRole("tab", { name: /Marka hakedişi/ })
      );
      await screen.findByText("Bu ay garantili iş yok.");
      expect(screen.getByLabelText("Ay")).toBeTruthy();
      expect(screen.queryByRole("combobox", { name: "Marka" })).toBeNull();
    },
    SLOW
  );
});

describe("the day's close", () => {
  it(
    "is a route of its own and ends on the list it was opened from",
    async () => {
      show("billing", (tab) =>
        tab === "cash" ? (
          <CashCloseWizard from="collections" />
        ) : (
          <BillingPage
            key={tab ?? "invoices"}
            {...(tab === undefined ? {} : { tab })}
          />
        )
      );
      fireEvent.click(await screen.findByRole("button", { name: "Gün sonu" }));
      fireEvent.click(await screen.findByRole("button", { name: "Vazgeç" }));
      const tab = await screen.findByRole("tab", { name: /Tahsilatlar/ });
      expect(tab.getAttribute("aria-selected")).toBe("true");
    },
    SLOW
  );
});
