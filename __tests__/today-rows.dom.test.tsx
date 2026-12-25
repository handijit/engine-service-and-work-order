import { ProgramFrame } from "@handijitcom/app-kit/program-react";
import { defineServiceProgram } from "@handijitcom/engine-service-and-work-order";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ServiceProvider, todayIso } from "../lib/react/kit";
import { TodayPage } from "../lib/react/pages/today";
import type { ServiceRoute } from "../lib/react/routes";
import { releaseClock, setClock } from "./support/clock";
import { orderSetup } from "./support/parts";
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

const PROFILE = defineServiceProgram({
  sector: "test",
  terms: { object: "Araç" },
  menu: [
    "today",
    "intake",
    "work-orders",
    "storage",
    "customers",
    "staff",
    "reports",
  ],
  intake: {
    title: "Araç kabul",
    codeLabel: "Plaka",
    codePlaceholder: "34 ABC 123",
    isVehicle: true,
    finishLabel: "İş emrini aç",
  },
  customerTabs: ["customers", "objects"],
  modules: ["safekeeping"],
});

const PLATE = "34 ABC 123";
const CUSTOMER = "Ayşe Yılmaz";
const LABEL = "LT-1";

let world: TestWorld;
let ids: Record<"customer" | "object" | "set" | "job", string>;
let jobCode: string;
/** One vehicle with a set that goes out today and an open job. */
beforeEach(() => {
  setClock();
  world = createTestWorld();
  (window as unknown as { desktop: object }).desktop = {
    invoke: () => Promise.resolve(null),
    on: () => () => undefined,
    platform: "darwin",
  };
  const { type, account } = orderSetup(world);
  const car = save(world, "vehicle.profile", {
    plate: PLATE,
    owner: account.id,
  });
  const set = save(world, "safekeeping.item", {
    label: LABEL,
    type: "tire_set",
    account: account.id,
    object: car.object,
    size: "225/45 R17",
    pieces: 4,
    planned_out: todayIso(),
  });
  const job = save(world, "workorder.work-order", {
    type: type.id,
    account: account.id,
    object: car.object,
    complaint: "Fren sesi",
  });
  jobCode = String(job.code);
  ids = {
    customer: account.id,
    object: String(car.object),
    set: set.id,
    job: job.id,
  };
});
afterEach(() => {
  releaseClock();
  world.close();
});

/** Bugün with the profile's waiting list; the route a press of its rows opens. */
const show = (nextUp: "storage" | "work-orders"): (() => ServiceRoute) => {
  let current: ServiceRoute = { view: "today" };
  const profile = { ...PROFILE, home: { tiles: [], nextUp } };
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
  const pageOf = (route: ServiceRoute): ReactElement | null => {
    current = route;
    return route.view === "today" ? <TodayPage /> : null;
  };
  render(
    <ProgramFrame
      name="Program"
      glyph={"wrench" as never}
      bridge={bridge as never}
      initial={current as never}
      items={[]}
      settings={
        { id: "settings", route: { view: "settings" }, icon: null } as never
      }
      help={[]}
      helpScreenOf={() => "today" as never}
    >
      {(route: unknown) => (
        <ServiceProvider bridge={bridge as never} profile={profile as never}>
          {pageOf(route as ServiceRoute)}
        </ServiceProvider>
      )}
    </ProgramFrame>
  );
  return () => current;
};

/** The names a row of Bugün shows, and the record each one opens. */
const ROWS = [
  ["storage", "the set's label", LABEL, "storage-item", "set"],
  ["storage", "the vehicle's plate", PLATE, "object", "object"],
  ["storage", "the owner", CUSTOMER, "customer", "customer"],
  // ux/oto-servis.md 1: a job's row is the job, its plate opens it as its number does.
  ["work-orders", "the job's number", null, "work-order", "job"],
  ["work-orders", "the job's plate", PLATE, "work-order", "job"],
  ["work-orders", "the customer", CUSTOMER, "customer", "customer"],
] as const;

describe("Bugün's rows", () => {
  it.each(ROWS)(
    "%s: %s opens its own record",
    async (nextUp, _what, name, view, record) => {
      const route = show(nextUp);
      const label = name ?? jobCode;
      const row = await waitFor(() => {
        const found = document.querySelector<HTMLElement>(".hd-home__row");
        expect(found).not.toBeNull();
        return found as HTMLElement;
      });
      const link = [...row.querySelectorAll<HTMLElement>("a, button")].find(
        (each) => each.textContent?.startsWith(label)
      );
      fireEvent.click(link as HTMLElement);
      await waitFor(() => expect(route()).toEqual({ view, id: ids[record] }));
      expect(screen.queryByTestId("today-page")).toBeNull();
    },
    SLOW
  );
});
