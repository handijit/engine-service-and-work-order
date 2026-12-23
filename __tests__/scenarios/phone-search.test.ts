import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { expect, it } from "vitest";

import { SLOW, valueOf } from "../support/world";

type Found = { readonly id?: string; readonly plan?: string };

/** The lists whose search box says "telefon", by channel, and what else each is asked with. */
const LISTS: Readonly<Record<string, object>> = {
  "party.account:list": { limit: 200 },
  "workorder.view.list": { limit: 200 },
  "workorder.view.objects": { limit: 200 },
  "request.request:list": { limit: 200 },
  "request.queue": { tab: "all" },
  "maintenance.due": {},
  "recall.recall:list": { limit: 200 },
  "staff.employee:list": { limit: 200 },
};

it(
  "every list that says it finds a phone finds it however it is typed",
  () => {
    const world = createTestWorld({
      now: () => Date.parse("2026-12-14T09:00:00.000Z"),
    });
    try {
      valueOf(world.call("sample.load"));
      const { rows: staff } = world.call("staff.employee:list", {}) as {
        rows: readonly { name: string; phone: string | null }[];
      };
      const cards = [
        ...world.read<{ name: string; phone: string }>(
          "SELECT name, phone_e164 AS phone FROM party_contact WHERE phone_e164 IS NOT NULL AND deleted_at IS NULL"
        ),
        ...staff.flatMap(({ name, phone }) =>
          phone === null ? [] : [{ name, phone }]
        ),
      ];
      expect(cards.length).toBeGreaterThan(5);
      const missed: string[] = [];
      const tried: Record<string, number> = {};
      for (const [channel, input] of Object.entries(LISTS)) {
        const idsOf = (search: string): string[] => {
          const answer = world.call(channel, { ...input, search }) as {
            ok: boolean;
            message?: string;
            value?: unknown;
            rows?: readonly Found[];
          };
          expect(answer.ok, `${channel}: ${answer.message ?? ""}`).not.toBe(
            false
          );
          const rows = (answer.rows ??
            (answer.value as { rows: readonly Found[] })
              .rows) as readonly Found[];
          return rows.map((row) => row.id ?? row.plan ?? "");
        };
        for (const { name, phone } of cards) {
          const own = idsOf(name);
          if (own.length === 0) continue;
          tried[channel] = (tried[channel] ?? 0) + 1;
          const local = phone.replace(/\D/g, "").replace(/^90/, "0");
          const spaced = `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7, 9)} ${local.slice(9)}`;
          for (const typed of [
            local,
            spaced,
            local.slice(1),
            local.slice(-7),
            local.slice(-4),
          ]) {
            const found = idsOf(typed);
            if (!own.some((id) => found.includes(id)))
              missed.push(`${channel}: ${name} by ${typed}`);
          }
        }
      }
      expect(missed).toEqual([]);
    } finally {
      world.close();
    }
  },
  SLOW
);
