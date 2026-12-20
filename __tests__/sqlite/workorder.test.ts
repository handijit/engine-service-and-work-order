import { mergePermissions } from "@handijitcom/access";
import { builtinRoleId, createAccessStore } from "@handijitcom/access/sqlite";
import { createDataContext } from "@handijitcom/data/sqlite";
import { createDynamicFormService } from "@handijitcom/domain-dynamic-form/sqlite";
import { createStockService } from "@handijitcom/domain-stock/sqlite";
import { WORK_ORDER_PERMISSIONS } from "@handijitcom/domain-work-order";
import { SERVICE_PERMISSIONS } from "@handijitcom/engine-service-and-work-order";
import { WORKFLOW_PERMISSIONS } from "@handijitcom/workflow";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  refusalOf,
  reportPage,
  rowOf,
  save,
  SLOW,
  valueOf,
  writer,
} from "../support/world";
import type { Row } from "../support/world";

let world: TestWorld;
beforeEach(() => {
  world = createTestWorld({
    now: () => Date.parse("2026-11-12T09:00:00.000Z"),
  });
});
afterEach(() => {
  world.close();
});

type Page = { rows: Row[]; total: number };
type Line = Row & {
  approvalStatus: string;
  deferredOutcome: string | null;
  stock: { toOrder: boolean } | null;
};

/** An account, a type with the sample stage set and an open work order of them. */
const openOrder = (): { account: Row; type: Row; order: Row } => {
  const account = save(world, "party.account", {
    name: "Ayşe Yılmaz",
    kind: "individual",
  });
  const type = save(world, "workorder.type", {
    code: "ONARIM",
    name: "Onarım",
    stage_set: "standart",
  });
  const order = save(world, "workorder.work-order", {
    type: type.id,
    account: account.id,
  });
  return { account, type, order };
};
const addLine = (order: string, line: object = {}): string =>
  valueOf<string>(
    world.call("workorder.line.add", {
      workOrder: order,
      kind: "labour",
      description: "Teşhis",
      quantity: 10_000,
      unitPrice: 1_000_000,
      vatRate: 2000,
      ...line,
    })
  );
const linesOf = (order: string): Line[] =>
  valueOf<{ lines: Line[] }>(
    world.call("workorder.line.list", { workOrder: order })
  ).lines;
const move = (order: string, transition: string, reason?: string) =>
  world.call("workorder.transition", {
    id: order,
    version: rowOf(world.call("workorder.work-order:get", order)).version,
    transition,
    ...(reason === undefined ? {} : { reason }),
  });

