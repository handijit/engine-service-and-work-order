import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  deliver,
  refusalOf,
  rowOf,
  save,
  SLOW,
  valueOf,
} from "../support/world";
import type { Row } from "../support/world";

type ContractRow = {
  id: string;
  version: number;
  code: string;
  customer: string;
  shown: string;
  overdue: number;
  objects: number;
  nextVisit: string | null;
  remainingDays: number;
};
type Detail = ContractRow & {
  scope: {
    id: string;
    version: number;
    object: string;
    frequency: string | null;
    workType: string;
  }[];
  visits: {
    id: string;
    dueOn: string;
    holiday: boolean;
    status: string;
    workOrder: { id: string; code: string; status: string } | null;
  }[];
  accruals: {
    id: string;
    period: string;
    label: string;
    amount: number;
    open: number;
  }[];
};
type Preview = {
  period: string;
  label: string;
  rows: { code: string; customer: string; amount: number }[];
  total: number;
};

let now = Date.parse("2026-11-12T09:00:00.000Z");
let world: TestWorld;
let customer: Row;
let type: Row;
let objects: string[];

/** A contract of the customer covering its four vehicles, monthly from the first of November. */
const draft = (input: Record<string, unknown> = {}): string =>
  valueOf<{ id: string }>(
    world.call("contract.save", {
      account: customer.id,
      kind: "maintenance",
      startsOn: "2026-11-01",
      endsOn: "2027-10-31",
      amount: 100_000,
      paymentTerms: "monthly",
      objects,
      frequency: "monthly",
      ...input,
    })
  ).id;

const detail = (id: string): Detail =>
  valueOf<Detail>(world.call("contract.get", { id }));

const activate = (id: string): number =>
  valueOf<{ visits: number }>(
    world.call("contract.activate", { id, version: detail(id).version })
  ).visits;

beforeEach(() => {
  now = Date.parse("2026-11-12T09:00:00.000Z");
  world = createTestWorld({ now: () => now });
  type = save(world, "workorder.type", {
    code: "BAKIM",
    name: "Periyodik bakım",
    flow: "field",
  });
  valueOf(
    world.call("core.settings.save", {
      key: "maintenance.workTypes",
      value: ["BAKIM"],
    })
  );
  customer = save(world, "party.account", {
    name: "Acar Apartmanı Yönetimi",
    kind: "corporate",
    phone: "0212 555 10 10",
  });
  objects = [0, 1, 2, 3].map(
    (index) =>
      save(world, "vehicle.profile", {
        plate: `34 SZ ${String(100 + index)}`,
        owner: customer.id,
      }).object as string
  );
});
afterEach(() => {
  world.close();
});

