import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { valueOf } from "../support/world";

type Today = { new: number; urgent: number; callbacks: number };

// Bugün of a program whose job starts with a call (kombi servis ux section 1.4).
describe("request.today", () => {
  it("counts the new calls, the urgent ones among them and the calls to ring back", () => {
    const world = createTestWorld({
      now: () => Date.parse("2026-12-18T09:00:00.000Z"),
    });
    try {
      const today = (): Today =>
        valueOf<Today>(world.call("request.today", {}));
      expect(today()).toEqual({ new: 0, urgent: 0, callbacks: 0 });
      const create = (urgency: string): { id: string } =>
        valueOf(
          world.call("request.create", {
            name: "Ayşe Yılmaz",
            description: "Kombi çalışmıyor",
            triage: { urgency },
          })
        );
      create("urgent");
      const normal = create("normal");
      const later = create("urgent");
      valueOf(
        world.call("request.callback.add", {
          id: later.id,
          version: valueOf<{ version: number }>(
            world.call("request.get", { id: later.id })
          ).version,
          dueAt: "2026-12-18T14:00:00.000+03:00",
        })
      );
      // The user's grade is the one counted.
      valueOf(
        world.call("request.priority.override", {
          id: normal.id,
          version: valueOf<{ version: number }>(
            world.call("request.get", { id: normal.id })
          ).version,
          grade: "urgent",
          reason: "Yaşlı ve hasta biri var",
        })
      );
      expect(today()).toEqual({ new: 2, urgent: 2, callbacks: 1 });
    } finally {
      world.close();
    }
  });
});
