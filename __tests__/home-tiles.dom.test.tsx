import { ProgramFrame } from "@handijitcom/app-kit/program-react";
import { defineServiceProgram } from "@handijitcom/engine-service-and-work-order";
import type { HomeTileId } from "@handijitcom/engine-service-and-work-order";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { homeTiles, loadHome } from "../lib/react/home-tiles";
import { ServiceProvider, todayIso } from "../lib/react/kit";
import { BillingPage } from "../lib/react/pages/billing";
import { CallsPage } from "../lib/react/pages/calls";
import { CustomersPage } from "../lib/react/pages/customers";
import { PartsPage } from "../lib/react/pages/parts";
import { WorkOrdersPage } from "../lib/react/pages/work-orders";
import { WorkshopPage } from "../lib/react/pages/workshop";
import type { ServiceRoute } from "../lib/react/routes";
import { releaseClock, setClock } from "./support/clock";
import { orderSetup } from "./support/parts";
import { save, setLabour, SLOW, valueOf } from "./support/world";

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

const TILES: readonly HomeTileId[] = [
  "inside",
  "parts",
  "receivables",
  "calls.new",
  "calls.urgent",
  "calls.callback",
  "storage.appointments",
];
const PROFILE = {
  ...defineServiceProgram({
    sector: "test",
    terms: { object: "Araç" },
    menu: ["today", "work-orders", "customers", "staff", "reports"],
    customerTabs: ["customers"],
    modules: [],
  }),
  home: { tiles: TILES, nextUp: "work-orders" as const },
};

let world: TestWorld;
/** Three jobs, one of them waiting; three new calls, one urgent, and one to ring back; two appointments of today, one cancelled, and one of later. */
beforeEach(() => {
  setClock();
  world = createTestWorld();
  (window as unknown as { desktop: object }).desktop = {
    invoke: () => Promise.resolve(null),
    on: () => () => undefined,
    platform: "darwin",
  };
  const { type, account } = orderSetup(world);
  const [waiting] = [1, 2, 3].map(() => {
    const { id } = save(world, "workorder.work-order", {
      type: type.id,
      account: account.id,
      complaint: "Fren sesi",
    });
    setLabour(world, id, { unitPrice: 100_000, workDone: "Balata" });
    return id;
  });
  valueOf(
    world.call("workorder.partsWaiting.set", {
      workOrder: waiting,
      waiting: true,
    })
  );
  const calls = ["urgent", "normal", "normal", "urgent"].map(
    (urgency) =>
      valueOf<{ id: string }>(
        world.call("request.create", {
          name: "Ayşe Yılmaz",
          description: "Kombi çalışmıyor",
          triage: { urgency },
          // The same caller each time.
          accept: ["same_customer"],
        })
      ).id
  );
  valueOf(
    world.call("request.callback.add", {
      id: calls[3],
      version: valueOf<{ version: number }>(
        world.call("request.get", { id: calls[3] })
      ).version,
      dueAt: "2099-12-18T14:00:00.000+03:00",
    })
  );
  valueOf(
    world.call("billing.payment.collect", {
      account: account.id,
      amount: 1000,
      method: "cash",
    })
  );
  for (const [code, min_stock] of [
    ["BALATA", 20_000],
    ["BUJI", null],
  ] as const)
    save(world, "catalog.product", {
      code,
      name: code,
      kind: "stock",
      unit: "adet",
      min_stock,
    });
  const usta = save(world, "planning.resource", {
    name: "Cemal",
    employee: save(world, "staff.employee", { name: "Cemal Usta" }).id,
  }).id;
  const book = (day: string, hour: string) =>
    save(world, "planning.appointment", {
      title: "Bakım",
      starts_at: `${day}T${hour}:00`,
      ends_at: `${day}T${hour}:30`,
      resources: [usta],
    });
  book(todayIso(), "10");
  book("2099-01-05", "10");
  const { id, version } = book(todayIso(), "14");
  valueOf(
    world.call("planning.appointment.cancel", {
      id,
      version,
      reason: "Vazgeçti",
    })
  );
});
afterEach(() => {
  releaseClock();
  world.close();
});