// S08 (engine document section 9): a monthly maintenance contract with four scope lines, its
// visits over the 90 days ahead and its period's accrual, each run twice.
describe("S08: the contract, its visits and its accrual", () => {
  it(
    "plans each visit once with its planned work order, and charges a period once",
    () => {
      const id = draft();
      const opened = detail(id);
      expect(opened.code).toBe("SZ-000001");
      expect(opened.shown).toBe("draft");
      expect(opened.scope).toHaveLength(4);
      expect(opened.scope[0]).toMatchObject({
        frequency: "monthly",
        workType: "Periyodik bakım",
      });
      // A draft plans nothing and charges nothing.
      expect(opened.visits).toEqual([]);
      expect(
        valueOf<Preview>(
          world.call("contract.accrual.preview", { period: "2026-11" })
        ).rows
      ).toEqual([]);

      // In force: the horizon's visits (12 Nov – 10 Feb: 1 Dec, 1 Jan moved off the holiday to
      // 4 Jan, 1 Feb) for each of the four objects, each with its planned work order.
      expect(activate(id)).toBe(12);
      const active = detail(id);
      expect(active.shown).toBe("active");
      expect(active.nextVisit).toBe("2026-12-01");
      expect(active.visits.map((visit) => visit.dueOn)).toEqual([
        ...Array<string>(4).fill("2026-12-01"),
        ...Array<string>(4).fill("2027-01-04"),
        ...Array<string>(4).fill("2027-02-01"),
      ]);
      expect(active.visits.filter((visit) => visit.holiday)).toHaveLength(4);
      for (const visit of active.visits)
        expect(visit.workOrder?.status).toBe("open");
      const order = world.read<{
        coverage: string;
        planned: string;
        complaint: string;
      }>(
        `SELECT c.coverage_type AS coverage, w.planned_start AS planned, w.complaint AS complaint
           FROM workorder_work_order w JOIN workorder_coverage c ON c.work_order_id = w.id
          WHERE w.id = ?`,
        active.visits[0]?.workOrder?.id as string
      )[0];
      expect(order).toEqual({
        coverage: "contract",
        planned: "2026-12-01T09:00",
        complaint: "Sözleşmeli bakım ziyareti (SZ-000001)",
      });
      // A second run plans nothing again.
      expect(
        valueOf<{ created: number }>(world.call("contract.visits.generate"))
      ).toEqual({ created: 0 });

      // November's fee: previewed, charged once, a debt on the customer's account.
      const preview = valueOf<Preview>(
        world.call("contract.accrual.preview", { period: "2026-11" })
      );
      expect(preview).toMatchObject({
        period: "2026-11",
        label: "Kasım 2026",
        total: 100_000,
      });
      expect(preview.rows).toEqual([
        expect.objectContaining({
          code: "SZ-000001",
          customer: "Acar Apartmanı Yönetimi",
          amount: 100_000,
        }),
      ]);
      expect(
        valueOf(world.call("contract.accrual.run", { period: "2026-11" }))
      ).toEqual({ created: 1, total: 100_000, period: "2026-11" });
      expect(
        valueOf(world.call("contract.accrual.run", { period: "2026-11" }))
      ).toEqual({ created: 0, total: 0, period: "2026-11" });
      const state = valueOf<{ balance: number }>(
        world.call("billing.account.state", { account: customer.id })
      );
      expect(state.balance).toBe(100_000);
      const statement = valueOf<{
        rows: { document: string; documentId: string; label: string }[];
      }>(world.call("billing.statement", { account: customer.id }));
      expect(statement.rows).toEqual([
        expect.objectContaining({
          document: "contract",
          documentId: id,
          label: "Sözleşme SZ-000001 · Kasım 2026",
        }),
      ]);

      // Due on the period's first day, unpaid on the 12th: the contract shows it late (red).
      const late = detail(id);
      expect(late.shown).toBe("overdue");
      expect(late.overdue).toBe(100_000);
      expect(late.accruals).toEqual([
        expect.objectContaining({
          period: "2026-11",
          label: "Kasım 2026",
          amount: 100_000,
          open: 100_000,
        }),
      ]);
      valueOf(
        world.call("billing.payment.collect", {
          account: customer.id,
          amount: 100_000,
          method: "cash",
        })
      );
      expect(detail(id).shown).toBe("active");
      expect(detail(id).accruals[0]?.open).toBe(0);

      // A month on, the run without a period is this month's.
      now = Date.parse("2026-12-02T09:00:00.000Z");
      expect(valueOf(world.call("contract.accrual.run"))).toMatchObject({
        created: 1,
        period: "2026-12",
      });
    },
    SLOW
  );

  it(
    "marks a visit done with its work order, and plans it again after a cancelled one",
    () => {
      const id = draft({ objects: [objects[0]] });
      activate(id);
      const [first] = detail(id).visits;
      const order = first?.workOrder?.id as string;
      deliver(world, order);
      expect(detail(id).visits[0]).toMatchObject({ status: "done" });

      // The second visit's work order cancelled: the visit is cancelled with it.
      const second = detail(id).visits[1]?.workOrder?.id as string;
      const { version } = world.call<{ row: Row }>(
        "workorder.work-order:get",
        second
      ).row;
      valueOf(
        world.call("workorder.transition", {
          id: second,
          version,
          transition: "cancel",
          reason: "Müşteri evde değildi",
        })
      );
      expect(detail(id).visits[1]?.status).toBe("cancelled");
      // A work order of no contract's visit leaves every visit as it is.
      const own = save(world, "workorder.work-order", {
        type: type.id,
        account: customer.id,
      });
      deliver(world, own.id);
      expect(detail(id).visits.map((visit) => visit.status)).toEqual([
        "done",
        "cancelled",
        "planned",
      ]);
    },
    SLOW
  );

  it(
    "opens the renewal task on its day, renews the term and its fee, ends what nobody renewed",
    () => {
      const soon = draft({
        objects: [objects[0]],
        startsOn: "2025-12-01",
        endsOn: "2026-11-30",
        renewalTaskDays: 30,
        paymentTerms: "yearly",
        amount: 1_200_000,
        increasePct2: 1000,
      });
      activate(soon);
      expect(detail(soon).shown).toBe("renewal_due");
      const scan = valueOf<{ tasks: number; ended: number }>(
        world.call("contract.renewal.scan")
      );
      expect(scan).toEqual({ tasks: 1, ended: 0 });
      expect(
        world.read<{ title: string; kind: string }>(
          "SELECT title, kind FROM reminder_task WHERE deleted_at IS NULL"
        )
      ).toEqual([
        {
          title: "Sözleşme yenileme: SZ-000001 · Acar Apartmanı Yönetimi",
          kind: "contract.renewal",
        },
      ]);
      // Once per end: a second scan opens none.
      expect(
        valueOf<{ tasks: number }>(world.call("contract.renewal.scan")).tasks
      ).toBe(0);

      // Renewed for a year from 1 December with its 10 % increase.
      expect(
        refusalOf(
          world.call("contract.renew", { id: soon, endsOn: "2026-11-01" })
        )
      ).toMatchObject({ code: "INVALID", reason: "contractRenewEnd" });
      valueOf(world.call("contract.renew", { id: soon, endsOn: "2027-11-30" }));
      now = Date.parse("2026-12-05T09:00:00.000Z");
      const renewed = detail(soon);
      expect(renewed.shown).toBe("renewed");
      expect(
        world.read<{ amount: number }>(
          "SELECT amount FROM billingschedule_schedule WHERE source_id = ?",
          soon
        )
      ).toEqual([{ amount: 1_320_000 }]);
      now = Date.parse("2027-01-20T09:00:00.000Z");
      expect(detail(soon).shown).toBe("active");

      // Another contract past its end that nobody renewed has ended at the next scan.
      const old = draft({
        objects: [],
        startsOn: "2025-01-01",
        endsOn: "2026-12-31",
      });
      activate(old);
      expect(
        valueOf<{ ended: number }>(world.call("contract.renewal.scan")).ended
      ).toBe(1);
      expect(detail(old).shown).toBe("ended");
    },
    SLOW
  );

  it(
    "takes back a debt it wrote: one line, or all nobody paid as it is terminated",
    () => {
      const owed = (): number =>
        world.read<{ n: number }>(
          "SELECT COALESCE(SUM(open_amount), 0) AS n FROM party_open_item"
        )[0]?.n as number;
      const id = draft();
      activate(id);
      const run = (period: string) =>
        valueOf(world.call("contract.accrual.run", { period }));
      run("2026-11");
      expect(owed()).toBe(100_000);
      const [line] = detail(id).accruals;
      valueOf(world.call("contract.accrual.remove", { id: line?.id }));
      expect(detail(id).accruals).toEqual([]);
      expect(owed()).toBe(0);
      expect(
        world.call("contract.accrual.remove", { id: line?.id })
      ).toMatchObject({ ok: false });
      // The month can be written again: a fee corrected meanwhile.
      run("2026-11");
      run("2026-12");
      expect(owed()).toBe(200_000);
      const end = (removeDebt?: boolean): void => {
        valueOf(
          world.call("contract.terminate", {
            id,
            version: detail(id).version,
            reason: "Yanlış açıldı",
            ...(removeDebt === undefined ? {} : { removeDebt }),
          })
        );
      };
      // One partly paid stays: only what nobody paid any of is taken back.
      valueOf(
        world.call("billing.payment.collect", {
          account: customer.id,
          amount: 40_000,
          method: "cash",
        })
      );
      end(true);
      expect(detail(id).accruals).toMatchObject([
        { amount: 100_000, open: 60_000 },
      ]);
      expect(owed()).toBe(60_000);
    },
    SLOW
  );

  it(
    "terminates one, marks one lost, removes a draft and refuses what does not hold",
    () => {
      const first = draft();
      activate(first);
      valueOf(
        world.call("contract.terminate", {
          id: first,
          version: detail(first).version,
          reason: "Bina el değiştirdi",
        })
      );
      expect(detail(first).shown).toBe("terminated");
      // Its visits ahead are cancelled, their open work orders with them.
      expect(
        world.read<{ n: number }>(
          `SELECT COUNT(*) AS n FROM workorder_work_order
            WHERE origin_type = 'contract.visit' AND status <> 'cancelled'`
        )
      ).toEqual([{ n: 0 }]);
      // Its fee stops: no accrual after it.
      expect(
        valueOf<Preview>(
          world.call("contract.accrual.preview", { period: "2026-12" })
        ).rows
      ).toEqual([]);

      const second = draft({ objects: [] });
      activate(second);
      valueOf(
        world.call("contract.markLost", {
          id: second,
          version: detail(second).version,
          reason: "Fiyat yüksek bulundu",
          lostTo: "Başka servis",
        })
      );
      expect(detail(second).shown).toBe("not_renewed");

      const third = draft({ objects: [] });
      valueOf(
        world.call("contract.remove", {
          id: third,
          version: detail(third).version,
        })
      );
      expect(
        refusalOf(world.call("contract.get", { id: third }))
      ).toMatchObject({ code: "NOT_FOUND", reason: "contractNotFound" });

      expect(
        refusalOf(
          world.call("contract.save", {
            account: customer.id,
            kind: "maintenance",
            startsOn: "2026-11-01",
            endsOn: "2026-10-01",
            amount: 0,
            paymentTerms: "monthly",
          })
        )
      ).toMatchObject({ code: "INVALID", reason: "contractEndBeforeStart" });
      expect(
        refusalOf(
          world.call("contract.save", {
            account: "0193a3c4-7e21-7a3b-9c4d-00000000a001",
            kind: "maintenance",
            startsOn: "2026-11-01",
            endsOn: "2027-10-31",
            amount: 0,
            paymentTerms: "monthly",
          })
        )
      ).toMatchObject({ code: "NOT_FOUND" });
    },
    SLOW
  );

  it(
    "changes a contract and its scope in force: the fee follows, a new line is visited",
    () => {
      const id = draft({ objects: [objects[0]] });
      activate(id);
      const before = detail(id);
      valueOf(
        world.call("contract.save", {
          id,
          version: before.version,
          account: customer.id,
          kind: "maintenance",
          startsOn: "2026-11-01",
          endsOn: "2027-10-31",
          amount: 150_000,
          paymentTerms: "quarterly",
          scopeNote: "Yılda bir bakım ve arıza ziyaretleri",
          outOfScopeNote: "Parça bedelleri",
        })
      );
      expect(
        world.read<{ amount: number }>(
          "SELECT amount FROM billingschedule_schedule WHERE source_id = ?",
          id
        )
      ).toEqual([{ amount: 150_000 }]);
      // Its term moves only by a renewal or an ending.
      expect(
        refusalOf(
          world.call("contract.save", {
            id,
            version: detail(id).version,
            account: customer.id,
            kind: "maintenance",
            startsOn: "2026-11-01",
            endsOn: "2027-12-31",
            amount: 150_000,
            paymentTerms: "quarterly",
          })
        )
      ).toMatchObject({ code: "WRONG_STATUS", reason: "contractTermLocked" });
      // A new scope line of a contract in force is visited at once.
      valueOf(
        world.call("contract.scope.add", {
          contract: id,
          object: objects[1],
          frequency: "yearly",
          start: "2026-12-15",
          note: "Dış ünite",
        })
      );
      const changed = detail(id);
      expect(changed.scope).toHaveLength(2);
      const added = changed.visits.find(
        (visit) => visit.dueOn === "2026-12-15"
      );
      expect(added?.workOrder?.status).toBe("open");
      // Taken out of the scope: its planned visit and that visit's open work order go with it.
      const line = changed.scope[1] as Detail["scope"][number];
      valueOf(
        world.call("contract.scope.remove", {
          id: line.id,
          version: line.version,
        })
      );
      expect(detail(id).scope).toHaveLength(1);
      expect(
        world.read<{ status: string }>(
          "SELECT status FROM workorder_work_order WHERE id = ?",
          added?.workOrder?.id as string
        )
      ).toEqual([{ status: "cancelled" }]);
      expect(
        detail(id).visits.find((visit) => visit.dueOn === "2026-12-15")?.status
      ).toBe("cancelled");

      // A fee of nothing pauses its schedule: no accrual from it.
      valueOf(
        world.call("contract.save", {
          id,
          version: detail(id).version,
          account: customer.id,
          kind: "maintenance",
          startsOn: "2026-11-01",
          endsOn: "2027-10-31",
          amount: 0,
          paymentTerms: "quarterly",
        })
      );
      expect(
        world.read<{ status: string }>(
          "SELECT status FROM billingschedule_schedule WHERE source_id = ?",
          id
        )
      ).toEqual([{ status: "paused" }]);
      expect(
        valueOf<{ created: number }>(world.call("contract.accrual.run")).created
      ).toBe(0);
    },
    SLOW
  );

  it(
    "lists, counts and searches the contracts by what they show",
    () => {
      const first = draft();
      activate(first);
      draft({ objects: [] });
      const listed = valueOf<{ rows: ContractRow[]; total: number }>(
        world.call("contract.list", {})
      );
      expect(listed.rows.map((row) => row.code)).toEqual([
        "SZ-000002",
        "SZ-000001",
      ]);
      expect(
        valueOf<{ total: number }>(
          world.call("contract.list", { status: ["draft"] })
        ).total
      ).toBe(1);
      expect(
        valueOf<{ total: number }>(
          world.call("contract.list", { search: "acar 000002" })
        ).total
      ).toBe(1);
      expect(
        valueOf<{ total: number }>(
          world.call("contract.list", { account: customer.id })
        ).total
      ).toBe(2);
      expect(valueOf(world.call("contract.counts"))).toEqual({
        all: 2,
        active: 1,
        draft: 1,
      });
      // A contract of no fee and no object comes into force charging nothing; the preview is
      // this month's.
      const free = valueOf<{ id: string }>(
        world.call("contract.save", {
          account: customer.id,
          kind: "maintenance",
          startsOn: "2026-11-01",
          endsOn: "2027-10-31",
          amount: 0,
          paymentTerms: "yearly",
        })
      ).id;
      expect(activate(free)).toBe(0);
      expect(
        world.read(
          "SELECT id FROM billingschedule_schedule WHERE source_id = ?",
          free
        )
      ).toEqual([]);
      expect(
        valueOf<Preview>(world.call("contract.accrual.preview"))
      ).toMatchObject({ period: "2026-11", label: "Kasım 2026" });
    },
    SLOW
  );

  it(
    "refuses a visit for an object type no work type is named for",
    () => {
      valueOf(
        world.call("core.settings.save", {
          key: "maintenance.workTypes",
          value: [],
          version: (
            valueOf<Record<string, { version: number }>>(
              world.call("core.settings.get", {
                keys: ["maintenance.workTypes"],
              })
            )["maintenance.workTypes"] as { version: number }
          ).version,
        })
      );
      expect(
        refusalOf(
          world.call("contract.save", {
            account: customer.id,
            kind: "maintenance",
            startsOn: "2026-11-01",
            endsOn: "2027-10-31",
            amount: 0,
            paymentTerms: "monthly",
            objects: [objects[0]],
          })
        )
      ).toMatchObject({ code: "INVALID", reason: "contractVisitWorkType" });
    },
    SLOW
  );

  it(
    "takes an object type's own visit work type, plans without one, edits a draft and renews at a set fee",
    () => {
      const vehicleType = world.read<{ code: string }>(
        "SELECT code FROM asset_type WHERE deleted_at IS NULL"
      )[0]?.code as string;
      save(world, "workorder.type", {
        code: "KONTROL",
        name: "Yıllık kontrol",
        flow: "field",
      });
      valueOf(
        world.call("core.settings.save", {
          key: "contract.visitWorkTypes",
          value: { [vehicleType]: "KONTROL" },
        })
      );
      // No frequency given: once a year from its start.
      const id = draft({
        objects: [objects[0]],
        frequency: undefined,
        startsOn: "2026-12-01",
      });
      expect(detail(id).scope[0]).toMatchObject({
        frequency: "yearly",
        workType: "Yıllık kontrol",
      });
      // A draft's fields change freely; a line added to it waits for it to come into force.
      valueOf(
        world.call("contract.save", {
          id,
          version: detail(id).version,
          account: customer.id,
          kind: "corporate",
          startsOn: "2026-12-01",
          endsOn: "2027-11-30",
          amount: 240_000,
          paymentTerms: "semiannual",
          increasePct2: 500,
          renewalTaskDays: 45,
        })
      );
      valueOf(
        world.call("contract.scope.add", {
          contract: id,
          object: objects[1],
          frequency: "yearly",
        })
      );
      expect(detail(id).visits).toEqual([]);
      expect(
        refusalOf(
          world.call("contract.scope.add", {
            contract: id,
            object: "0193a3c4-7e21-7a3b-9c4d-00000000a001",
            frequency: "yearly",
          })
        )
      ).toMatchObject({ code: "NOT_FOUND", reason: "objectNotFound" });
      // Another customer's object is never covered, neither added nor left behind by a change of
      // the customer.
      const stranger = save(world, "party.account", {
        name: "Burak Demir",
        kind: "individual",
      }).id;
      const theirs = save(world, "vehicle.profile", {
        plate: "34 BD 001",
        owner: stranger,
      }).object as string;
      const foreign = { code: "INVALID", reason: "contractObjectOwner" };
      expect(
        refusalOf(
          world.call("contract.scope.add", {
            contract: id,
            object: theirs,
            frequency: "yearly",
          })
        )
      ).toMatchObject(foreign);
      expect(
        refusalOf(
          world.call("contract.save", {
            account: customer.id,
            kind: "corporate",
            startsOn: "2026-12-01",
            endsOn: "2027-11-30",
            amount: 240_000,
            paymentTerms: "semiannual",
            objects: [theirs],
          })
        )
      ).toMatchObject(foreign);
      expect(
        refusalOf(
          world.call("contract.save", {
            id,
            version: detail(id).version,
            account: stranger,
            kind: "corporate",
            startsOn: "2026-12-01",
            endsOn: "2027-11-30",
            amount: 240_000,
            paymentTerms: "semiannual",
          })
        )
      ).toMatchObject(foreign);
      expect(detail(id).scope).toHaveLength(2);

      // Its visit work type gone from the list: the visit is planned without a work order.
      const kontrol = world
        .call<{ rows: Row[] }>("workorder.type:list", {
          limit: 100,
        })
        .rows.find((row) => row.code === "KONTROL") as Row;
      rowOf(
        world.call("workorder.type:remove", {
          id: kontrol.id,
          version: kontrol.version,
        })
      );
      activate(id);
      const planned = detail(id);
      expect(planned.scope[0]?.workType).toBe("KONTROL");
      expect(planned.visits[0]).toMatchObject({
        dueOn: "2026-12-01",
        workOrder: null,
      });

      // Renewed at a set fee and increase.
      valueOf(
        world.call("contract.renew", {
          id,
          endsOn: "2028-11-30",
          amount: 300_000,
          increasePct2: 0,
        })
      );
      expect(
        world.read<{ amount: number }>(
          "SELECT amount FROM billingschedule_schedule WHERE source_id = ?",
          id
        )
      ).toEqual([{ amount: 300_000 }]);
      // Ended on a given day.
      valueOf(
        world.call("contract.terminate", {
          id,
          version: detail(id).version,
          reason: "Müşteri taşındı",
          on: "2026-12-20",
        })
      );
      expect(detail(id).shown).toBe("terminated");
    },
    SLOW
  );

  it(
    "leaves a visit whose work order is at work when its line goes, and its completion changes nothing",
    () => {
      const id = draft({ objects: [objects[0]] });
      activate(id);
      const [first] = detail(id).visits;
      const order = first?.workOrder?.id as string;
      const read = (): Row =>
        world.call<{ row: Row }>("workorder.work-order:get", order).row;
      valueOf(
        world.call("workorder.transition", {
          id: order,
          version: read().version,
          transition: "start",
        })
      );
      const line = detail(id).scope[0] as Detail["scope"][number];
      valueOf(
        world.call("contract.scope.remove", {
          id: line.id,
          version: line.version,
        })
      );
      // The order at work stays; its visit is cancelled with the line.
      expect(read().status).toBe("in_progress");
      expect(detail(id).visits[0]?.status).toBe("cancelled");
      deliver(world, order);
      expect(detail(id).visits[0]?.status).toBe("cancelled");
    },
    SLOW
  );
});
