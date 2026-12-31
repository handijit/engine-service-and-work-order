import {
  createTestWorld,
  readPastReports,
} from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { orderAndReceive, partCard, partLine, step } from "../support/parts";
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

const DAY = "2026-12-31";
const LATER = "2027-01-02";
/** What the sample and the day itself told. */
const TOLD = { from: "2026-01-01", to: DAY };

type Shop = {
  world: TestWorld;
  go: (day: string, time?: string) => void;
  account: string;
  type: string;
  usta: string;
  resource: string;
  part: string;
};

/** The sample workshop on the last day of the year, with an usta on a salary and a stocked part. */
const shop = (options: object = {}): Shop => {
  let now = Date.parse(`${DAY}T08:00:00.000Z`);
  const world = createTestWorld({ now: () => now, ...options });
  valueOf(world.call("sample.load"));
  const type = save(world, "workorder.type", { code: "ONR9", name: "Onarım" });
  const account = save(world, "party.account", {
    name: "Ayşe Yılmaz",
    kind: "individual",
  });
  const usta = valueOf<{ id: string }>(
    world.call("personnel.staff.create", {
      name: "Hasan Usta",
      hiredOn: "2026-12-01",
      salary: 3_000_000,
      isPlanned: true,
    })
  ).id;
  const { id: resource } = world.read<{ id: string }>(
    "SELECT id FROM scheduling_resource WHERE subject_id = ?",
    usta
  )[0] as { id: string };
  const part = partCard(world, "P-900").id;
  return {
    world,
    go: (day, time = "09:00") => {
      now = Date.parse(`${day}T${time}:00.000Z`);
    },
    account: account.id,
    type: type.id,
    usta,
    resource,
    part,
  };
};

/** A job of the shop: its labour is the usta's, and it is on the usta's plan. */
const job = (
  { world, account, type, usta, resource }: Shop,
  day: string,
  hour: string,
  object?: string
): string => {
  const { id } = save(world, "workorder.work-order", {
    type,
    account,
    ...(object === undefined ? {} : { object }),
  });
  setLabour(world, id, {
    unitPrice: 10_000_000,
    employee: usta,
    workDone: "Onarım",
  });
  valueOf(
    world.call("planning.assign", {
      workOrder: id,
      resources: [resource],
      startsAt: `${day}T${hour}`,
      durationMin: 60,
      override: "Test",
    })
  );
  return id;
};
const sumOf = (rows: Record<string, unknown>[], key: string): number =>
  rows.reduce((sum, row) => sum + Number(row[key]), 0);
const on = (day: string) => ({ from: day, to: day });
/** A report's own rows of a period, ungrouped. */
const reportRows = (
  world: TestWorld,
  code: string,
  period: { from: string; to: string }
): Record<string, unknown>[] =>
  valueOf<{ rows: { values: Record<string, unknown> }[] }>(
    world.call("dashboard.report.page", {
      id: `service.${code.toLowerCase()}`,
      request: { filters: { period }, grouping: null, limit: 2000 },
    })
  ).rows.map(({ values }) => values);

