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
  deliver,
  refusalOf,
  rowOf,
  save,
  setLabour,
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
type Line = Row & { stock: { toOrder: boolean } | null };

const GONE = "01a26e49-0000-7000-8000-000000000000";

/** An account, a type and a work order under way, of them. */
const openOrder = (): { account: Row; type: Row; order: Row } => {
  const account = save(world, "party.account", {
    name: "Ayşe Yılmaz",
    kind: "individual",
  });
  const type = save(world, "workorder.type", {
    code: "ONARIM",
    name: "Onarım",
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
      description: "Fren balatası",
      quantity: 10_000,
      unitPrice: 1_000_000,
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
    "keeps a type's flow and form; lists, finds and removes types",
    () => {
      const field = save(world, "workorder.type", {
        code: "SAHA",
        name: "Saha bakımı",
        flow: "field",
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
      });
      // A type picked wrong at the intake is put right on the job.
      expect(
        save(world, "workorder.work-order", {
          id: again.id,
          version: again.version,
          type: other.id,
        }).type
      ).toBe(other.id);
      save(world, "workorder.work-order", {
        id: again.id,
        version: rowOf(world.call("workorder.work-order:get", again.id))
          .version,
        type: order.type,
      });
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
            filters: { status: ["in_progress"], account: [account.id] },
          })
          .rows.map((row) => row.id)
      ).toEqual([order.id]);
      const removal = () =>
        world.call("workorder.work-order:remove", {
          id: second.id,
          version: rowOf(world.call("workorder.work-order:get", second.id))
            .version,
        });
      // A job in work is cancelled before it goes.
      expect(refusalOf(removal()).code).toBe("WRONG_STATUS");
      valueOf(move(second.id, "cancel", "Yanlış açıldı"));
      rowOf(removal());
      expect(
        refusalOf(world.call("workorder.work-order:get", second.id)).code
      ).toBe("NOT_FOUND");
      expect(world.call<Page>("workorder.work-order:list", {}).total).toBe(1);
    },
    SLOW
  );
});

