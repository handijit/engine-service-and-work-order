import {
  createFakeMessageAddon,
  createTestWorld,
} from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import {
  refusalOf,
  reportPage,
  rowOf,
  save,
  SLOW,
  valueOf,
} from "../support/world";

type Page = { rows: Record<string, unknown>[]; total: number };

const phoneOf = (index: number): string =>
  `0532 100 0${String(index).padStart(3, "0")}`;
const e164Of = (index: number): string =>
  `+905321000${String(index).padStart(3, "0")}`;

// S16 (engine document section 9): a plan scan over 100 vehicles, 30 of whose owners gave no
// consent to messages; the message add-on off, then on (the fake add-on, FAZ4 section 4).
describe("S16: the recall list, without the message add-on and with it", () => {
  it(
    "lists all 100 and prints the call list, then invites only the 70 consenting a capacity a day and converts the booked",
    () => {
      // Every owner but the first 30 consented (the add-on's register, read with it off too).
      const addon = createFakeMessageAddon(
        Array.from({ length: 70 }, (_, index) => e164Of(index + 30))
      );
      const world = createTestWorld({
        now: () => Date.parse("2026-11-12T09:00:00.000Z"),
        addons: addon.off,
      });
      try {
        const objects: string[] = [];
        for (let index = 0; index < 100; index += 1) {
          const owner = save(world, "party.account", {
            name: `Müşteri ${String(index).padStart(3, "0")}`,
            kind: "individual",
            phone: phoneOf(index),
            preferred_channel: "sms",
          });
          const car = save(world, "vehicle.profile", {
            plate: `34 HT ${String(100 + index)}`,
            owner: owner.id,
          });
          objects.push(car.object as string);
          save(world, "asset.plan", {
            object: car.object,
            name: "Periyodik bakım",
            interval_unit: "month",
            interval_every: 12,
            start_on: "2025-11-20",
            reminder_days: 15,
          });
        }

        // Off: every row is listed, the 30 without consent marked; the call list has all 100.
        expect(valueOf(world.call("recall.scan"))).toEqual({
          added: 100,
          changed: 0,
        });
        expect(world.call<Page>("recall.recall:list", {}).total).toBe(100);
        expect(
          world.call<Page>("recall.recall:list", {
            filters: { consent: false },
          }).total
        ).toBe(30);
        expect(
          world.call<Page>("recall.recall:list", {
            filters: {
              status: ["excluded_no_consent"],
              reason: ["maintenance"],
            },
          }).total
        ).toBe(30);
        const printed = valueOf<{ html: string }>(
          world.call("outputs.render", {
            output: "call-list",
            record: "all",
            params: { reason: ["maintenance"] },
          })
        );
        expect(printed.html.match(/34 HT \d{3}/g)).toHaveLength(100);
        // The phone and the day as people read them (E23, E24).
        expect(printed.html).toContain("0532 100 00 00");
        expect(printed.html).not.toContain("+905321000000");
        expect(printed.html).toMatch(/\d{2}\.\d{2}\.\d{4}/);
        expect(printed.html).not.toMatch(/\d{4}-\d{2}-\d{2}/);
        save(world, "messaging.template", {
          code: "recall_invite",
          name: "Bakım daveti",
          channel: "sms",
          body: "Sayın {{recipient.name}}, {{recall.title}} için bakım zamanı geldi.",
          commercial: false,
        });
        const offAnswer = refusalOf(
          world.call("recall.campaign.wizard", {
            template: "recall_invite",
            dailyCap: 25,
          })
        );
        expect(offAnswer).toMatchObject({
          code: "NOT_ENTITLED",
          reason: "addonOff",
        });

        // On (a restart, as a licence that brings an add-on asks): the campaign goes to the 70.
        world.restart({ addons: addon.on });
        expect(valueOf(world.call("recall.scan"))).toEqual({
          added: 0,
          changed: 0,
        });
        const campaign = valueOf<{
          recipients: number;
          plan: { date: string; count: number }[];
        }>(
          world.call("recall.campaign.wizard", {
            filter: { reason: ["maintenance"] },
            template: "recall_invite",
            dailyCap: 25,
            name: "Kasım bakım daveti",
          })
        );
        expect(campaign.recipients).toBe(70);
        expect(campaign.plan.map((day) => day.count)).toEqual([25, 25, 20]);
        expect(
          world.call<Page>("recall.recall:list", {
            filters: { status: ["invited"] },
          }).total
        ).toBe(70);
        expect(
          refusalOf(
            world.call("recall.campaign.wizard", {
              template: "recall_invite",
              dailyCap: 25,
            })
          )
        ).toMatchObject({ code: "BLOCKED", reason: "recallNobody" });

        // Ten invited customers booked; six of them came and got a work order.
        const invited = world.call<Page>("recall.recall:list", {
          filters: { status: ["invited"] },
          limit: 10,
        }).rows;
        const type = save(world, "workorder.type", {
          code: "BAKIM",
          name: "Periyodik bakım",
          stage_set: "standart",
        });
        for (const [index, row] of invited.entries()) {
          valueOf(
            world.call("recall.markBooked", {
              id: row.id,
              version: row.version,
            })
          );
          if (index < 6)
            save(world, "workorder.work-order", {
              type: type.id,
              account: row.account,
              object: row.object,
            });
        }
        expect(
          rowOf(world.call("recall.recall:get", invited[0]?.id))
        ).toMatchObject({ status: "converted" });
        expect(
          valueOf(
            world.call("recall.conversion", {
              from: "2026-11-01",
              to: "2026-11-30",
            })
          )
        ).toEqual({ listed: 100, invited: 70, booked: 10, workOrders: 6 });
        // R11 opens grouped by reason: the same funnel as `recall.conversion`.
        const funnel = reportPage(world, "R11");
        expect(funnel.rows.map((row) => row.values)).toEqual([
          expect.objectContaining({
            reason_label: "Periyodik bakım",
            listed: 100,
            invited: 70,
            booked: 10,
            converted: 6,
          }),
        ]);
        expect(objects).toHaveLength(100);
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
