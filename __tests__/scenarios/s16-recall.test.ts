import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { reportPage, rowOf, save, SLOW, valueOf } from "../support/world";

type Page = { rows: Record<string, unknown>[]; total: number };

const phoneOf = (index: number): string =>
  `0532 100 0${String(index).padStart(3, "0")}`;

// S16 (engine document section 9): a plan scan over 100 vehicles; the call list, the invitations
// marked by hand, the bookings and the work orders they turn into.
describe("S16: the recall list", () => {
  it(
    "lists all 100 and prints the call list, then marks 70 invited and converts the booked",
    () => {
      const world = createTestWorld({
        now: () => Date.parse("2026-11-12T09:00:00.000Z"),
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

        // Every row is listed; the call list has all 100. A second scan adds nothing.
        expect(valueOf(world.call("recall.scan"))).toEqual({ added: 100 });
        expect(valueOf(world.call("recall.scan"))).toEqual({ added: 0 });
        expect(
          world.call<Page>("recall.recall:list", {
            filters: { status: ["listed"], reason: ["maintenance"] },
          }).total
        ).toBe(100);
        const printed = valueOf<{ html: string }>(
          world.call("outputs.render", {
            output: "call-list",
            record: "all",
            params: { reason: ["maintenance"] },
          })
        );
        expect(printed.html.match(/34 HT \d{3}/g)).toHaveLength(100);
        // The phone and the day as people read them.
        expect(printed.html).toContain("0532 100 00 00");
        expect(printed.html).not.toContain("+905321000000");
        expect(printed.html).toMatch(/\d{2}\.\d{2}\.\d{4}/);
        expect(printed.html).not.toMatch(/\d{4}-\d{2}-\d{2}/);

        // 70 of them reached by phone and invited.
        for (const row of world.call<Page>("recall.recall:list", {
          limit: 70,
        }).rows)
          valueOf(
            world.call("recall.markInvited", {
              id: row.id,
              version: row.version,
            })
          );
        expect(
          world.call<Page>("recall.recall:list", {
            filters: { status: ["invited"] },
          }).total
        ).toBe(70);

        // Ten invited customers booked; six of them came and got a work order.
        const invited = world.call<Page>("recall.recall:list", {
          filters: { status: ["invited"] },
          limit: 10,
        }).rows;
        const type = save(world, "workorder.type", {
          code: "BAKIM",
          name: "Periyodik bakım",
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
        // That job cancelled, the customer is to be called again; brought back, they came.
        const [came] = world.read<{ id: string; version: number }>(
          `SELECT w.id, w.version FROM workorder_work_order w
             JOIN service_recall r ON r.work_order_id = w.id WHERE r.id = ?`,
          invited[0]?.id as string
        ) as [{ id: string; version: number }];
        const again = (transition: string, version: number, status: string) => {
          const done = valueOf<{ version: number }>(
            world.call("workorder.transition", {
              id: came.id,
              version,
              transition,
            })
          );
          expect(
            rowOf(world.call("recall.recall:get", invited[0]?.id)).status
          ).toBe(status);
          return done.version;
        };
        again("restore", again("cancel", came.version, "invited"), "converted");
        // Booked without an invitation, its job cancelled: it is on the list as it was.
        const [listed] = world.call<Page>("recall.recall:list", {
          filters: { status: ["listed"] },
          limit: 1,
        }).rows as [Page["rows"][number]];
        valueOf(
          world.call("recall.markBooked", {
            id: listed.id,
            version: listed.version,
          })
        );
        const unasked = save(world, "workorder.work-order", {
          type: type.id,
          account: listed.account,
          object: listed.object,
        });
        valueOf(
          world.call("workorder.transition", {
            id: unasked.id,
            version: rowOf(world.call("workorder.work-order:get", unasked.id))
              .version,
            transition: "cancel",
          })
        );
        expect(rowOf(world.call("recall.recall:get", listed.id))).toMatchObject(
          { status: "listed" }
        );
        // R11 opens grouped by reason: listed, invited, booked and converted.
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