describe("workorder: types and orders as records", () => {
  it(
    "keeps a type's flow, stage set and form; lists, finds and removes types",
    () => {
      expect(
        refusalOf(
          world.call("workorder.type:save", { code: "X", name: "Stage'siz" })
        ).fields
      ).toEqual(["stage_set"]);
      const field = save(world, "workorder.type", {
        code: "SAHA",
        name: "Saha bakımı",
        flow: "field",
        stage_set: "standart",
        default_duration_min: 90,
        coverage_required: true,
      });
      expect(field).toMatchObject({
        flow: "field",
        default_duration_min: 90,
        coverage_required: true,
        form_template: null,
      });
      const workshop = save(world, "workorder.type", {
        code: "ATOLYE",
        name: "Atölye işi",
        stage_set: "standart",
      });
      const renamed = save(world, "workorder.type", {
        id: workshop.id,
        version: workshop.version,
        name: "Atölye onarımı",
      });
      expect(renamed).toMatchObject({
        name: "Atölye onarımı",
        flow: "workshop",
      });
      expect(
        world
          .call<Page>("workorder.type:list", { filters: { flow: ["field"] } })
          .rows.map((row) => row.id)
      ).toEqual([field.id]);
      expect(
        world.call<Page>("workorder.type:list", { search: "atölye" }).total
      ).toBe(1);
      rowOf(
        world.call("workorder.type:remove", {
          id: renamed.id,
          version: renamed.version,
        })
      );
      expect(world.call<Page>("workorder.type:list", {}).total).toBe(1);
      expect(refusalOf(world.call("workorder.type:get", renamed.id)).code).toBe(
        "NOT_FOUND"
      );
    },
    SLOW
  );

  it(
    "opens an order with its coverage, changes it, lists it by its filters and removes it",
    () => {
      const { account, type, order } = openOrder();
      const insurer = save(world, "party.account", {
        name: "Güven Sigorta",
        kind: "insurance",
      });
      expect(
        refusalOf(world.call("workorder.work-order:save", { type: type.id }))
          .fields
      ).toEqual(["account"]);
      const changed = save(world, "workorder.work-order", {
        id: order.id,
        version: order.version,
        complaint: "Motor arıza lambası",
        complaint_category: "motor",
        finding: "Sensör",
        work_done: "Sensör değişti",
        coverage_type: "insurance",
        payer: insurer.id,
        deductible: 50_000,
      });
      expect(changed).toMatchObject({
        complaint: "Motor arıza lambası",
        coverage_type: "insurance",
        payer: insurer.id,
        deductible: 50_000,
        cap_amount: null,
      });
      const again = save(world, "workorder.work-order", {
        id: changed.id,
        version: changed.version,
        finding: "Sensör ve kablo",
      });
      expect(again.coverage_type).toBe("insurance");
      const other = save(world, "workorder.type", {
        code: "DIGER",
        name: "Diğer",
        stage_set: "standart",
      });
      expect(
        refusalOf(
          world.call("workorder.work-order:save", {
            id: again.id,
            version: again.version,
            type: other.id,
          })
        )
      ).toMatchObject({ code: "INVALID", reason: "typeFixed" });
      const second = save(world, "workorder.work-order", {
        type: other.id,
        account: account.id,
        complaint: "Lastik",
      });
      expect(
        world
          .call<Page>("workorder.work-order:list", {
            filters: { type: [other.id] },
          })
          .rows.map((row) => row.id)
      ).toEqual([second.id]);
      expect(
        world
          .call<Page>("workorder.work-order:list", {
            sort: { field: "code", direction: "asc" },
          })
          .rows.map((row) => row.code)
      ).toEqual(["IE000001", "IE000002"]);
      expect(
        world
          .call<Page>("workorder.work-order:list", {
            sort: { field: "status", direction: "desc" },
            search: "motor",
            filters: { status: ["open"], account: [account.id] },
          })
          .rows.map((row) => row.id)
      ).toEqual([order.id]);
      rowOf(
        world.call("workorder.work-order:remove", {
          id: second.id,
          version: second.version,
        })
      );
      expect(
        refusalOf(world.call("workorder.work-order:get", second.id)).code
      ).toBe("NOT_FOUND");
      expect(world.call<Page>("workorder.work-order:list", {}).total).toBe(1);
    },
    SLOW
  );
});

