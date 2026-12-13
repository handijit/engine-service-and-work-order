import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { refusalOf, rowOf, save, SLOW, valueOf } from "../support/world";

type Line = {
  staffId: string;
  kind: string;
  amount: number;
  sourceId: string | null;
  note: string;
};
type Computed = {
  period: { id: string; version: number; totalAmount: number };
  lines: Line[];
  warnings: { code: string; sourceId: string }[];
};
type StageWork = {
  workOrder: { id: string; code: string };
  stages: { stage: string; label: string; employees: string[] }[];
};

/** A TL amount as a line's unit price (`price4`). */
const price = (lira: number): number => lira * 10_000;

// S15 with the fourth method of section 4.2 (Prim kuralı: "aşama payı"): a labour line's prim
// split by the stages' shares, each stage's part among the staff who worked it.
describe("S15: a stage share prim", () => {
  it(
    "splits a labour line's prim by its stages and their staff, onto the statement",
    () => {
      const world = createTestWorld({
        now: () => Date.parse("2026-11-12T09:00:00.000Z"),
      });
      try {
        const customer = save(world, "party.account", {
          name: "Aşama Müşterisi",
          kind: "corporate",
        });
        const car = save(world, "vehicle.profile", {
          plate: "34 ASM 15",
          owner: customer.id,
        });
        const [a, b, c] = ["Usta A", "Usta B", "Usta C"].map((name) =>
          save(world, "staff.employee", { name })
        ) as unknown as [{ id: string }, { id: string }, { id: string }];
        const body = save(world, "workorder.type", {
          code: "KAPORTA",
          name: "Kaporta",
          stage_set: "standart",
        });
        const mechanic = save(world, "workorder.type", {
          code: "MEKANIK",
          name: "Mekanik",
          stage_set: "standart",
        });

        // The shares are rows of a stage key and a percentage (`qty4`); a row without its share
        // is refused by the record, and the package refuses shares that do not make 100 %.
        const shares = (kabul: number, onarim: number) => [
          { stage: "kabul", share: kabul },
          { stage: "onarim", share: onarim },
        ];
        expect(
          refusalOf(
            world.call("commission.rule:save", {
              name: "Bozuk",
              method: "stage_share",
              rate: 1000,
              stage_shares: [{ stage: "kabul" }],
            })
          )
        ).toMatchObject({ code: "INVALID", fields: ["stage_shares"] });
        expect(
          refusalOf(
            world.call("commission.rule:save", {
              name: "Eksik",
              method: "stage_share",
              rate: 1000,
              stage_shares: shares(200_000, 700_000),
            })
          ).code
        ).toBe("INVALID");
        expect(
          refusalOf(
            world.call("commission.rule:save", {
              name: "Paysız",
              method: "stage_share",
              rate: 1000,
            })
          ).code
        ).toBe("INVALID");
        const rule = save(world, "commission.rule", {
          name: "Kaporta aşama payı",
          method: "stage_share",
          rate: 1000,
          stage_shares: shares(200_000, 800_000),
          repair_types: [body.id],
        });
        expect(rule).toMatchObject({
          method: "stage_share",
          stage_shares: shares(200_000, 800_000),
        });
        const exact = save(world, "commission.rule", {
          name: "Pasif pay",
          method: "stage_share",
          amount: 10_000,
          stage_shares: shares(333_333, 666_667),
          active: false,
        });
        expect(exact.stage_shares).toEqual(shares(333_333, 666_667));
        // Another method keeps no shares.
        expect(
          save(world, "commission.rule", {
            id: exact.id,
            version: exact.version,
            method: "per_job",
          }).stage_shares
        ).toEqual([]);
        save(world, "commission.rule", {
          name: "İşçilik %10",
          method: "percent",
          rate: 1000,
        });

        const move = (orderId: string, transition: string): void => {
          const { version } = rowOf(
            world.call("workorder.work-order:get", orderId)
          );
          valueOf(
            world.call("workorder.transition", {
              id: orderId,
              version,
              transition,
            })
          );
        };
        const order = (typeId: string) =>
          save(world, "workorder.work-order", {
            type: typeId,
            account: customer.id,
            object: car.object,
          });
        const labour = (
          workOrder: string,
          lira: number,
          employee?: string
        ): void => {
          valueOf(
            world.call("workorder.line.add", {
              workOrder,
              kind: "labour",
              description: "Kaporta işçiliği",
              quantity: 10_000,
              unitPrice: price(lira),
              vatRate: 2000,
              ...(employee === undefined ? {} : { employee }),
            })
          );
        };
        const done = (orderId: string): void => {
          move(orderId, "start");
          move(orderId, "complete");
        };

        // The body job: a 1.000 TL labour line, its intake by A, its repair by B and C.
        const job = order(body.id);
        labour(job.id, 1_000);
        const before = valueOf<StageWork>(
          world.call("commission.stageWork.get", { workOrder: job.code })
        );
        expect(before.stages).toEqual([
          { stage: "kabul", label: "Kabul", employees: [] },
          { stage: "onarim", label: "Onarım", employees: [] },
          { stage: "hazir", label: "Hazır", employees: [] },
        ]);
        valueOf(
          world.call("commission.stageWork.save", {
            workOrder: job.id,
            stages: [
              { stage: "kabul", employees: [b.id] },
              { stage: "onarim", employees: [b.id, c.id, c.id] },
            ],
          })
        );
        const saved = valueOf<StageWork>(
          world.call("commission.stageWork.save", {
            workOrder: job.id,
            stages: [
              { stage: "kabul", employees: [a.id] },
              { stage: "onarim", employees: [b.id, c.id] },
            ],
          })
        );
        expect(saved.stages.map((stage) => stage.employees)).toEqual([
          [a.id],
          [b.id, c.id],
          [],
        ]);
        expect(
          refusalOf(
            world.call("commission.stageWork.save", {
              workOrder: job.id,
              stages: [{ stage: "boya", employees: [a.id] }],
            })
          )
        ).toMatchObject({ code: "INVALID", reason: "stageUnknown" });
        expect(
          refusalOf(
            world.call("commission.stageWork.save", {
              workOrder: job.id,
              stages: [{ stage: "hazir", employees: [job.id] }],
            })
          )
        ).toMatchObject({ code: "NOT_FOUND", reason: "employeeNotFound" });
        expect(
          refusalOf(
            world.call("commission.stageWork.get", { workOrder: "IE999999" })
          )
        ).toMatchObject({ code: "NOT_FOUND", reason: "workOrderNotFound" });
        done(job.id);

        // A body job with nobody on its stages: its own staff member's line has no stage.
        const unstaged = order(body.id);
        labour(unstaged.id, 500, a.id);
        done(unstaged.id);
        // A mechanical job's line without a staff member pays nobody (the 10 % needs one).
        const plain = order(mechanic.id);
        labour(plain.id, 300);
        labour(plain.id, 200, c.id);
        done(plain.id);

        const computed = valueOf<Computed>(
          world.call("commission.period.compute", {
            startsOn: "2026-11-01",
            endsOn: "2026-11-30",
            label: "Kasım 2026",
          })
        );
        const ofJob = computed.lines
          .filter((line) => line.note !== "")
          .map(({ staffId, amount, note }) => ({ staffId, amount, note }));
        // 10 % of 1.000 TL: kabul 20 % to A, onarim 80 % split between B and C.
        expect(ofJob).toEqual(
          expect.arrayContaining([
            { staffId: a.id, amount: 2_000, note: "kabul" },
            { staffId: b.id, amount: 4_000, note: "onarim" },
            { staffId: c.id, amount: 4_000, note: "onarim" },
          ])
        );
        expect(ofJob).toHaveLength(3);
        expect(computed.warnings.map((warning) => warning.code)).toEqual([
          "unknown_stage",
        ]);
        // 100 TL of stages and C's 20 TL of the mechanical job.
        expect(computed.period.totalAmount).toBe(12_000);

        const statement = valueOf<{
          entries: { staffId: string; lines: { note: string }[] }[];
        }>(world.call("commission.statement", { id: computed.period.id }));
        expect(
          statement.entries
            .find((entry) => entry.staffId === b.id)
            ?.lines.map((line) => line.note)
        ).toEqual(["onarim"]);
        const printed = valueOf<{ html: string }>(
          world.call("outputs.render", {
            output: "commission-statement",
            record: computed.period.id,
            params: { employee: c.id },
          })
        );
        // The statement shows the stage's label of the work order's stage set, not its key.
        expect(printed.html).toContain("Onarım");
        expect(printed.html).not.toContain("onarim");
        expect(printed.html).toContain("Usta C");
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