/** The screen of a tile's route, as the program draws it. */
const pageOf = (route: ServiceRoute): ReactElement => {
  switch (route.view) {
    case "work-orders":
      return (
        <WorkOrdersPage
          tab={route.tab ?? "open"}
          isWaiting={route.isWaiting === true}
        />
      );
    case "calls":
      return (
        <CallsPage
          tab={route.tab ?? "new"}
          isUrgent={route.isUrgent === true}
        />
      );
    case "workshop":
      return (
        <WorkshopPage
          tab={route.tab ?? "calendar"}
          isToday={route.isToday === true}
        />
      );
    case "parts":
      return (
        <PartsPage tab={route.tab ?? "products"} isLow={route.isLow === true} />
      );
    case "billing":
      return (
        <BillingPage
          tab={route.tab ?? "invoices"}
          isToday={route.isToday === true}
        />
      );
    default:
      return <CustomersPage tab={(route as { tab: string }).tab} />;
  }
};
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
      {(route: unknown) => (
        <ServiceProvider bridge={bridge as never} profile={PROFILE as never}>
          {pageOf(route as ServiceRoute)}
        </ServiceProvider>
      )}
    </ProgramFrame>
  );
};
const rows = (): number =>
  document.querySelectorAll("tbody tr[data-row-index]").length;

/** The tile as Bugün draws it, and the route it opens. */
const tileOf = async (
  id: HomeTileId
): Promise<{ count: number; route: ServiceRoute }> => {
  let route: ServiceRoute | null = null;
  const profile = { ...PROFILE, home: { ...PROFILE.home, tiles: [id] } };
  const [tile] = homeTiles(profile as never, {
    data: await loadHome(
      (async (channel: string, input: unknown) => {
        const answer = world.call(channel, input);
        // A record's list answers its rows bare.
        return "rows" in (answer as object) ? answer : valueOf(answer);
      }) as never,
      profile as never
    ),
    navigate: (to) => {
      route = to;
    },
    term: (key) => key,
    isField: false,
  });
  tile?.onOpen?.();
  return {
    // A sum says under it how many it is of ("3 müşteri").
    count:
      typeof tile?.count === "number"
        ? tile.count
        : Number.parseInt(tile?.hint ?? "", 10),
    route: route as unknown as ServiceRoute,
  };
};

describe("Bugün's figures and the lists they open", () => {
  it.each([
    ["inside", 3],
    ["parts", 1],
    ["receivables", 1],
    ["collected", 1],
    ["low-stock", 1],
    ["calls.new", 3],
    ["calls.urgent", 1],
    ["calls.callback", 1],
    ["storage.appointments", 1],
  ] as const)(
    "%s opens a list of as many rows as it counts",
    async (id, expected) => {
      const { count, route } = await tileOf(id);
      expect(count).toBe(expected);
      show(route);
      await waitFor(() => expect(rows()).toBe(count));
    },
    SLOW
  );

  it.each([
    ["parts", "Parça bekliyor", 3],
    ["low-stock", "Azalan parça", 2],
    ["calls.urgent", "Acil", 3],
    ["storage.appointments", "Bugün", 3],
  ] as const)(
    "%s says its filter over the list, and one press takes it off",
    async (id, label, all) => {
      show((await tileOf(id)).route);
      const chip = await screen.findByRole("button", {
        name: new RegExp(`${label}.*kaldır`, "u"),
      });
      await act(async () => {
        fireEvent.click(chip);
        await Promise.resolve();
      });
      await waitFor(() => expect(rows()).toBe(all));
      expect(chip.isConnected).toBe(false);
    },
    SLOW
  );
});
