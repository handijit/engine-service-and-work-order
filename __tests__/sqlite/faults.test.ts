import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { deliver, refusalOf, save, SLOW, valueOf } from "../support/world";
import type { Row } from "../support/world";

type Fault = {
  id: string;
  code: string;
  description: string;
  causes: string[];
  brand: { id: string; name: string } | null;
};

let world: TestWorld;
beforeEach(() => {
  world = createTestWorld({
    now: () => Date.parse("2026-12-14T09:00:00.000Z"),
  });
});
afterEach(() => {
  world.close();
});

const UNKNOWN = "0193a3c4-7e21-7a3b-9c4d-00000000a001";

// Section 4.2 Arıza kodu: the library found by its words, and a work order's fault code.
describe("fault codes", () => {
  it(
    "finds a code by its brand or words and keeps the one a job found",
    () => {
      const vaillant = save(world, "catalog.brand", { name: "Vaillant" });
      save(world, "catalog.brand", { name: "Bosch" });
      const f28 = save(world, "catalog.fault-code", {
        brand: vaillant.id,
        code: "F.28",
        description: "İlk çalıştırmada ateşleme olmadı.",
        causes: "Gaz vanası kapalı\nGaz basıncı düşük",
      });
      save(world, "catalog.fault-code", {
        code: "E1",
        description: "Genel arıza.",
      });
      const all = valueOf<Fault[]>(world.call("catalog.faultCode.search"));
      expect(all.map((fault) => fault.code)).toEqual(["E1", "F.28"]);
      const found = valueOf<Fault[]>(
        world.call("catalog.faultCode.search", { search: "vaillant ateşleme" })
      );
      expect(found).toEqual([
        {
          id: f28.id,
          code: "F.28",
          description: "İlk çalıştırmada ateşleme olmadı.",
          causes: ["Gaz vanası kapalı", "Gaz basıncı düşük"],
          brand: { id: vaillant.id, name: "Vaillant" },
        },
      ]);
      expect(
        valueOf<Fault[]>(world.call("catalog.faultCode.search", { limit: 1 }))
      ).toHaveLength(1);

      const type = save(world, "workorder.type", {
        code: "ARIZA",
        name: "Arıza",
      });
      const account = save(world, "party.account", {
        name: "Ayşe Yılmaz",
        kind: "individual",
      });
      const order = save(world, "workorder.work-order", {
        type: type.id,
        account: account.id,
      }) as Row;
      const read = () =>
        valueOf<{ faultCode: Fault | null }>(
          world.call("workorder.fault.get", { workOrder: order.id })
        ).faultCode;
      expect(read()).toBeNull();
      valueOf(
        world.call("workorder.fault.set", {
          workOrder: order.id,
          faultCode: f28.id,
        })
      );
      expect(read()?.code).toBe("F.28");
      const e1 = all[0] as Fault;
      valueOf(
        world.call("workorder.fault.set", {
          workOrder: order.id,
          faultCode: e1.id,
        })
      );
      expect(read()).toMatchObject({ code: "E1", brand: null });
      valueOf(
        world.call("workorder.fault.set", {
          workOrder: order.id,
          faultCode: null,
        })
      );
      expect(read()).toBeNull();
      // Cleared twice is cleared; an unknown code or order is not found.
      valueOf(
        world.call("workorder.fault.set", {
          workOrder: order.id,
          faultCode: null,
        })
      );
      expect(
        refusalOf(
          world.call("workorder.fault.set", {
            workOrder: order.id,
            faultCode: UNKNOWN,
          })
        )
      ).toMatchObject({ code: "NOT_FOUND", reason: "faultCodeNotFound" });
      expect(
        refusalOf(
          world.call("workorder.fault.set", {
            workOrder: UNKNOWN,
            faultCode: null,
          })
        )
      ).toMatchObject({ code: "NOT_FOUND", reason: "workOrderNotFound" });
      // The job's end keeps it; once over, the job is opened again to change it.
      valueOf(
        world.call("workorder.fault.set", {
          workOrder: order.id,
          faultCode: f28.id,
        })
      );
      deliver(world, order.id);
      expect(
        refusalOf(
          world.call("workorder.fault.set", {
            workOrder: order.id,
            faultCode: null,
          })
        )
      ).toMatchObject({ code: "WRONG_STATUS", reason: "jobLocked" });
      expect(
        world.read(
          "SELECT step, faults_json FROM service_job_finish WHERE deleted_at IS NULL"
        )
      ).toEqual([{ step: 1, faults_json: JSON.stringify([f28.id]) }]);
    },
    SLOW
  );
});
