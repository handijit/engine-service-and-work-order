import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { refusalOf, rowOf, save, SLOW, valueOf } from "../support/world";

type External = {
  id: string;
  version: number;
  dispatchNo: string;
  workOrder: { id: string; code: string };
  vendor: { id: string; name: string } | null;
  status: string;
  cost: number | null;
  isLate: boolean;
};
type List = { rows: External[]; total: number; counts: Record<string, number> };

// S37 (engine document section 9): a service slip → "Dış servise gönder" (the place, the day
// expected, the package) → the dispatch slip → the package received by its labels (one device
// missing) → the return with its cost.
describe("S37: external service", () => {
  it(
    "sends devices out, receives a package by its labels, brings one back with its cost",
    () => {
      let now = Date.parse("2026-12-18T07:00:00.000Z");
      const world = createTestWorld({ now: () => now });
      try {
        const type = save(world, "workorder.type", {
          code: "ATOLYE",
          name: "Atölye onarımı",
          stage_set: "standart",
        });
        const customer = save(world, "party.account", {
          name: "Ayşe Yılmaz",
          kind: "individual",
        });
        const vendor = save(world, "party.account", {
          name: "Merkez Elektronik",
          kind: "supplier",
        });
        const started = (): { id: string; code: string } => {
          const order = save(world, "workorder.work-order", {
            type: type.id,
            account: customer.id,
            complaint: "Görüntü yok",
          });
          valueOf(
            world.call("workorder.transition", {
              id: order.id,
              version: order.version,
              transition: "start",
            })
          );
          return { id: order.id, code: order.code as string };
        };
        const first = started();
        const second = started();
        const statusOf = (order: string): string =>
          rowOf(world.call("workorder.work-order:get", order)).status as string;

        // Somewhere to go is required.
        expect(
          refusalOf(
            world.call("workorder.external.send", { workOrder: first.id })
          ).reason
        ).toBe("externalWhere");
        const sent = [first, second].map((order) =>
          valueOf<{ id: string; dispatchNo: string }>(
            world.call("workorder.external.send", {
              workOrder: order.id,
              vendor: vendor.id,
              destination: "Merkez servis, Ankara",
              expectedOn: "2026-12-21",
              packageNo: "PK-7",
            })
          )
        );
        expect(sent.map((job) => job.dispatchNo)).toEqual([
          "DS-000001",
          "DS-000002",
        ]);
        expect(statusOf(first.id)).toBe("at_external_service");
        // A work order out at an external service is neither resumed nor cancelled by hand.
        const stuck = refusalOf(
          world.call("workorder.transition", {
            id: first.id,
            version: rowOf(world.call("workorder.work-order:get", first.id))
              .version,
            transition: "resume",
          })
        );
        expect(stuck.code).toBe("BLOCKED");
        expect(
          refusalOf(
            world.call("workorder.transition", {
              id: first.id,
              version: rowOf(world.call("workorder.work-order:get", first.id))
                .version,
              transition: "cancel",
              reason: "Vazgeçti",
            })
          ).code
        ).toBe("BLOCKED");

        const slip = valueOf<{ html: string }>(
          world.call("outputs.render", {
            output: "external-dispatch",
            record: sent[0]?.id,
          })
        );
        expect(slip.html).toContain("DS-000001");
        expect(slip.html).toContain("Merkez Elektronik");

        // Late once its day has gone.
        now = Date.parse("2026-12-23T07:00:00.000Z");
        const out = valueOf<List>(
          world.call("workorder.external.list", { tab: "sent" })
        );
        expect(out.counts).toEqual({ sent: 2, returned: 0, all: 2 });
        expect(out.rows.every((row) => row.isLate)).toBe(true);
        expect(
          valueOf<List>(
            world.call("workorder.external.list", {
              tab: "all",
              workOrder: first.id,
            })
          ).rows.map((row) => row.dispatchNo)
        ).toEqual(["DS-000001"]);

        // The package comes back: the first device scanned, the second missing.
        expect(
          valueOf(
            world.call("workorder.external.receivePackage", {
              packageNo: "PK-7",
              codes: [first.code],
            })
          )
        ).toEqual({ received: ["DS-000001"], missing: ["DS-000002"] });
        expect(statusOf(first.id)).toBe("in_progress");
        expect(
          refusalOf(
            world.call("workorder.external.receivePackage", {
              packageNo: "YOK",
              codes: [],
            })
          ).code
        ).toBe("NOT_FOUND");

        // The second comes back by hand, its cost charged at the customer's price.
        const second_ = valueOf<List>(
          world.call("workorder.external.list", { tab: "sent" })
        ).rows[0] as External;
        valueOf(
          world.call("workorder.external.return", {
            id: second_.id,
            version: second_.version,
            cost: 80_000,
            price: 120_000,
          })
        );
        expect(statusOf(second.id)).toBe("in_progress");
        const lines = valueOf<{
          lines: { kind: string; description: string; net: number }[];
        }>(world.call("workorder.line.list", { workOrder: second.id })).lines;
        expect(lines).toEqual([
          expect.objectContaining({
            kind: "external_service",
            description: "Dış servis (DS-000002)",
          }),
        ]);
        const back = valueOf<List>(
          world.call("workorder.external.list", { tab: "returned" })
        );
        expect(back.rows.map((row) => [row.dispatchNo, row.cost])).toEqual([
          ["DS-000002", 80_000],
          ["DS-000001", null],
        ]);
        // A returned job changes no more; a stale version is refused.
        expect(
          refusalOf(
            world.call("workorder.external.return", {
              id: second_.id,
              version: second_.version + 1,
            })
          ).reason
        ).toBe("externalJobClosed");

        // A third goes out and is called back: the work order goes on.
        const third = started();
        const job = valueOf<{ id: string }>(
          world.call("workorder.external.send", {
            workOrder: third.id,
            kind: "branch_transfer",
            destination: "Kadıköy şubesi",
          })
        );
        // Another branch: no vendor named, only the place.
        const transfer = valueOf<{ html: string }>(
          world.call("outputs.render", {
            output: "external-dispatch",
            record: job.id,
          })
        );
        expect(transfer.html).toContain("Başka şubeye gönderim");
        expect(
          valueOf<List>(
            world.call("workorder.external.list", {
              tab: "sent",
              workOrder: third.id,
            })
          ).rows[0]?.vendor
        ).toBeNull();
        expect(
          refusalOf(
            world.call("workorder.external.cancel", { id: job.id, version: 9 })
          ).reason
        ).toBe("externalJobChanged");
        valueOf(
          world.call("workorder.external.cancel", { id: job.id, version: 1 })
        );
        expect(statusOf(third.id)).toBe("in_progress");
        // Only work in hand goes out: an order not started is refused by its flow.
        const waiting = save(world, "workorder.work-order", {
          type: type.id,
          account: customer.id,
        });
        expect(
          refusalOf(
            world.call("workorder.external.send", {
              workOrder: waiting.id,
              destination: "Merkez",
            })
          ).code
        ).toBe("WRONG_STATUS");
        // Charged without a known cost: the line has the customer's price alone.
        const fourth = started();
        const out4 = valueOf<{ id: string }>(
          world.call("workorder.external.send", {
            workOrder: fourth.id,
            destination: "Merkez",
          })
        );
        valueOf(
          world.call("workorder.external.return", {
            id: out4.id,
            version: 1,
            price: 50_000,
          })
        );
        expect(
          valueOf<{ lines: { kind: string }[] }>(
            world.call("workorder.line.list", { workOrder: fourth.id })
          ).lines.map((line) => line.kind)
        ).toEqual(["external_service"]);
        expect(
          refusalOf(
            world.call("workorder.external.return", {
              id: "00000000-0000-7000-8000-000000000999",
              version: 1,
            })
          ).code
        ).toBe("NOT_FOUND");
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
