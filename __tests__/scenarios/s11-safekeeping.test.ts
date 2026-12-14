import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import {
  refusalOf,
  reportPage,
  rowOf,
  save,
  SLOW,
  valueOf,
} from "../support/world";

type Printed = { html: string; paper: string };

// S11 (engine document section 9): a tyre set taken in → the first free bin → placed by scanning
// the bin and the label → handed back with another set's label → with its own.
describe("S11: safekeeping, the bin and the label check", () => {
  it(
    "refuses a wrong label writing nothing, frees the bin on the right one, holds the close meanwhile",
    () => {
      // Oto servis' word for a kept item (audit N30).
      const world = createTestWorld({
        now: () => Date.parse("2026-11-12T09:00:00.000Z"),
        sector: {
          terms: {
            custody: "Lastik takımı",
            "custody.plural": "Lastik oteli",
            "custody.acc": "lastik takımını",
          },
        },
      });
      try {
        const owner = save(world, "party.account", {
          name: "Zeynep Kaya",
          kind: "individual",
          phone: "0533 111 22 33",
        });
        const other = save(world, "party.account", {
          name: "Murat Çelik",
          kind: "individual",
        });
        const car = save(world, "vehicle.profile", {
          plate: "06 ABC 06",
          owner: owner.id,
        });
        const type = save(world, "workorder.type", {
          code: "LASTIK",
          name: "Lastik değişimi",
          stage_set: "standart",
        });
        const order = save(world, "workorder.work-order", {
          type: type.id,
          account: owner.id,
          object: car.object,
        });
        // The hotel's shelf: two bins of block A.
        const bins = ["A-01", "A-02"].map((code, index) =>
          valueOf<string>(
            world.call("safekeeping.bin.save", {
              code,
              zone: "A",
              pickOrder: index,
            })
          )
        );

        const set = valueOf<{ id: string; label: string }>(
          world.call("safekeeping.item.receive", {
            workOrder: order.id,
            type: "tire_set",
            tire: { size: "205/55 r16", brand: "Michelin", season: "winter" },
          })
        );
        const otherSet = valueOf<{ id: string; label: string }>(
          world.call("safekeeping.item.receive", {
            account: other.id,
            type: "tire_set",
            tire: { size: "195/65 r15" },
          })
        );
        expect(rowOf(world.call("safekeeping.item:get", set.id))).toMatchObject(
          {
            account: owner.id,
            object: car.object,
            work_order: order.id,
            size: "205/55 R16",
            status: "received",
          }
        );

        // The first free bin, then the bin's label and the set's scanned (K-12's order).
        const [first] = valueOf<{ id: string; code: string }[]>(
          world.call("safekeeping.position.suggest", { item: set.id })
        );
        expect(first).toMatchObject({ id: bins[0], code: "A-01" });
        expect(
          valueOf(
            world.call("safekeeping.place", {
              binScan: "a-01",
              labelScan: set.label,
            })
          )
        ).toMatchObject({ bin: "A-01" });
        valueOf(
          world.call("safekeeping.place", {
            binScan: "A-02",
            labelScan: otherSet.label,
          })
        );
        expect(valueOf(world.call("safekeeping.occupancy", {}))).toMatchObject({
          bins: 2,
          occupied: 2,
          free: 0,
        });

        // §3.4.5: the order does not close while its set is kept.
        for (const transition of ["start", "complete", "deliver"]) {
          const { version } = rowOf(
            world.call("workorder.work-order:get", order.id)
          );
          valueOf(
            world.call("workorder.transition", {
              id: order.id,
              version,
              transition,
            })
          );
        }
        const close = () =>
          world.call("workorder.transition", {
            id: order.id,
            version: rowOf(world.call("workorder.work-order:get", order.id))
              .version,
            transition: "close",
          });
        expect(refusalOf(close()).code).toBe("BLOCKED");

        // The other set's label: BLOCKED labelMismatch, nothing written.
        const ledger = () =>
          world.read<{ n: number }>(
            "SELECT COUNT(*) AS n FROM safekeeping_custody"
          )[0]?.n;
        const before = ledger();
        expect(
          refusalOf(
            world.call("safekeeping.release", {
              workOrder: order.id,
              labelScan: otherSet.label,
            })
          )
        ).toMatchObject({ code: "BLOCKED", reason: "labelMismatch" });
        const said = (
          world.call("safekeeping.release", {
            workOrder: order.id,
            labelScan: otherSet.label,
          }) as { message: string }
        ).message;
        expect(said).toContain("bu işe ait değil");
        expect(said).not.toMatch(/emanet/i);
        // One set handed over by its own screen with the other's label: the sector's word.
        const wrong = (
          world.call("safekeeping.release", {
            item: set.id,
            labelScan: otherSet.label,
          }) as { message: string }
        ).message;
        expect(wrong).toMatch(/^Yanlış lastik takımı: okutulan /);
        expect(wrong).not.toMatch(/emanet/i);
        expect(ledger()).toBe(before);

        // Its own label: handed back, the bin is free again, the order closes.
        expect(
          valueOf(
            world.call("safekeeping.release", {
              workOrder: order.id,
              labelScan: set.label.toLowerCase(),
              handedTo: "Zeynep Kaya",
            })
          )
        ).toMatchObject({ id: set.id, status: "released" });
        expect(
          valueOf<{ cells: { code: string; item: unknown }[] }>(
            world.call("safekeeping.occupancy", {})
          ).cells.find((cell) => cell.code === "A-01")
        ).toMatchObject({ item: null });
        expect(valueOf(close())).toMatchObject({ status: "closed" });

        // R22: the set handed back has left its bin, the other still on A-02 and kept.
        const kept = reportPage(world, "R22");
        expect(
          kept.rows
            .map((row) => [
              row.values.label,
              row.values.status_label,
              row.values.bin,
            ])
            .sort()
        ).toEqual(
          [
            [set.label, "Teslim edildi", ""],
            [otherSet.label, "Rafta", "A-02"],
          ].sort()
        );
        expect(kept.totals).toMatchObject({
          kept: { value: 1 },
          uncollected: { value: 0 },
          notices: { value: 0 },
        });
        expect(kept.rows[0]?.values.received_on).toBe("2026-11-12");

        // The slips and the labels (section 6.4).
        const slip = valueOf<Printed>(
          world.call("outputs.render", {
            output: "safekeeping-receipt",
            record: set.id,
            layout: "A5:release",
          })
        );
        expect(slip.html).toContain(set.label);
        expect(
          valueOf<Printed>(
            world.call("outputs.render", {
              output: "label",
              record: otherSet.id,
              params: { kind: "item" },
            })
          ).paper
        ).toBe("label-60x40");
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
