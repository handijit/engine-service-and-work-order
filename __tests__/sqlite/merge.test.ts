import {
  auditPartyMerge,
  findPartyReferences,
} from "@handijitcom/domain-party/testing";
import { serviceTexts } from "@handijitcom/engine-service-and-work-order";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { orderSetup } from "../support/parts";
import { createServiceWorld } from "../../lib/sqlite/world";
import type { ServiceWorld } from "../../lib/sqlite/world";
import {
  refusalOf,
  rowOf,
  save,
  setLabour,
  SLOW,
  valueOf,
} from "../support/world";

let world: TestWorld;
let engine: ServiceWorld;
beforeEach(() => {
  world = createTestWorld({
    sector: {
      operations: (opened) => {
        // The same services over the open file, as the host makes them.
        engine = createServiceWorld(opened, {
          isModuleOn: () => true,
          term: (key) => key,
          texts: serviceTexts({}, (key) => key),
          timeZone: "Europe/Istanbul",
          stylesheet: "",
          defaultFlow: "workshop",
          clockShift: () => 0,
        });
        return {};
      },
    },
  });
});
afterEach(() => {
  world.close();
});

const DOCUMENT = "the record the money, the paper or the row came from";
/** Columns whose name could be a card's and never is, each with why. */
const EXEMPT = {
  "access_scope_assignment.value_id": "a user's scope; the programs have none",
  "billingschedule_accrual.source_id": DOCUMENT,
  "billingschedule_charge.base_id": DOCUMENT,
  "billingschedule_due_override.source_id": DOCUMENT,
  "billingschedule_plan.source_id": DOCUMENT,
  "billingschedule_schedule.source_id": "the contract it is the fee of",
  "commercialdocument_document.origin_id": DOCUMENT,
  "commercialdocument_line.origin_id": DOCUMENT,
  "print_job.source_id": "the printer's history: what was printed then",
  "scheduling_allocation.owner_id": "the appointment that takes the slot",
  "service_recall.source_id": "a maintenance plan or a kept set",
  "service_request.converted_id": "the job or the quote it became",
  "service_request.related_id": "never written",
  "stock_reservation.source_id": "a work order's own reservation",
  "treasury_account.owner_id": "a staff member's own till",
  "treasury_deposit.source_id": DOCUMENT,
  "treasury_expected_receipt.source_id": DOCUMENT,
  "treasury_movement.source_id": DOCUMENT,
  "vehicle_damage_mark.source_id": "the job it was seen on",
  "workflow_transition.subject_id": "a work order",
};

describe("two cards of one customer", () => {
  // Every table of the chain: a package missing in `world.ts`, or a new column that names a
  // card, fails here. A column that never names one is exempt, with the reason (ORTAK §17).
  it(
    "moves every column that names a card",
    () => {
      const { checked, problems } = auditPartyMerge({
        data: engine.engine.context.data,
        party: engine.services.party,
        exempt: EXEMPT,
      });
      expect(problems).toEqual([]);
      expect(checked.length).toBeGreaterThan(20);
    },
    SLOW
  );

  const card = (name: string, more: object = {}) =>
    save(world, "party.account", { name, kind: "individual", ...more });
  const balanceOf = (account: string): number =>
    valueOf<{ balance: number }>(
      world.call("billing.account.state", { account })
    ).balance;
  const find = (query: object) =>
    valueOf<{ id: string; reasons: string[] }[]>(
      world.call("party.duplicates.find", query)
    );

  it(
    "names the customers with the phone or the tax number being typed, never the card itself or a staff member",
    () => {
      const veli = card("Veli Can", { phone: "0532 111 22 33" });
      const firm = card("Can Otomotiv", {
        kind: "corporate",
        tax_number: "1234567890",
      });
      valueOf(
        world.call("personnel.staff.create", {
          name: "Usta Can",
          title: "Usta",
          phone: "0533 111 22 33",
          hiredOn: "2026-11-01",
          salary: 3_000_000,
          isPlanned: false,
        })
      );
      expect(find({ phone: "0532 111 22 33" })).toMatchObject([
        { id: veli.id, name: "Veli Can", phone: "+905321112233" },
      ]);
      expect(find({ taxNumber: "1234567890" })).toMatchObject([
        { id: firm.id },
      ]);
      expect(find({ phone: "0532 111 22 33", exclude: veli.id })).toEqual([]);
      expect(find({ phone: "0533 111 22 33" })).toEqual([]);
      expect(find({ phone: "0555 000 00 00" })).toEqual([]);
    },
    SLOW
  );

  it(
    "leaves one card with both cards' vehicles, jobs, debt and payments",
    () => {
      const keep = card("Veli Can", { opening_balance: 10_000 });
      const gone = card("Veli C.", { opening_balance: 5_000 });
      const contact = String(gone["contact_id"]);
      const { type } = orderSetup(world);
      const kind = save(world, "asset.type", { code: "arac", name: "Araç" });
      const car = save(world, "asset.object", {
        type: kind.id,
        code: "34 VC 001",
        name: "Fiat Doblo",
        status: "active",
        owner: gone.id,
      });
      const order = save(world, "workorder.work-order", {
        type: type.id,
        account: gone.id,
        object: car.id,
      });
      setLabour(world, order.id, { unitPrice: 1_000_000, workDone: "Bakım" });
      valueOf(
        world.call("billing.deposit.take", {
          workOrder: order.id,
          amount: 4_000,
          method: "cash",
        })
      );
      const before = balanceOf(keep.id) + balanceOf(gone.id);
      const { version } = rowOf(world.call("party.account:get", gone.id));
      expect(
        valueOf(
          world.call("party.duplicates.merge", {
            keep: keep.id,
            merge: gone.id,
            version,
          })
        )
      ).toMatchObject({ id: keep.id, name: "Veli Can" });

      expect(balanceOf(keep.id)).toBe(before);
      expect(world.call("party.account:get", gone.id)).toMatchObject({
        ok: false,
      });
      expect(rowOf(world.call("asset.object:get", car.id))["owner"]).toBe(
        keep.id
      );
      expect(
        rowOf(world.call("workorder.work-order:get", order.id))["account"]
      ).toBe(keep.id);
      for (const id of [gone.id, contact])
        expect(findPartyReferences(engine.engine.context.db, id)).toEqual([]);

      // The job goes on under the card that stays: its debt follows its lines.
      setLabour(world, order.id, { unitPrice: 2_000_000 });
      expect(balanceOf(keep.id)).toBe(before + 10_000);
      expect(
        valueOf<{ journal: { ok: boolean } }>(
          world.call("transfer.integrity", {})
        ).journal.ok
      ).toBe(true);
    },
    SLOW
  );

  it("asks for two different cards, the one that goes as it was read", () => {
    const keep = card("Veli Can");
    const gone = card("Veli C.");
    const merge = (input: object) =>
      refusalOf(
        world.call("party.duplicates.merge", {
          keep: keep.id,
          merge: gone.id,
          version: gone.version,
          ...input,
        })
      );
    expect(merge({ merge: keep.id })).toMatchObject({
      code: "INVALID",
      reason: "mergeSameCard",
      fields: ["merge"],
    });
    save(world, "party.account", {
      id: gone.id,
      version: gone.version,
      name: "Veli Ca.",
    });
    expect(merge({}).code).toBe("VERSION_CONFLICT");
  });
});