describe("a day already told", () => {
  it(
    "says the same in every registered report after whatever comes later",
    () => {
      const set = shop({
        sector: {
          settings: { "safekeeping.kind": "tire_set" },
          reports: [
            {
              module: "workorder",
              no: "R90",
              title: "Sektörün raporu",
              description: "Biten işler.",
              keywords: "sektör",
              source: () => ({
                sql: "SELECT f.id AS id, f.day AS day, f.net AS net FROM service_job_finish f WHERE f.deleted_at IS NULL",
              }),
              rowKey: "id",
              columns: [
                { key: "day", label: "Gün", kind: "date" },
                { key: "net", label: "Matrah", kind: "money", currency: "TRY" },
              ],
              filters: [
                {
                  key: "period",
                  label: "Gün",
                  type: "dateRange",
                  column: "day",
                },
              ],
            },
          ],
        },
      });
      const { world, go, account, type, usta, resource, part } = set;
      try {
        // The day: jobs done with an invoice and a payment, jobs in hand, one out at a repairer's.
        const vehicle = save(world, "vehicle.profile", {
          plate: "34 GG 100",
          owner: account,
        }).object as string;
        const reopened = job(set, DAY, "09:00");
        const again = job(set, DAY, "10:00", vehicle);
        const invoiced = job(set, DAY, "11:00");
        const dropped = job(set, DAY, "12:00");
        const moved = job(set, DAY, "13:00");
        const out = job(set, DAY, "14:00");
        const waits = job(set, DAY, "15:00");
        partLine(world, waits, part, 10_000);
        partLine(world, again, part, 10_000);
        const [invoice] = [reopened, again, invoiced].map(
          (id) =>
            deliver(world, id, {
              invoice: true,
              payment: { amount: 100_000, method: "cash" },
            }).invoices[0] as string
        );
        const vendor = save(world, "party.account", {
          name: "Merkez Elektronik",
          kind: "supplier",
        });
        valueOf(
          world.call("workorder.external.send", {
            workOrder: out,
            vendor: vendor.id,
            destination: "Merkez",
          })
        );
        // A job the brand pays, a serial on the shelf, and a quote given.
        const brand = save(world, "catalog.brand", { name: "Baymak" });
        const covered = job(set, DAY, "17:00");
        const cover = (id: string | null): unknown =>
          valueOf(
            world.call("warranty.coverage.set", {
              workOrder: covered,
              version: rowOf(world.call("workorder.work-order:get", covered))
                .version,
              brand: id,
            })
          );
        cover(brand.id);
        deliver(world, covered);
        const serialPart = partCard(world, "P-901", { tracking: "serial" }).id;
        orderAndReceive(
          world,
          [{ product: serialPart, supplier: vendor.id, quantity: 10_000 }],
          ["SN-1"]
        );
        const quote = valueOf<{ id: string; version: number }>(
          world.call("sales.quote.create", { account, subject: "Bakım" })
        );
        const quoteVersion = (): number =>
          valueOf<{ version: number }>(
            world.call("sales.quote.get", { id: quote.id })
          ).version;
        valueOf(
          world.call("sales.quote.line.save", {
            id: quote.id,
            version: quoteVersion(),
            option: "s1",
            kind: "labour",
            quantity: 10_000,
            description: "Bakım",
            unitPrice: 5_000_000,
          })
        );
        valueOf(
          world.call("sales.quote.give", {
            id: quote.id,
            version: quoteVersion(),
          })
        );
        // The shelf is counted: one correction stays, one is taken back later.
        const count = (counted: number): string =>
          valueOf<{ movements: string[] }>(
            world.call("parts.stock.count", {
              product: part,
              counted,
              seen: valueOf<{ stock: { onHand: number } }>(
                world.call("parts.part.view", { product: part })
              ).stock.onHand,
            })
          ).movements[0] as string;
        count(50_000);
        const miscounted = count(30_000);
        // The same fault again, on a car whose brakes are measured.
        const repeated = save(world, "workorder.work-order", {
          type,
          account,
          object: vehicle,
        });
        valueOf(
          world.call("workorder.repeat.link", {
            id: repeated.id,
            version: repeated.version,
            repeatOf: again,
          })
        );
        const form = valueOf<{ id: string; version: number }>(
          world.call("forms.template.fields.save", {
            code: "FREN",
            name: "Fren ölçümü",
            kind: "measurement",
            objectType: "vehicle",
            fields: [
              {
                code: "balata",
                label: "Balata",
                kind: "measurement",
                unit: "mm",
                lower: 30_000,
                upper: null,
              },
            ],
          })
        );
        valueOf(
          world.call("forms.template.publish", {
            id: form.id,
            version: form.version,
          })
        );
        valueOf(
          world.call("forms.measurement.save", {
            workOrder: repeated.id,
            template: form.id,
            values: { balata: 50_000 },
          })
        );
        const tyres = save(world, "safekeeping.item", {
          type: "tire_set",
          account,
          object: vehicle,
          size: "225/45 r17",
          brand: "Pirelli",
          season: "summer",
          tread_depth: 60_000,
          pieces: 4,
        });
        const appointment = save(world, "planning.appointment", {
          starts_at: `${DAY}T16:00`,
          ends_at: `${DAY}T17:00`,
          resources: [resource],
          account,
          title: "Randevu",
          override_reason: "Test",
        });
        valueOf(
          world.call("core.settings.save", {
            key: "maintenance.workTypes",
            value: ["ONR9"],
          })
        );
        const contract = valueOf<{ id: string }>(
          world.call("contract.save", {
            account,
            kind: "maintenance",
            startsOn: DAY,
            endsOn: "2027-12-30",
            amount: 100_000,
            paymentTerms: "monthly",
            objects: [vehicle],
            frequency: "monthly",
          })
        ).id;
        const contractVersion = (): number =>
          valueOf<{ version: number }>(
            world.call("contract.get", { id: contract })
          ).version;
        valueOf(
          world.call("contract.activate", {
            id: contract,
            version: contractVersion(),
          })
        );
        valueOf(world.call("contract.visits.generate", {}));
        valueOf(
          world.call("personnel.payment.record", {
            staff: usta,
            kind: "advance",
            amount: 50_000,
            date: DAY,
            method: "cash",
          })
        );
        valueOf(
          world.call("commission.period.compute", {
            startsOn: "2026-12-01",
            endsOn: DAY,
          })
        );

        go("2027-01-01");
        const told = readPastReports(world, TOLD);
        // Every report has something to keep.
        expect(
          Object.keys(told).filter((code) => told[code]?.length === 0)
        ).toEqual([]);

        go(LATER);
        // Every job of the past that ended is opened again; some end again.
        const ended = world.read<{ id: string }>(
          "SELECT id FROM workorder_work_order WHERE status IN ('completed', 'delivered', 'closed') AND deleted_at IS NULL"
        );
        expect(ended.length).toBeGreaterThan(20);
        for (const { id } of ended) step(world, id, "reopen", "Eksik kaldı");
        setLabour(world, reopened, { unitPrice: 12_000_000, employee: null });
        deliver(world, reopened);
        deliver(world, again);
        // Every invoice and every payment that can be is taken back.
        for (const { id } of world.read<{ id: string }>(
          `SELECT d.id AS id FROM commercialdocument_document d WHERE d.type = 'sales_invoice'
             AND d.status = 'final' AND NOT EXISTS (SELECT 1 FROM commercialdocument_event e
               WHERE e.document_id = d.id AND e.kind = 'cancelled')`
        ))
          valueOf(world.call("billing.invoice.cancel", { invoice: id }));
        // (while the till has the money to give back).
        const givenBack = world
          .read<{ id: string }>(
            `SELECT id FROM treasury_movement WHERE kind IN ('collection', 'down_payment')
             AND reversal_of IS NULL AND reversed_by IS NULL AND deleted_at IS NULL ORDER BY amount`
          )
          .filter(
            ({ id }) =>
              world.call<{ ok: boolean }>("billing.payment.cancel", {
                payment: id,
              }).ok
          );
        expect(givenBack.length).toBeGreaterThan(5);
        expect(invoice).toBeDefined();
        // Jobs in hand: cancelled, planned for another day, back from the repairer's.
        step(world, dropped, "cancel", "Vazgeçti");
        step(world, waits, "cancel", "Vazgeçti");
        valueOf(
          world.call("planning.assign", {
            workOrder: moved,
            resources: [resource],
            startsAt: `${LATER}T15:00`,
            durationMin: 120,
            override: "Test",
          })
        );
        valueOf(
          world.call("planning.appointment.cancel", {
            id: appointment.id,
            reason: "Gelemedi",
          })
        );
        const [away] = valueOf<{ rows: { id: string; version: number }[] }>(
          world.call("workorder.external.list", { tab: "sent", workOrder: out })
        ).rows as [{ id: string; version: number }];
        valueOf(
          world.call("workorder.external.return", {
            id: away.id,
            version: away.version,
          })
        );
        deliver(world, out);
        // New work, a new person and a new capacity.
        deliver(world, job(set, LATER, "09:00"), { invoice: true });
        save(world, "planning.resource", {
          id: resource,
          version: rowOf(world.call("planning.resource:get", resource)).version,
          daily_capacity_min: 240,
        });
        orderAndReceive(world, [
          { product: part, supplier: vendor.id, quantity: 20_000 },
        ]);
        // The contract ends early, the tyres go out, reminders are called.
        valueOf(
          world.call("contract.terminate", {
            id: contract,
            version: contractVersion(),
            reason: "Müşteri istedi",
          })
        );
        valueOf(
          world.call("safekeeping.release", {
            item: tyres.id,
            override: "Müşteri aldı",
          })
        );
        for (const { id, version } of world.read<{
          id: string;
          version: number;
        }>(
          "SELECT id, version FROM service_recall WHERE status = 'listed' AND deleted_at IS NULL"
        ))
          valueOf(world.call("recall.markInvited", { id, version }));
        // The shelf's last count was wrong, and it is counted again.
        valueOf(world.call("parts.stock.takeBack", { movement: miscounted }));
        count(70_000);
        // The brand does not pay after all, the serial goes back, and the quote is accepted.
        cover(null);
        deliver(world, covered);
        valueOf(
          world.call("parts.supplierReturn", {
            product: serialPart,
            serialNo: "SN-1",
            supplier: vendor.id,
            reason: "Arızalı geldi",
          })
        );
        valueOf(
          world.call("sales.quote.accept", {
            id: quote.id,
            version: quoteVersion(),
            type,
            deposit: { amount: 50_000, method: "cash" },
          })
        );
        // A return job.
        const back = job(set, LATER, "17:00", vehicle);
        valueOf(
          world.call("workorder.repeat.link", {
            id: back,
            version: rowOf(world.call("workorder.work-order:get", back))
              .version,
            repeatOf: again,
          })
        );
        deliver(world, back);
        // The usta's advance is taken back, the salary grows, and the usta leaves.
        for (const { id, version } of world.read<{
          id: string;
          version: number;
        }>(
          "SELECT id, version FROM employee_ledger_entry WHERE staff_id = ? AND kind = 'advance' AND deleted_at IS NULL",
          usta
        ))
          valueOf(world.call("personnel.entry.remove", { id, version }));
        valueOf(
          world.call("personnel.pay.set", {
            staff: usta,
            validFrom: "2027-01",
            amount: 4_000_000,
          })
        );
        save(world, "staff.employee", {
          id: usta,
          version: rowOf(world.call("staff.employee:get", usta)).version,
          active: false,
        });
        expect(readPastReports(world, TOLD)).toEqual(told);
        go("2027-02-15");
        valueOf(world.call("contract.renewal.scan"));
        expect(readPastReports(world, TOLD)).toEqual(told);
      } finally {
        world.close();
      }
    },
    SLOW * 3
  );
});

