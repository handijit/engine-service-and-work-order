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
  isLate: boolean;
};
type List = { rows: External[]; total: number; counts: Record<string, number> };

// S37 (engine document section 9): a service slip → "Dış servise gönder" (the place, the day
// expected, the package) → the dispatch slip → the package received by its labels (one device
// missing) → the return; no money is kept here.
describe("S37: external service", () => {
  it(
    "sends devices out, receives a package by its labels, brings one back",
    () => {
      let now = Date.parse("2026-12-18T07:00:00.000Z");
      const world = createTestWorld({ now: () => now });
      try {
        const type = save(world, "workorder.type", {
          code: "ATOLYE",
          name: "Atölye onarımı",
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

        // Neither expected back on a day gone by, nor back before it was sent.
        expect(
          refusalOf(
            world.call("workorder.external.send", {
              workOrder: started().id,
              destination: "Ali Elektronik",
              expectedOn: "2026-12-17",
            })
          ).reason
        ).toBe("externalExpectedDay");
        for (const returnedOn of ["2026-12-17", "2026-12-19"])
          expect(
            refusalOf(
              world.call("workorder.external.return", {
                id: sent[0]?.id,
                version: 1,
                returnedOn,
              })
            ).reason
          ).toBe("externalReturnDay");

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

        // The second comes back by hand, at the version its list shows.
        const second_ = valueOf<List>(
          world.call("workorder.external.list", { tab: "sent" })
        ).rows[0] as External;
        expect(
          refusalOf(
            world.call("workorder.external.return", {
              id: second_.id,
              version: second_.version + 1,
            })
          ).reason
        ).toBe("externalJobChanged");
        valueOf(
          world.call("workorder.external.return", {
            id: second_.id,
            version: second_.version,
          })
        );
        expect(statusOf(second.id)).toBe("in_progress");
        expect(
          valueOf<{ lines: unknown[] }>(
            world.call("workorder.line.list", { workOrder: second.id })
          ).lines
        ).toEqual([]);
        const back = valueOf<List>(
          world.call("workorder.external.list", { tab: "returned" })
        );
        expect(back.rows.map((row) => row.dispatchNo)).toEqual([
          "DS-000002",
          "DS-000001",
        ]);
        // A returned job changes no more.
        expect(
          refusalOf(
            world.call("workorder.external.return", {
              id: second_.id,
              version: second_.version + 1,
            })
          ).reason
        ).toBe("externalJobClosed");

        // A third goes to another branch.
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