describe("workorder: lines and the flow", () => {
  it(
    "takes a card's defaults, refuses a line without its description or price, changes and removes lines",
    () => {
      const { order } = openOrder();
      const card = save(world, "catalog.product", {
        code: "ISC",
        name: "İşçilik",
        kind: "service",
        unit: "adet",
        sale_price: 5_000_000,
        vat_rate: 1000,
      });
      const free = save(world, "catalog.product", {
        code: "HED",
        name: "Hediye",
        kind: "service",
        unit: "adet",
      });
      const fromCard = addLine(order.id, {
        description: undefined,
        unitPrice: undefined,
        vatRate: undefined,
        product: card.id,
      });
      expect(linesOf(order.id)[0]).toMatchObject({
        id: fromCard,
        description: "İşçilik",
        unitPrice: 5_000_000,
        vatRate: 1000,
        itemType: "product.variant",
        // A labour line is counted in hours: GİB's HUR (engine document section 3.4).
        unitCode: "HUR",
      });
      expect(
        refusalOf(
          world.call("workorder.line.add", {
            workOrder: order.id,
            kind: "labour",
            product: free.id,
            quantity: 10_000,
          })
        )
      ).toMatchObject({ code: "INVALID", fields: ["unitPrice"] });
      expect(
        refusalOf(
          world.call("workorder.line.add", {
            workOrder: order.id,
            kind: "labour",
            description: " ",
            quantity: 10_000,
          })
        )
      ).toMatchObject({ code: "INVALID", fields: ["description"] });
      expect(
        refusalOf(
          world.call("workorder.line.add", {
            workOrder: order.id,
            kind: "labour",
            description: "Teşhis",
            quantity: 10_000,
          })
        )
      ).toMatchObject({ fields: ["unitPrice", "vatRate"] });
      expect(
        refusalOf(
          world.call("workorder.line.add", {
            workOrder: order.id,
            kind: "labour",
            quantity: 10_000,
          })
        ).fields
      ).toEqual(["description"]);
      expect(
        refusalOf(
          world.call("workorder.line.add", {
            workOrder: order.id,
            kind: "labour",
            product: "01a26e49-0000-7000-8000-000000000000",
            quantity: 10_000,
          })
        )
      ).toMatchObject({ code: "NOT_FOUND", reason: "productNotFound" });
      const line = addLine(order.id, {
        employee: null,
        warehouse: null,
        note: "Hızlı",
      });
      expect(
        refusalOf(
          world.call("workorder.line.update", {
            id: line,
            version: 1,
            description: "",
          })
        ).fields
      ).toEqual(["description"]);
      expect(
        valueOf(
          world.call("workorder.line.update", {
            id: line,
            version: 1,
            quantity: 20_000,
          })
        )
      ).toBe(2);
      valueOf(
        world.call("workorder.line.update", {
          id: line,
          version: 2,
          description: "Ayrıntılı teşhis",
          product: card.id,
        })
      );
      expect(linesOf(order.id)[1]).toMatchObject({
        description: "Ayrıntılı teşhis",
        unitPrice: 5_000_000,
        quantity: 20_000,
      });
      expect(
        valueOf(
          world.call("workorder.line.remove", { id: fromCard, version: 1 })
        )
      ).toEqual({ along: 0 });
      expect(linesOf(order.id)).toHaveLength(1);
      expect(
        refusalOf(
          world.call("workorder.line.list", {
            workOrder: "01a26e49-0000-7000-8000-000000000000",
          })
        )
      ).toMatchObject({ code: "NOT_FOUND", reason: "workOrderNotFound" });
    },
    SLOW
  );

  it(
    "blocks a completion while a line waits or the form is empty; reopens with a reason",
    () => {
      const { order, type } = openOrder();
      const waiting = addLine(order.id, { approvalStatus: "pending" });
      valueOf(move(order.id, "start"));
      expect(refusalOf(move(order.id, "complete"))).toMatchObject({
        code: "BLOCKED",
      });
      valueOf(
        world.call("workorder.line.setApproval", {
          lines: [{ id: waiting, version: 1 }],
          status: "approved",
        })
      );
      // The intake form of the order (forms): its required field holds the completion.
      const db = writer(world);
      const forms = createDynamicFormService(createDataContext(db));
      const template = forms.templates.save({
        id: null,
        code: "KABUL",
        name: "Kabul",
        fields: [
          { kind: "number", code: "km", label: "Kilometre", required: true },
        ],
      });
      db.close();
      valueOf(
        world.call("forms.template.publish", {
          id: template.id,
          version: rowOf(world.call("forms.template:get", template.id)).version,
          effectiveFrom: "2026-11-01",
        })
      );
      valueOf(
        world.call("forms.response.start", {
          template: template.id,
          owner: { type: "workorder.work_order", id: order.id },
        })
      );
      const blocked = refusalOf(move(order.id, "complete"));
      expect(blocked.code).toBe("BLOCKED");
      expect(JSON.stringify(world.reply("workorder.transition", {}))).toContain(
        "INVALID"
      );
      expect(type.form_template).toBeNull();
    },
    SLOW
  );

  it(
    "defers, moves and gives up lines; finds a repeat; confirms a return job; opens a free revisit",
    () => {
      const { order, account, type } = openOrder();
      const deferred = addLine(order.id, { description: "Fren diski" });
      valueOf(
        world.call("workorder.line.defer", {
          id: deferred,
          version: 1,
          urgency: "soon",
          until: "2026-12-01",
        })
      );
      const later = addLine(order.id, { description: "Silecek" });
      valueOf(
        world.call("workorder.line.setApproval", {
          lines: [{ id: later, version: 1 }],
          status: "deferred",
          deferUrgency: "watch",
          deferUntil: "2027-01-01",
        })
      );
      const open = valueOf<{ rows: Line[]; total: number }>(
        world.call("workorder.deferred.list", { account: account.id })
      );
      expect(open.total).toBe(2);
      expect(
        valueOf<{ total: number }>(
          world.call("workorder.deferred.list", {
            account: account.id,
            urgency: ["watch"],
          })
        ).total
      ).toBe(1);
      // The plan's start and end on the company's wall clock (engine-kit's `wall-time`).
      const planned = rowOf(world.call("workorder.work-order:get", order.id));
      expect(
        rowOf(
          world.call("workorder.work-order:save", {
            id: order.id,
            version: planned.version,
            planned_start: "2026-12-14T09:00",
            planned_end: "2026-12-14T11:30",
          })
        )
      ).toMatchObject({
        planned_start: "2026-12-14T09:00",
        planned_end: "2026-12-14T11:30",
      });
      expect(
        valueOf<{ total: number }>(
          world.call("workorder.deferred.list", {
            object: "01a26e49-0000-7000-8000-000000000000",
            dueBy: "2026-12-31",
            outcome: "all",
          })
        ).total
      ).toBe(0);
      valueOf(
        world.call("workorder.deferred.abandon", {
          id: later,
          version: 2,
          abandon: true,
        })
      );
      valueOf(
        world.call("workorder.deferred.abandon", {
          id: later,
          version: 3,
          abandon: false,
        })
      );
      const next = save(world, "workorder.work-order", {
        type: type.id,
        account: account.id,
      });
      const moved = valueOf<string[]>(
        world.call("workorder.deferred.move", {
          lines: [{ id: deferred, version: 2 }],
          to: next.id,
        })
      );
      expect(linesOf(next.id).map((line) => line.id)).toEqual(moved);
      // A line that is not there is said so, before anything moves or goes.
      const gone = "01a26e49-0000-7000-8000-000000000000";
      for (const answer of [
        world.call("workorder.deferred.move", {
          lines: [{ id: gone, version: 1 }],
          to: next.id,
        }),
        world.call("workorder.line.remove", { id: gone, version: 1 }),
      ])
        expect(refusalOf(answer)).toMatchObject({
          code: "NOT_FOUND",
          reason: "lineNotFound",
        });
      // R09: the disc moved to the next order is recovered; the wiper still waits.
      const deferredReport = reportPage(world, "R09");
      expect(
        deferredReport.rows
          .map((row) => [
            row.values.description,
            row.values.outcome_label,
            row.values.urgency,
            row.values.moved_to,
            row.values.net,
            row.values.recovered,
          ])
          .sort()
      ).toEqual([
        [
          "Fren diski",
          "İş emrine taşındı",
          "Yakında",
          next.code,
          10_000,
          10_000,
        ],
        ["Silecek", "Bekliyor", "İzlenecek", "", 10_000, 0],
      ]);
      expect(deferredReport.totals).toMatchObject({
        recovered: { value: 10_000 },
      });
      expect(
        valueOf<unknown[]>(world.call("workorder.repeat.find", { id: next.id }))
      ).toEqual([]);
      const linked = valueOf<number>(
        world.call("workorder.repeat.link", {
          id: next.id,
          version: rowOf(world.call("workorder.work-order:get", next.id))
            .version,
          repeatOf: null,
        })
      );
      const confirmed = valueOf<number>(
        world.call("workorder.returnJob.confirm", {
          id: next.id,
          version: linked,
          returnJob: false,
        })
      );
      expect(confirmed).toBe(linked);
      valueOf(move(order.id, "start"));
      valueOf(move(order.id, "complete"));
      const revisit = valueOf<string>(
        world.call("workorder.freeRevisit.create", {
          source: order.id,
          note: "Ses devam ediyor",
        })
      );
      expect(
        rowOf(world.call("workorder.work-order:get", revisit))
      ).toMatchObject({ coverage_type: "free_revisit" });
      const coverage = valueOf<string>(
        world.call("workorder.coverage.save", {
          workOrder: next.id,
          version: 1,
          type: "fleet",
          payer: account.id,
          cap: 100_000,
          deductible: null,
        })
      );
      expect(coverage).toHaveLength(36);
      expect(
        rowOf(world.call("workorder.work-order:get", next.id))
      ).toMatchObject({ coverage_type: "fleet", cap_amount: 100_000 });
      valueOf(
        world.call("workorder.coverage.save", {
          workOrder: next.id,
          version: 2,
          type: "paid",
        })
      );
    },
    SLOW
  );

  it(
    "keeps the timeline and the profitability; a part from stock leaves it below zero",
    () => {
      const { order } = openOrder();
      const part = save(world, "catalog.product", {
        code: "YF",
        name: "Yağ filtresi",
        kind: "stock",
        unit: "adet",
        sale_price: 450_000,
        purchase_price: 300_000,
        vat_rate: 2000,
      });
      const db = writer(world);
      const warehouse = createStockService(
        createDataContext(db)
      ).warehouses.save({ id: null, code: "MRK", name: "Merkez" });
      db.close();
      addLine(order.id, {
        kind: "part",
        description: undefined,
        unitPrice: undefined,
        vatRate: undefined,
        product: part.id,
        warehouse,
      });
      // Reservation rule R2: nothing to reserve, so the line is to be ordered.
      expect(linesOf(order.id)[0]?.stock).toMatchObject({ toOrder: true });
      // Started short of the part, the order stays at work and only says so (ux/oto-servis.md
      // 1.7); the user puts it into "Parça bekliyor" and takes it out by hand; it
      // completes below zero and says so (engine document section 3.4).
      const started = valueOf<{
        status: string;
        warnings: { reason: string }[];
      }>(move(order.id, "start"));
      expect(started.status).toBe("in_progress");
      expect(started.warnings.map((warning) => warning.reason)).toEqual([
        "awaitingParts",
      ]);
      expect(
        valueOf<{ status: string }>(move(order.id, "await_parts")).status
      ).toBe("awaiting_parts");
      valueOf(move(order.id, "resume"));
      expect(
        valueOf<{ warnings: { reason: string }[] }>(
          move(order.id, "complete")
        ).warnings.map((warning) => warning.reason)
      ).toEqual(["negativeStock"]);
      expect(
        world.read(
          "SELECT direction, quantity FROM stock_movement WHERE source_id = ?",
          order.id
        )
      ).toEqual([{ direction: -1, quantity: 10_000 }]);
      expect(world.read("SELECT quantity FROM stock_balance")).toEqual([
        { quantity: -10_000 },
      ]);
      const timeline = valueOf<{
        openedAt: string;
        startedAt: string | null;
        completedAt: string | null;
        setOutAt: string | null;
        history: { transition: string | null }[];
      }>(world.call("workorder.timeline", { id: order.id }));
      expect(timeline.setOutAt).toBeNull();
      expect(timeline.completedAt).not.toBeNull();
      expect(timeline.history.map((row) => row.transition)).toEqual([
        null,
        "start",
        "await_parts",
        "resume",
        "complete",
      ]);
      // Reopening needs a reason; with users off anyone may.
      expect(refusalOf(move(order.id, "reopen")).code).toBe("INVALID");
      valueOf(move(order.id, "reopen", "Eksik iş"));
      expect(
        valueOf<{ workOrderId: string; net: number }[]>(
          world.call("workorder.profitability", { workOrders: [order.id] })
        )
      ).toMatchObject([{ workOrderId: order.id, net: 4_500 }]);
      expect(
        refusalOf(
          world.call("workorder.timeline", {
            id: "01a26e49-0000-7000-8000-000000000000",
          })
        ).code
      ).toBe("NOT_FOUND");
    },
    SLOW
  );

  it(
    "lets only a user with `workorder.reopen` open a completed order again",
    () => {
      const { order } = openOrder();
      valueOf(move(order.id, "start"));
      valueOf(move(order.id, "complete"));
      const db = writer(world);
      const access = createAccessStore(createDataContext(db), {
        permissions: mergePermissions(
          SERVICE_PERMISSIONS,
          WORKFLOW_PERMISSIONS,
          WORK_ORDER_PERMISSIONS
        ),
      });
      access.roles.ensureBuiltins();
      const user = (code: string, roleId: string): string =>
        access.users.save({
          name: code,
          code,
          roleId,
          secretKind: "pin",
          secret: "4826",
        }).id;
      // The first user is an administrator with a password (access).
      const admin = access.users.save({
        name: "Yönetici",
        code: "ADM",
        roleId: builtinRoleId("admin"),
        secretKind: "password",
        secret: "Servis-Parola-2026",
      }).id;
      const manager = user(
        "MDR",
        access.roles.save({ name: "Müdür", permissions: ["workorder.reopen"] })
          .id
      );
      const technician = user(
        "TKN",
        access.roles.save({ name: "Teknisyen", permissions: [] }).id
      );
      db.close();
      const reopen = (actor: string | null) =>
        world.call(
          "workorder.transition",
          {
            id: order.id,
            version: rowOf(world.call("workorder.work-order:get", order.id))
              .version,
            transition: "reopen",
            reason: "Eksik iş",
          },
          actor
        );
      expect(refusalOf(reopen(technician)).code).toBe("BLOCKED");
      expect(refusalOf(reopen(null)).code).toBe("BLOCKED");
      for (const actor of [manager, admin]) {
        valueOf(reopen(actor));
        valueOf(move(order.id, "complete"));
      }
    },
    SLOW
  );

  it("numbers a sector's work orders with its own prefix", () => {
    const own = createTestWorld({ sector: { workOrderPrefix: "SF" } });
    try {
      const type = own.call<{ row: { id: string } }>("workorder.type:save", {
        code: "ATOLYE",
        name: "Atölye onarımı",
        stage_set: "standart",
      }).row;
      const account = own.call<{ row: { id: string } }>("party.account:save", {
        name: "Ayşe Yılmaz",
        kind: "individual",
      }).row;
      const order = own.call<{ row: { code: string } }>(
        "workorder.work-order:save",
        { type: type.id, account: account.id, complaint: "Açılmıyor" }
      ).row;
      expect(order.code).toBe("SF000001");
    } finally {
      own.close();
    }
  });
});
