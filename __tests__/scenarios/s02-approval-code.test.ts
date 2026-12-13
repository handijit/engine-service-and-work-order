import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { refusalOf, rowOf, save, SLOW, valueOf } from "../support/world";

type Requested = { request: string; code: string; expiresAt: string };
type Answered = { status: string; attemptsLeft?: number; locked?: boolean };

/** Another six digits than the code. */
const wrongOf = (code: string): string =>
  String((Number(code) + 1) % 1_000_000).padStart(6, "0");

// S02 (engine document section 9; domain-customer-approval's rules): the code's five tries, its
// lock and its 72 hours.
describe("S02: the approval code", () => {
  it(
    "answers after four wrong codes, locks on the fifth, refuses after 73 hours",
    () => {
      let now = Date.parse("2026-11-12T09:00:00.000Z");
      const world = createTestWorld({ now: () => now });
      try {
        const owner = save(world, "party.account", {
          name: "Ayşe Yılmaz",
          kind: "individual",
          phone: "0532 123 45 67",
        });
        const type = save(world, "workorder.type", {
          code: "GENEL",
          name: "Genel onarım",
          stage_set: "standart",
        });
        const order = save(world, "workorder.work-order", {
          type: type.id,
          account: owner.id,
        });
        const line = (description: string): string =>
          valueOf<string>(
            world.call("workorder.line.add", {
              workOrder: order.id,
              kind: "service",
              description,
              quantity: 10_000,
              unitPrice: 1_000_000,
              vatRate: 2000,
            })
          );
        const lines = ["Ön balata", "Disk", "Hidrolik"].map(line);
        const ask = (lineId: string): Requested =>
          valueOf<Requested>(
            world.call("approval.request", {
              workOrder: order.id,
              lines: [lineId],
              mode: "code",
              channel: "sms",
              recipient: "0532 123 45 67",
            })
          );
        const answer = (request: string, code: string, lineId: string) =>
          world.call("approval.answer", {
            request,
            code,
            replyChannel: "sms",
            lines: [{ line: lineId, outcome: "approved" }],
          });

        // The first request: four wrong codes, then the right one; the answer never changes.
        const first = ask(lines[0] as string);
        expect(first.code).toMatch(/^\d{6}$/);
        for (let wrong = 1; wrong <= 4; wrong += 1)
          expect(
            valueOf<Answered>(
              answer(first.request, wrongOf(first.code), lines[0] as string)
            )
          ).toMatchObject({
            status: "wrong-code",
            attemptsLeft: 5 - wrong,
            locked: false,
          });
        expect(
          valueOf<Answered>(
            answer(first.request, first.code, lines[0] as string)
          )
        ).toEqual({ status: "recorded" });
        expect(
          refusalOf(answer(first.request, first.code, lines[0] as string)).code
        ).toBe("WRONG_STATUS");
        expect(
          valueOf<{ lines: { id: string; approvalStatus: string }[] }>(
            world.call("workorder.line.list", { workOrder: order.id })
          ).lines.map((row) => row.approvalStatus)
        ).toEqual(["approved", "not_required", "not_required"]);

        // The second: the fifth wrong code locks it; the right code is refused then.
        const second = ask(lines[1] as string);
        for (let wrong = 1; wrong <= 5; wrong += 1)
          valueOf(
            answer(second.request, wrongOf(second.code), lines[1] as string)
          );
        expect(
          valueOf<{ status: string; wrongAttempts: number }>(
            world.call("approval.get", { id: second.request })
          )
        ).toMatchObject({ status: "locked", wrongAttempts: 5 });
        expect(
          refusalOf(answer(second.request, second.code, lines[1] as string))
            .code
        ).toBe("WRONG_STATUS");

        // The third, 73 hours later: expired, and the try is not counted.
        const third = ask(lines[2] as string);
        now += 73 * 3_600_000;
        expect(
          refusalOf(answer(third.request, third.code, lines[2] as string)).code
        ).toBe("WRONG_STATUS");
        expect(
          valueOf<{ status: string; wrongAttempts: number }>(
            world.call("approval.get", { id: third.request })
          )
        ).toMatchObject({ status: "expired", wrongAttempts: 0 });
        // The pending lines hold the completion until a new request is answered.
        expect(
          rowOf(world.call("workorder.work-order:get", order.id)).status
        ).toBe("open");
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
