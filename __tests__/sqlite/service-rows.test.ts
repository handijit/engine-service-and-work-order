import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { expect, it } from "vitest";

import { partCard, partLine } from "../support/parts";
import {
  deliver,
  reportRows,
  save,
  setLabour,
  SLOW,
  valueOf,
} from "../support/world";

const NOVEMBER = Date.parse("2026-11-10T09:00:00.000Z");
const PERIOD = { period: { from: "2026-11-01", to: "2026-11-30" } };

/**
 * The same work told twice: as one labour amount, and as two services picked and the rest typed.
 * How it is told changes no total of the business: the day's job, its revenue, the prim's base.
 */
it(
  "a job told in services comes to what it comes to as one labour",
  () => {
    const told = (isInServices: boolean) => {
      const world = createTestWorld({ now: () => NOVEMBER });
      try {
        const usta = save(world, "staff.employee", { name: "Hasan Usta" }).id;
        save(world, "commission.rule", {
          name: "Yüzde on",
          method: "percent",
          rate: 1000,
        });
        const order = save(world, "workorder.work-order", {
          type: save(world, "workorder.type", { code: "ONR", name: "Onarım" })
            .id,
          account: save(world, "party.account", {
            name: "Ayşe Yılmaz",
            kind: "individual",
          }).id,
        }).id;
        partLine(world, order, partCard(world, "BALATA").id, 20_000);
        setLabour(world, order, {
          unitPrice: isInServices ? 1_000_000 : 6_000_000,
          employee: usta,
        });
        if (isInServices)
          for (const [name, price] of [
            ["Fren bakımı", 3_000_000],
            ["Rot ayarı", 2_000_000],
          ] as const)
            valueOf(
              world.call("workorder.line.addService", {
                workOrder: order,
                service: valueOf<string>(
                  world.call("catalog.service.save", {
                    name,
                    price,
                    vatRate: 2000,
                  })
                ),
              })
            );
        deliver(world, order);
        const month = valueOf<{ entries: Record<string, unknown>[] }>(
          world.call("commission.month", { month: "2026-11" })
        );
        return {
          finish: world.read(
            "SELECT day, labour_net, part_net, net, vat, gross, cost FROM service_job_finish"
          ),
          prim: month.entries.map((entry) => [
            entry.baseAmount,
            entry.payableAmount,
          ]),
          debt: world.read(
            `SELECT SUM(CASE side WHEN 'debit' THEN amount ELSE -amount END) AS owed
               FROM party_movement WHERE deleted_at IS NULL`
          ),
          day: reportRows(world, "R01", PERIOD).map((row) => ({
            ...row,
            id: null,
          })),
        };
      } finally {
        world.close();
      }
    };
    const inServices = told(true);
    expect(inServices).toEqual(told(false));
    expect(inServices.prim).toHaveLength(1);
    expect(inServices.day.length).toBeGreaterThan(0);
  },
  SLOW
);
