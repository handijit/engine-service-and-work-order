import { defineServiceProgram } from "@handijitcom/engine-service-and-work-order";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { homeTiles, loadHome } from "../lib/react/home-tiles";
import { instantOf, todayIso, wallOf, wallText } from "../lib/react/kit";
import { CLOCKS, COMPANY_DAY, releaseClock, setClock } from "./support/clock";
import { save, SLOW, valueOf } from "./support/world";

const PROFILE = {
  ...defineServiceProgram({
    sector: "test",
    terms: { object: "Araç" },
    menu: ["today", "work-orders", "customers", "staff", "reports"],
    customerTabs: ["customers"],
    modules: [],
  }),
  home: {
    tiles: ["storage.appointments" as const],
    nextUp: "work-orders" as const,
  },
};

describe.each(CLOCKS)(
  "the company's day at $time on a computer set to $zone",
  (clock) => {
    beforeEach(() => setClock(clock));
    afterEach(releaseClock);

    it("is the screens' day and hour, whatever the computer's", () => {
      // The clock did move to the computer's zone.
      expect(new Date().getTimezoneOffset()).toBe(
        clock.zone === "UTC" ? 0 : -180
      );
      expect(todayIso()).toBe(COMPANY_DAY);
      expect(wallOf(Date.now())).toBe(`${COMPANY_DAY}T${clock.time}`);
      expect(instantOf(`${COMPANY_DAY}T${clock.time}`)).toBe(Date.now());
      expect(wallText(`${COMPANY_DAY}T10:00:00`)).toBe("26.12.2026 10:00");
    });

    it(
      "is the data's day: today's appointment counts, tomorrow's and yesterday's do not",
      async () => {
        const world = createTestWorld();
        try {
          const usta = save(world, "planning.resource", {
            name: "Cemal",
            employee: save(world, "staff.employee", { name: "Cemal Usta" }).id,
          }).id;
          for (const day of ["2026-12-25", COMPANY_DAY, "2026-12-27"])
            save(world, "planning.appointment", {
              title: "Bakım",
              starts_at: `${day}T10:00`,
              ends_at: `${day}T10:30`,
              resources: [usta],
            });
          const [tile] = homeTiles(PROFILE as never, {
            data: await loadHome(
              (async (channel: string, input: unknown) =>
                valueOf(world.call(channel, input))) as never,
              PROFILE as never
            ),
            navigate: () => undefined,
            term: (key) => key,
            isField: false,
          });
          expect(tile?.count).toBe(1);
        } finally {
          world.close();
        }
      },
      SLOW
    );
  }
);