describe("a job opened again on a later day", () => {
  it.each([true, false])(
    "gives back what its invoice's lines said of the usta's work, to the kuruş (VAT in the price: %s)",
    (isVatIncluded) => {
      const set = shop();
      const { world, go } = set;
      try {
        const id = job(set, DAY, "09:00");
        setLabour(world, id, { unitPrice: 3_333_700 });
        for (const [quantity, unitPrice] of [
          [23_700, 1_234_500],
          [10_001, 777_700],
          [3_333, 9_999_900],
          [70_000, 100],
        ])
          valueOf(
            world.call("workorder.line.add", {
              workOrder: id,
              kind: "service",
              description: "Elle yazılan hizmet",
              quantity,
              unitPrice,
            })
          );
        deliver(world, id, { invoice: true, vatIncluded: isVatIncluded });
        const [paper] = world.read<{ base: number; lines: number }>(
          `SELECT SUM(l.base_amount) AS base, COUNT(*) AS lines
             FROM commercialdocument_line l JOIN commercialdocument_document d ON d.id = l.document_id
            WHERE d.origin_id = ? AND d.type = 'sales_invoice' AND l.deleted_at IS NULL`,
          id
        );
        expect(paper?.lines).toBe(5);
        const told = (day: string) =>
          reportRows(world, "R24", on(day))
            .filter(({ name }) => name === "Hasan Usta")
            .map(({ jobs, labour_net: net }) => [jobs, net]);
        expect(told(DAY)).toEqual([[1, paper?.base]]);
        go(LATER);
        step(world, id, "reopen", "Eksik kaldı");
        expect(told(DAY)).toEqual([[1, paper?.base]]);
        expect(told(LATER)).toEqual([[-1, -Number(paper?.base)]]);
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "goes back out on that day and comes in as it ends again, in the reports, the period's list and the prim",
    () => {
      const set = shop();
      const { world, go, usta, account } = set;
      try {
        const mine = <T extends Record<string, unknown>>(rows: T[]): T[] =>
          rows.filter(
            (row) => row.account === "Ayşe Yılmaz" || row.name === "Hasan Usta"
          );
        const id = job(set, DAY, "09:00");
        const same = job(set, DAY, "10:00");
        deliver(world, id, { invoice: true });
        // Ended, opened and ended again within a day: one end.
        deliver(world, same);
        step(world, same, "reopen", "Eksik");
        setLabour(world, same, { unitPrice: 20_000_000 });
        deliver(world, same);
        const net = (day: string, code: string): number =>
          sumOf(mine(reportRows(world, code, on(day))), "net");
        const told = net(DAY, "R16");
        expect(mine(reportRows(world, "R16", on(DAY)))).toHaveLength(2);
        expect(net(DAY, "R20")).toBe(told);
        const summary = (day: string) => reportRows(world, "R01", on(day))[0];
        const before = summary(DAY);

        const rule = save(world, "commission.rule", {
          name: "Yüzde on",
          method: "percent",
          rate: 1000,
        });
        expect(rule.id).toBeDefined();
        type Period = { id: string; version: number };
        const computed = (startsOn: string, endsOn: string): Period =>
          valueOf<{ period: Period }>(
            world.call("commission.period.compute", { startsOn, endsOn })
          ).period;
        const primOf = (period: string): number =>
          valueOf<{
            entries: { staffId: string; payableAmount: number }[];
          }>(world.call("commission.statement", { id: period })).entries.find(
            (entry) => entry.staffId === usta
          )?.payableAmount ?? 0;
        go(LATER);
        const december = computed("2026-12-01", DAY);
        expect(primOf(december.id)).toBe(25_000);
        valueOf(
          world.call("commission.period.approve", {
            id: december.id,
            version: december.version,
          })
        );

        step(world, id, "reopen", "Eksik kaldı");
        expect(net(DAY, "R16")).toBe(told);
        const [taken] = mine(reportRows(world, "R16", on(LATER)));
        expect(taken).toMatchObject({ count: -1 });
        expect(summary(DAY)).toEqual(before);
        expect(summary(LATER)).toMatchObject({ completed: -1, delivered: -1 });
        expect(summary(LATER)?.waiting).toBe(Number(before?.waiting) + 1);

        go("2027-01-05");
        setLabour(world, id, { unitPrice: 15_000_000 });
        deliver(world, id);
        expect(summary("2027-01-05")).toMatchObject({
          completed: 1,
          delivered: 1,
          waiting: before?.waiting,
        });
        expect(
          mine(reportRows(world, "R24", on(LATER))).map((row) => [
            row.jobs,
            row.labour_net,
          ])
        ).toEqual([[-1, -833_33]]);
        expect(
          mine(reportRows(world, "R24", on("2027-01-05"))).map((row) => [
            row.jobs,
            row.labour_net,
          ])
        ).toEqual([[1, 1_250_00]]);
        expect(
          mine(reportRows(world, "R05", on(LATER))).map((row) => row.completed)
        ).toEqual([-1]);
        // The payer's list of the period says it as well.
        const listed = valueOf<{ tables: { rows: unknown[] }[] }>(
          world.call("outputs.excel", {
            output: "period-report",
            record: account,
            params: { from: DAY, to: DAY },
          })
        );
        // The two jobs and their total.
        expect(listed.tables[0]?.rows).toHaveLength(3);
        // December paid a tenth of 833,33 and January takes that back, then pays one of 1.250.
        const january = computed("2027-01-01", "2027-01-31");
        expect(primOf(january.id)).toBe(-8_333 + 12_500);
        expect(
          valueOf<{
            entries: {
              staffId: string;
              workOrders: { workOrderId: string; amount: number }[];
            }[];
          }>(world.call("commission.month", { month: "2027-01" })).entries.find(
            (entry) => entry.staffId === usta
          )?.workOrders
        ).toEqual([
          expect.objectContaining({ workOrderId: id, amount: -8_333 }),
          expect.objectContaining({ workOrderId: id, amount: 12_500 }),
        ]);
      } finally {
        world.close();
      }
    },
    SLOW
  );
});

describe("an invoice cancelled on a later day", () => {
  it(
    "stays on its own day and goes out on the day it is cancelled; a proforma is no turnover",
    () => {
      const set = shop();
      const { world, go } = set;
      try {
        const id = job(set, DAY, "09:00");
        valueOf(
          world.call("billing.proforma.fromWorkOrder", { workOrder: id })
        );
        const turnover = (day: string): number =>
          sumOf(
            reportRows(world, "R33", on(day)).filter(
              (row) => row.account === "Ayşe Yılmaz"
            ),
            "net"
          );
        expect(turnover(DAY)).toBe(0);
        const { invoices } = deliver(world, id, { invoice: true });
        const told = turnover(DAY);
        expect(told).toBeGreaterThan(0);
        go(LATER);
        valueOf(world.call("billing.invoice.cancel", { invoice: invoices[0] }));
        expect(turnover(DAY)).toBe(told);
        expect(turnover(LATER)).toBe(-told);
        // Issued and cancelled on one day: on neither side.
        const other = job(set, LATER, "09:00");
        const [same] = deliver(world, other, { invoice: true }).invoices;
        valueOf(world.call("billing.invoice.cancel", { invoice: same }));
        expect(turnover(LATER)).toBe(-told);
      } finally {
        world.close();
      }
    },
    SLOW
  );
});

describe("who and what the past knows", () => {
  it(
    "is not deleted: the usta, their place in the plan and a job of an earlier day",
    () => {
      const set = shop();
      const { world, go, usta, resource } = set;
      try {
        const id = job(set, DAY, "09:00");
        const remove = (channel: string, record: string) => {
          const { version } = rowOf(world.call(`${channel}:get`, record));
          return world.call(`${channel}:remove`, { id: record, version });
        };
        const refused = remove("staff.employee", usta);
        expect(refusalOf(refused).reason).toBe("staffInUse");
        expect((refused as { message: string }).message).toContain(
          "“Ayrıldı” yapın"
        );
        expect(refusalOf(remove("planning.resource", resource)).reason).toBe(
          "resourceInUse"
        );
        // Somebody without a salary, a payment or a job is deleted.
        const mistaken = save(world, "staff.employee", {
          name: "Yanlış Kayıt",
        });
        valueOf(remove("staff.employee", mistaken.id));
        // A job of today can go; the next day it stays, cancelled at most.
        const today = save(world, "workorder.work-order", {
          type: set.type,
          account: set.account,
        }).id;
        go(LATER);
        const kept = refusalOf(remove("workorder.work-order", today));
        expect(kept.reason).toBe("workOrderPastDay");
        step(world, id, "cancel", "Vazgeçti");
        expect(refusalOf(remove("workorder.work-order", id)).reason).toBe(
          "workOrderPastDay"
        );
      } finally {
        world.close();
      }
    },
    SLOW
  );
});

describe("what changes on a later day", () => {
  it(
    "leaves a past job's own day, a past plan and the capacity of the days before",
    () => {
      const set = shop();
      const { world, go, account, type, usta, resource } = set;
      try {
        // Entered today for two days ago; its price is set right two days on.
        const { workOrder: past } = valueOf<{ workOrder: { id: string } }>(
          world.call("intake.finish", {
            object: save(world, "vehicle.profile", {
              plate: "34 GG 101",
              owner: account,
            }).object,
            type,
            receivedOn: "2026-12-28",
            deliveredOn: "2026-12-29",
          })
        );
        setLabour(world, past.id, { unitPrice: 10_000_000, employee: usta });
        deliver(world, past.id);
        const planned = job(set, DAY, "09:00");
        const net = (day: string): number =>
          sumOf(
            reportRows(world, "R16", on(day)).filter(
              (row) => row.account === "Ayşe Yılmaz"
            ),
            "net"
          );
        const load = (day: string): unknown =>
          reportRows(world, "R05", on(day)).find(
            (row) => row.name === "Hasan Usta"
          );
        const told = net("2026-12-29");
        expect(told).toBeGreaterThan(0);
        const loaded = load(DAY);
        go(LATER);
        step(world, past.id, "reopen");
        setLabour(world, past.id, { unitPrice: 12_000_000 });
        deliver(world, past.id);
        expect(net("2026-12-29")).toBe(told);
        expect(net(LATER)).toBe(Math.round(told / 5));

        const capacity = (minutes: number): void => {
          save(world, "planning.resource", {
            id: resource,
            version: rowOf(world.call("planning.resource:get", resource))
              .version,
            daily_capacity_min: minutes,
          });
        };
        capacity(240);
        capacity(120);
        // Planned again for the same hour of the past day: nothing of it moved.
        valueOf(
          world.call("planning.assign", {
            workOrder: planned,
            resources: [resource],
            startsAt: `${DAY}T10:00`,
            durationMin: 60,
            override: "Test",
            accept: ["past_day"],
          })
        );
        expect(load(DAY)).toEqual(loaded);
        expect(load(LATER)).toMatchObject({ capacity_min: 120 });
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "takes back a job completed before its ends were kept, with nothing it was not told",
    () => {
      const set = shop();
      const { world, go } = set;
      try {
        const id = job(set, DAY, "09:00");
        deliver(world, id);
        // As the schema's step 4 wrote a job of an older file that was completed, not delivered.
        const db = writer(world);
        db.prepare(
          "UPDATE service_job_finish SET cost = NULL, delivered_on = NULL WHERE work_order_id = ?"
        ).run(id);
        db.close();
        const mine = (day: string) =>
          reportRows(world, "R16", on(day)).filter(
            (row) => row.account === "Ayşe Yılmaz"
          );
        const [told] = mine(DAY);
        expect(told?.net).toBeGreaterThan(0);
        go(LATER);
        step(world, id, "reopen", "Eksik kaldı");
        expect(mine(DAY)).toEqual([told]);
        expect(mine(LATER)).toMatchObject([
          { count: -1, net: -Number(told?.net) },
        ]);
        // The computer's clock is set back: the job still does not end before it came.
        const late = job(set, LATER, "10:00");
        go("2027-01-01");
        deliver(world, late);
        expect(
          world.read(
            "SELECT day, delivered_on FROM service_job_finish WHERE work_order_id = ?",
            late
          )
        ).toEqual([{ day: LATER, delivered_on: LATER }]);
      } finally {
        world.close();
      }
    },
    SLOW
  );
});

describe("the guard itself", () => {
  it(
    "leaves out a report without a period, and says a refusal and a report longer than a page",
    () => {
      const column = { key: "n", label: "Sıra", kind: "integer" as const };
      const report = (no: string, sql: string, filters: object[]) => ({
        module: "workorder" as const,
        no,
        title: no,
        description: no,
        keywords: "",
        source: () => ({ sql }),
        rowKey: "id",
        columns: [column],
        filters,
      });
      const guarded = (rows: number): TestWorld =>
        createTestWorld({
          sector: {
            reports: [
              report("R91", "SELECT 1 AS id, 1 AS n", []),
              report(
                "R92",
                `WITH RECURSIVE c(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM c WHERE n < ${String(rows)})
                 SELECT n AS id, n, '${DAY}' AS day FROM c`,
                [
                  {
                    key: "period",
                    label: "Gün",
                    type: "dateRange",
                    column: "day",
                  },
                ]
              ),
            ] as never,
          },
        });
      const short = guarded(2);
      try {
        const told = readPastReports(short, on(DAY));
        expect(told.R91).toBeUndefined();
        expect(told.R92).toHaveLength(2);
        expect(() =>
          readPastReports(
            { ...short, call: () => ({ ok: false, message: "Yok." }) } as never,
            on(DAY)
          )
        ).toThrow("dashboard.report.list: Yok.");
      } finally {
        short.close();
      }
      const long = guarded(2001);
      try {
        expect(() => readPastReports(long, on(DAY))).toThrow("R92: more rows");
      } finally {
        long.close();
      }
    },
    SLOW
  );
});