describe("workorder: parts, labour and the flow", () => {
  it(
    "takes a card's defaults, refuses a part without its name or price, changes and removes parts",
    () => {
      const { order } = openOrder();
      const card = save(world, "catalog.product", {
        code: "BLT",
        name: "Fren balatası",
        kind: "stock",
        unit: "adet",
        sale_price: 5_000_000,
        vat_rate: 1000,
      });
      const free = save(world, "catalog.product", {
        code: "HED",
        name: "Hediye",
        kind: "stock",
        unit: "adet",
      });
      const add = (input: object) =>
        world.call("workorder.line.add", {
          workOrder: order.id,
          quantity: 10_000,
          ...input,
        });
      const fromCard = valueOf<string>(add({ product: card.id }));
      expect(linesOf(order.id)[0]).toMatchObject({
        id: fromCard,
        kind: "part",
        description: "Fren balatası",
        unitPrice: 5_000_000,
        vatRate: 1000,
        itemType: "product.variant",
        productId: card.id,
        isSerial: false,
        unitCode: "C62",
      });
      expect(refusalOf(add({ product: free.id }))).toMatchObject({
        code: "INVALID",
        fields: ["unitPrice"],
      });
      expect(refusalOf(add({ description: " " }))).toMatchObject({
        code: "INVALID",
        fields: ["description"],
      });
      expect(refusalOf(add({ description: "Conta" })).fields).toEqual([
        "unitPrice",
      ]);
      expect(refusalOf(add({})).fields).toEqual(["description"]);
      expect(refusalOf(add({ product: GONE }))).toMatchObject({
        code: "NOT_FOUND",
        reason: "productNotFound",
      });
      const line = addLine(order.id, {
        description: "Conta",
        warehouse: null,
        note: "Hızlı",
      });
      const update = (version: number, change: object) =>
        world.call("workorder.line.update", { id: line, version, ...change });
      expect(refusalOf(update(1, { description: "" })).fields).toEqual([
        "description",
      ]);
      expect(valueOf(update(1, { quantity: 20_000 }))).toBe(2);
      // A written part becomes a card's, with its price and its rate; and is written again.
      valueOf(update(2, { product: card.id }));
      expect(linesOf(order.id)[1]).toMatchObject({
        description: "Fren balatası",
        unitPrice: 5_000_000,
        vatRate: 1000,
        quantity: 20_000,
        productId: card.id,
      });
      // The same card with another price keeps the line's rate.
      valueOf(update(3, { product: card.id, unitPrice: 4_000_000 }));
      expect(linesOf(order.id)[1]).toMatchObject({
        unitPrice: 4_000_000,
        vatRate: 1000,
      });
      valueOf(update(4, { product: null, description: "Kendi getirdiği" }));
      expect(linesOf(order.id)[1]).toMatchObject({
        description: "Kendi getirdiği",
        itemType: null,
        productId: null,
        vatRate: 2000,
        stock: null,
      });
      valueOf(
        world.call("workorder.line.remove", { id: fromCard, version: 1 })
      );
      expect(linesOf(order.id)).toHaveLength(1);
      expect(
        refusalOf(world.call("workorder.line.remove", { id: GONE, version: 1 }))
      ).toMatchObject({ code: "NOT_FOUND", reason: "lineNotFound" });
      expect(
        refusalOf(world.call("workorder.line.list", { workOrder: GONE }))
      ).toMatchObject({ code: "NOT_FOUND", reason: "workOrderNotFound" });
    },
    SLOW
  );

  it(
    "keeps one labour: its amount, its staff member and what was done; without them it has none",
    () => {
      const { order } = openOrder();
      const usta = save(world, "staff.employee", { name: "Hasan Usta" });
      const first = setLabour(world, order.id, {
        unitPrice: 5_000_000,
        workDone: "Balata değişti",
      });
      expect(setLabour(world, order.id, { employee: usta.id })).toBe(first);
      expect(linesOf(order.id)).toEqual([
        expect.objectContaining({
          kind: "labour",
          unitPrice: 5_000_000,
          quantity: 10_000,
          employeeId: usta.id,
          vatRate: 2000,
        }),
      ]);
      expect(
        rowOf(world.call("workorder.work-order:get", order.id))
      ).toMatchObject({ work_done: "Balata değişti", total: 50_000 });
      expect(
        setLabour(world, order.id, { unitPrice: 0, employee: null })
      ).toBeNull();
      expect(linesOf(order.id)).toEqual([]);
      expect(
        refusalOf(
          world.call("workorder.labour.save", { workOrder: GONE, unitPrice: 1 })
        ).code
      ).toBe("NOT_FOUND");
    },
    SLOW
  );

  it(
    "ends a job in one step; an empty required form holds it and leaves nothing written",
    () => {
      const { order } = openOrder();
      expect(order.status).toBe("in_progress");
      addLine(order.id);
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
      const { version } = rowOf(
        world.call("workorder.work-order:get", order.id)
      );
      const asked = {
        workOrder: order.id,
        version,
        payment: { amount: 1_000, method: "cash" },
        vatIncluded: false,
        invoice: true,
      };
      expect(refusalOf(world.call("workorder.deliver", asked)).code).toBe(
        "BLOCKED"
      );
      expect(
        rowOf(world.call("workorder.work-order:get", order.id))
      ).toMatchObject({ status: "in_progress", version, total: 10_000 });
      expect(world.call<Page>("billing.invoice:list", {}).total).toBe(0);
      expect(world.read("SELECT id FROM treasury_movement")).toEqual([]);
      // A window left open while the job changed is told so.
      expect(
        refusalOf(
          world.call("workorder.deliver", { ...asked, version: version + 1 })
        )
      ).toMatchObject({ code: "CONFLICT", reason: "workOrderChanged" });
      expect(JSON.stringify(world.reply("workorder.transition", {}))).toContain(
        "INVALID"
      );
    },
    SLOW
  );

  it(
    "plans a job, finds a repeat, confirms a return job, opens a free revisit and keeps a coverage",
    () => {
      const { order, account, type } = openOrder();
      // The plan's start and end on the company's wall clock (engine-kit's `wall-time`).
      const planned = rowOf(world.call("workorder.work-order:get", order.id));
      expect(
        save(world, "workorder.work-order", {
          id: order.id,
          version: planned.version,
          planned_start: "2026-12-14T09:00",
          planned_end: "2026-12-14T11:30",
        })
      ).toMatchObject({
        planned_start: "2026-12-14T09:00",
        planned_end: "2026-12-14T11:30",
      });
      const next = save(world, "workorder.work-order", {
        type: type.id,
        account: account.id,
      });
      const linked = valueOf<number>(
        world.call("workorder.repeat.link", {
          id: next.id,
          version: next.version,
          repeatOf: null,
        })
      );
      expect(
        valueOf<number>(
          world.call("workorder.returnJob.confirm", {
            id: next.id,
            version: linked,
            returnJob: false,
          })
        )
      ).toBe(linked);
      deliver(world, order.id);
      const revisit = valueOf<string>(
        world.call("workorder.freeRevisit.create", {
          source: order.id,
          note: "Ses devam ediyor",
        })
      );
      expect(
        rowOf(world.call("workorder.work-order:get", revisit))
      ).toMatchObject({ coverage_type: "free_revisit", status: "in_progress" });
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
    "marks a job that waits for a part; hands it over below zero and says so; tells its history",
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
        description: undefined,
        unitPrice: undefined,
        product: part.id,
        warehouse,
      });
      // Reservation rule R2: nothing to reserve, so the line is to be ordered.
      expect(linesOf(order.id)[0]?.stock).toMatchObject({ toOrder: true });
      const wait = (waiting: boolean) =>
        valueOf(
          world.call("workorder.partsWaiting.set", {
            workOrder: order.id,
            waiting,
          })
        );
      const isWaiting = () =>
        valueOf<{ isWaitingForParts: boolean }>(
          world.call("workorder.delivery", { workOrder: order.id })
        ).isWaitingForParts;
      wait(true);
      wait(true);
      expect(isWaiting()).toBe(true);
      wait(false);
      wait(false);
      expect(isWaiting()).toBe(false);
      wait(true);
      expect(deliver(world, order.id)).toMatchObject({
        status: "closed",
        warnings: [expect.stringContaining("Yağ filtresi")],
      });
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
        completedAt: string | null;
        history: { transition: string | null }[];
      }>(world.call("workorder.timeline", { id: order.id }));
      expect(timeline.completedAt).not.toBeNull();
      expect(timeline.history.map((row) => row.transition)).toEqual([
        "start",
        "await_parts",
        "resume",
        "await_parts",
        "resume",
        "deliver",
      ]);
      // Opened again without a word; with users off anyone may.
      valueOf(move(order.id, "reopen"));
      expect(
        valueOf<{ history: { transition: string; reason: string | null }[] }>(
          world.call("workorder.timeline", { id: order.id })
        ).history.at(-1)
      ).toMatchObject({ transition: "reopen", reason: null });
      expect(
        refusalOf(world.call("workorder.timeline", { id: GONE })).code
      ).toBe("NOT_FOUND");
    },
    SLOW
  );

  it(
    "lets only a user with `workorder.reopen` open a finished order again",
    () => {
      const { order } = openOrder();
      deliver(world, order.id);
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
        deliver(world, order.id);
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
      // Ctrl+K finds it by the sector's number, with its letters or without.
      for (const text of ["1", "000001", "sf 1"])
        expect(valueOf(own.call("shell.search", { text }))).toMatchObject([
          { kind: "work-order", title: "SF000001" },
        ]);
    } finally {
      own.close();
    }
  });
});
