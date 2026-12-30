import { createDataContext, initCompany } from "@handijitcom/data/sqlite";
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

type Job = {
  workOrder: { id: string; version: number; code: string; status: string };
  technician: { id: string; name: string } | null;
  startsAt: string;
  customer: { id: string; name: string; phone: string | null };
  address: string;
  device: { id: string; label: string; serial: string } | null;
  complaint: string;
  workDone: string;
  collected: number;
};
type Day = { jobs: Job[]; technicians: { id: string; name: string }[] };
type Printed = { html: string; missing: string[] };

let world: TestWorld;
beforeEach(() => {
  world = createTestWorld({
    now: () => Date.parse("2026-12-18T07:00:00.000Z"),
    sector: { settings: { "workorder.installationTypes": ["KURULUM"] } },
  });
});
afterEach(() => {
  world.close();
});

/** The company, two technicians, a field and an installation type, a customer with an address. */
const setUp = () => {
  const db = writer(world);
  initCompany(createDataContext(db), {
    id: "01a26e49-1111-7000-8000-000000000000",
    name: "Örnek Teknik Servis",
  });
  db.close();
  const technician = (name: string) =>
    save(world, "planning.resource", {
      name,
      employee: save(world, "staff.employee", { name: `${name} Usta` }).id,
    });
  const cemal = technician("Cemal");
  const riza = technician("Rıza");
  const field = save(world, "workorder.type", {
    code: "SAHA",
    name: "Saha onarımı",
    flow: "field",
  });
  const installation = save(world, "workorder.type", {
    code: "KURULUM",
    name: "Kurulum",
    flow: "field",
  });
  const workshop = save(world, "workorder.type", {
    code: "ATOLYE",
    name: "Atölye onarımı",
  });
  const customer = save(world, "party.account", {
    name: "Ayşe Yılmaz",
    kind: "individual",
    phone: "0532 111 22 33",
  });
  const home = save(world, "party.location", {
    account: customer.id,
    label: "Ev",
    kind: "home",
    address: "Moda Cad. 10",
    city: "İstanbul",
    district: "Kadıköy",
  });
  const device = save(world, "asset.object", {
    type: save(world, "asset.type", { code: "BZD", name: "Buzdolabı" }).id,
    code: "SN-77",
    name: "Arçelik 570505",
    owner: customer.id,
  });
  return { cemal, riza, field, installation, workshop, customer, home, device };
};

const job = (
  input: Record<string, unknown>,
  plan?: { resource: string; startsAt: string }
): string => {
  const order = save(world, "workorder.work-order", input).id;
  if (plan !== undefined)
    valueOf(
      world.call("planning.assign", {
        workOrder: order,
        resources: [plan.resource],
        startsAt: plan.startsAt,
        durationMin: 60,
      })
    );
  return order;
};
const day = (resource?: string, on = "2026-12-19"): Day =>
  valueOf<Day>(
    world.call("field.day", {
      day: on,
      ...(resource === undefined ? {} : { resource }),
    })
  );

// Section 5.2 field: Gün planı's day, the field return, the papers of the road.
describe("the field module", () => {
  it(
    "lists a day's field jobs in their order with the technician, the address and the device",
    () => {
      const s = setUp();
      // A finished job on the same device earlier: the form's previous intervention.
      const earlier = job({
        type: s.workshop.id,
        account: s.customer.id,
        object: s.device.id,
        complaint: "Kapı contası",
      });
      deliver(world, earlier);
      const second = job(
        {
          type: s.field.id,
          account: s.customer.id,
          object: s.device.id,
          location: s.home.id,
          complaint: "Soğutmuyor",
        },
        { resource: s.cemal.id, startsAt: "2026-12-19T13:00" }
      );
      // A call's own address when the job has no location.
      const call = valueOf<{ id: string }>(
        world.call("request.create", {
          name: "Ali Şahin",
          phone: "0533 222 33 44",
          address: "Bağdat Cad. 5, Kadıköy",
          description: "Bulaşık makinesi su almıyor",
        })
      ).id;
      const first = valueOf<{ workOrder: { id: string } }>(
        world.call("request.convert", {
          id: call,
          version: valueOf<{ version: number }>(
            world.call("request.get", { id: call })
          ).version,
          type: s.field.id,
          plan: {
            resource: s.cemal.id,
            startsAt: "2026-12-19T09:00",
            durationMin: 60,
          },
        })
      ).workOrder.id;
      // Another technician's job, a workshop job and another day's are not Cemal's day.
      job(
        { type: s.field.id, account: s.customer.id, complaint: "Fırın" },
        { resource: s.riza.id, startsAt: "2026-12-19T10:00" }
      );
      const workshopJob = job(
        { type: s.workshop.id, account: s.customer.id, complaint: "TV" },
        { resource: s.cemal.id, startsAt: "2026-12-19T11:00" }
      );
      // A customer's appointment at the workshop, and two jobs not on the plan yet.
      save(world, "planning.appointment", {
        starts_at: "2026-12-19T17:00",
        ends_at: "2026-12-19T18:00",
        resources: [s.riza.id],
        account: s.customer.id,
        title: "Randevu",
      });
      const unplannedField = job({
        type: s.field.id,
        account: s.customer.id,
        complaint: "Havuzda",
      });
      const unplannedWorkshop = job({
        type: s.workshop.id,
        account: s.customer.id,
        complaint: "Havuzda atölye",
      });
      // A job that is over has nothing left to plan: no pool.
      const doneField = job({
        type: s.field.id,
        account: s.customer.id,
        complaint: "Bitti",
      });
      deliver(world, doneField);
      type Board = {
        items: { workOrder: string | null }[];
        pool: { id: string }[];
      };
      const board = (flow?: string): Board =>
        valueOf<Board>(
          world.call("planning.board", {
            from: "2026-12-19",
            to: "2026-12-19",
            ...(flow === undefined ? {} : { flow }),
          })
        );
      const fieldBoard = board("field");
      expect(fieldBoard.items.map((item) => item.workOrder)).not.toContain(
        workshopJob
      );
      expect(fieldBoard.items.map((item) => item.workOrder)).not.toContain(
        null
      );
      expect(fieldBoard.pool.map((card) => card.id)).toEqual([unplannedField]);
      const workshopBoard = board("workshop");
      expect(workshopBoard.items.map((item) => item.workOrder)).toEqual(
        expect.arrayContaining([workshopJob, null])
      );
      expect(workshopBoard.pool.map((card) => card.id)).toContain(
        unplannedWorkshop
      );
      expect(workshopBoard.pool.map((card) => card.id)).not.toContain(
        unplannedField
      );
      expect(board().items.length).toBe(
        fieldBoard.items.length + workshopBoard.items.length
      );
      job(
        { type: s.field.id, account: s.customer.id, complaint: "Ertesi gün" },
        { resource: s.cemal.id, startsAt: "2026-12-20T09:00" }
      );

      const cemal = day(s.cemal.id);
      expect(cemal.jobs.map((each) => each.workOrder.id)).toEqual([
        first,
        second,
      ]);
      expect(cemal.jobs[0]).toMatchObject({
        technician: { id: s.cemal.id, name: "Cemal" },
        startsAt: "2026-12-19T09:00",
        customer: { name: "Ali Şahin", phone: "+905332223344" },
        address: "Bağdat Cad. 5, Kadıköy",
        device: null,
      });
      expect(cemal.jobs[1]).toMatchObject({
        address: "Moda Cad. 10, Kadıköy/İstanbul",
        device: { id: s.device.id, label: "Arçelik 570505", serial: "SN-77" },
      });
      expect(day().jobs).toHaveLength(3);
      expect(day().technicians.map((each) => each.name)).toEqual([
        "Cemal",
        "Rıza",
      ]);

      const form = valueOf<Printed>(
        world.call("outputs.render", { output: "field-form", record: second })
      );
      expect(form.html).toContain("SAHA FORMU");
      expect(form.html).toContain("Moda Cad. 10, Kadıköy/İstanbul");
      expect(form.html).toContain("Kapı contası");
      // The technician's own paper: not signed.
      expect(form.html).not.toContain("hd-signs");
      const list = valueOf<Printed>(
        world.call("outputs.render", {
          output: "day-list",
          record: s.cemal.id,
          params: { day: "2026-12-19" },
        })
      );
      expect(list.html).toContain("GÜNLÜK İŞ LİSTESİ");
      expect(list.html).toContain("Bulaşık makinesi su almıyor");
      expect(
        refusalOf(
          world.call("outputs.render", {
            output: "day-list",
            record: "00000000-0000-7000-8000-000000000999",
            params: { day: "2026-12-19" },
          })
        ).code
      ).toBe("NOT_FOUND");
      // A customer with no address of the job: the customer's first one.
      const bare = job(
        { type: s.field.id, account: s.customer.id, complaint: "Adres" },
        { resource: s.riza.id, startsAt: "2026-12-19T15:00" }
      );
      expect(
        day(s.riza.id).jobs.find((each) => each.workOrder.id === bare)?.address
      ).toBe("Moda Cad. 10, Kadıköy/İstanbul");
      const other = save(world, "party.account", {
        name: "Adressiz",
        kind: "individual",
      });
      const nowhere = job(
        { type: s.field.id, account: other.id, complaint: "Adres yok" },
        { resource: s.riza.id, startsAt: "2026-12-19T16:00" }
      );
      expect(
        day(s.riza.id).jobs.find((each) => each.workOrder.id === nowhere)
          ?.address
      ).toBe("");
    },
    SLOW
  );

  it(
    "writes a field return: done, waiting for a part, left for another day; with the payment",
    () => {
      const s = setUp();
      const plan = (at: string) => ({ resource: s.cemal.id, startsAt: at });
      const done = job(
        { type: s.field.id, account: s.customer.id, complaint: "A" },
        plan("2026-12-19T09:00")
      );
      const parts = job(
        { type: s.field.id, account: s.customer.id, complaint: "B" },
        plan("2026-12-19T10:00")
      );
      const skipped = job(
        { type: s.field.id, account: s.customer.id, complaint: "C" },
        plan("2026-12-19T11:00")
      );
      const blocked = job(
        { type: s.field.id, account: s.customer.id, complaint: "D" },
        plan("2026-12-19T12:00")
      );
      const waits = job(
        { type: s.field.id, account: s.customer.id, complaint: "E" },
        plan("2026-12-19T13:00")
      );
      // Cancelled at the counter meanwhile: its return is refused.
      valueOf(
        world.call("workorder.transition", {
          id: blocked,
          version: rowOf(world.call("workorder.work-order:get", blocked))
            .version,
          transition: "cancel",
          reason: "Müşteri vazgeçti",
        })
      );
      const results = valueOf<
        { workOrder: string; ok: boolean; message: string }[]
      >(
        world.call("field.return.save", {
          rows: [
            {
              workOrder: done,
              outcome: "done",
              workDone: "Termostat değişti",
              collected: 150_000,
              method: "cash",
            },
            {
              workOrder: parts,
              outcome: "parts",
              collected: 20_000,
              method: "cash",
            },
            { workOrder: skipped, outcome: "skip" },
            { workOrder: waits, outcome: "parts" },
            { workOrder: blocked, outcome: "done", workDone: "Yapıldı" },
          ],
        })
      );
      expect(results.map((each) => [each.workOrder, each.ok])).toEqual([
        [done, true],
        [parts, true],
        [skipped, true],
        [waits, true],
        [blocked, false],
      ]);
      expect(results[4]?.message).not.toBe("");
      const status = (order: string) =>
        rowOf(world.call("workorder.work-order:get", order)) as unknown as {
          status: string;
          work_done: string;
        };
      expect(status(done)).toMatchObject({
        status: "closed",
        work_done: "Termostat değişti",
      });
      expect(status(parts).status).toBe("awaiting_parts");
      expect(status(skipped).status).toBe("open");
      // What was done and taken is read back on the day it was done (here the day before its plan).
      const written = day(s.cemal.id, "2026-12-18").jobs;
      expect(written.find((each) => each.workOrder.id === done)).toMatchObject({
        workDone: "Termostat değişti",
        collected: 150_000,
      });
      // Nobody priced it: it costs what was taken, and the customer owes nothing.
      expect(
        valueOf<{ amount: { gross: number } }>(
          world.call("workorder.line.list", { workOrder: done })
        ).amount.gross
      ).toBe(150_000);
      // The one not done is on the next day's plan at its own hour, and says why.
      expect(
        day(s.cemal.id).jobs.map((each) => each.workOrder.id)
      ).not.toContain(skipped);
      expect(
        world.read(
          `SELECT starts_at, ends_at FROM scheduling_plan WHERE owner_id = '${skipped}'`
        )
      ).toEqual([
        { starts_at: "2026-12-20T11:00", ends_at: "2026-12-20T12:00" },
      ]);
      expect(status(skipped)).toMatchObject({
        note: "19.12.2026: iş yapılamadı, 20.12.2026 gününe alındı.",
      });
      // A field job is told from its opening to its end, its start left out.
      const { history } = valueOf<{ history: { transition: string | null }[] }>(
        world.call("workorder.timeline", { id: done })
      );
      expect(history.map((row) => row.transition)).not.toContain("start");
      // The refused job is as it was: its words undone with it.
      expect(status(blocked).status).toBe("cancelled");
      expect(status(blocked).work_done ?? "").toBe("");
      // The cash went in for the customer.
      expect(
        world.read<{ n: number }>(
          "SELECT COUNT(*) AS n FROM treasury_movement WHERE amount IN (150000, 20000)"
        )[0]
      ).toEqual({ n: 2 });
      // An installation job prints its report; another does not count as one.
      const installation = job(
        {
          type: s.installation.id,
          account: s.customer.id,
          object: s.device.id,
          complaint: "Kurulum",
        },
        plan("2026-12-19T14:00")
      );
      expect(
        valueOf(world.call("field.papers", { workOrder: installation }))
      ).toEqual({ fieldForm: true, installationReport: true });
      // It opens by itself as the job ends; another field job ends without it.
      const ended = (order: string): string[] => {
        const { version } = valueOf<{ version: number }>(
          world.call("workorder.delivery", { workOrder: order })
        );
        return valueOf<{ prints: { output: string; record: string }[] }>(
          world.call("workorder.deliver", { workOrder: order, version })
        ).prints.map((print) => print.output);
      };
      const asked = { account: s.customer.id, complaint: "Soğutmuyor" };
      expect(ended(job({ ...asked, type: s.installation.id }))).toEqual([
        "installation-report",
      ]);
      expect(ended(job({ ...asked, type: s.field.id }))).toEqual([]);
      expect(valueOf(world.call("field.papers", { workOrder: done }))).toEqual({
        fieldForm: true,
        installationReport: false,
      });
      expect(
        valueOf(
          world.call("field.papers", {
            workOrder: job({
              type: s.workshop.id,
              account: s.customer.id,
              complaint: "Atölye",
            }),
          })
        )
      ).toEqual({ fieldForm: false, installationReport: false });
      expect(
        refusalOf(
          world.call("field.papers", {
            workOrder: "00000000-0000-7000-8000-000000000999",
          })
        ).code
      ).toBe("NOT_FOUND");
      valueOf(
        world.call("field.return.save", {
          rows: [
            {
              workOrder: installation,
              outcome: "done",
              workDone: "Kuruldu",
            },
          ],
        })
      );
      const report = valueOf<Printed>(
        world.call("outputs.render", {
          output: "installation-report",
          record: installation,
        })
      );
      expect(report.html).toContain("KURULUM TUTANAĞI");
      expect(report.html).toContain("SN-77");
      expect(report.html).toContain("Kuruldu");
      // A job that is gone is said in its row; the others are written.
      expect(
        valueOf(
          world.call("field.return.save", {
            rows: [
              {
                workOrder: "00000000-0000-7000-8000-000000000999",
                outcome: "done",
              },
            ],
          })
        )
      ).toEqual([
        {
          workOrder: "00000000-0000-7000-8000-000000000999",
          ok: false,
          message: expect.any(String),
        },
      ]);
    },
    SLOW
  );

  it(
    "prints an unplanned job's papers and writes back a job already in progress",
    () => {
      const s = setUp();
      // A device with no name of its own: its serial names it; its last job's work done.
      const bare = save(world, "asset.object", {
        type: save(world, "asset.type", { code: "TV", name: "Televizyon" }).id,
        code: "SN-88",
        owner: s.customer.id,
      });
      const earlier = job({
        type: s.workshop.id,
        account: s.customer.id,
        object: bare.id,
        complaint: "Ses yok",
      });
      setLabour(world, earlier, { workDone: "Hoparlör değişti" });
      deliver(world, earlier);
      const unplanned = job({
        type: s.installation.id,
        account: s.customer.id,
        object: bare.id,
        complaint: "Duvara montaj",
      });
      const form = valueOf<Printed>(
        world.call("outputs.render", {
          output: "field-form",
          record: unplanned,
        })
      );
      expect(form.html).toContain("SN-88");
      expect(form.html).toContain("Hoparlör değişti");
      // Not done yet: the report says today as its day.
      const report = valueOf<Printed>(
        world.call("outputs.render", {
          output: "installation-report",
          record: unplanned,
        })
      );
      expect(report.html).toContain("18.12.2026");
      // A job without a device: no previous intervention.
      const deviceless = job({
        type: s.field.id,
        account: s.customer.id,
        complaint: "Kontrol",
      });
      expect(
        valueOf<Printed>(
          world.call("outputs.render", {
            output: "field-form",
            record: deviceless,
          })
        ).html
      ).toContain("Kayıtlı müdahale yok");
      expect(
        valueOf<Printed>(
          world.call("outputs.render", {
            output: "installation-report",
            record: deviceless,
          })
        ).html
      ).toContain("KURULUM TUTANAĞI");
      // A device with no finished job before: no previous intervention either.
      const fresh = job({
        type: s.field.id,
        account: s.customer.id,
        object: save(world, "asset.object", {
          type: s.device.type as string,
          code: "SN-99",
          owner: s.customer.id,
        }).id,
        complaint: "İlk iş",
      });
      expect(
        valueOf<Printed>(
          world.call("outputs.render", { output: "field-form", record: fresh })
        ).html
      ).toContain("Kayıtlı müdahale yok");
      // A call with no address: the customer's own.
      const call = valueOf<{ id: string }>(
        world.call("request.create", {
          account: s.customer.id,
          name: "Ayşe Yılmaz",
          description: "Fırın",
        })
      ).id;
      const fromCall = valueOf<{ workOrder: { id: string } }>(
        world.call("request.convert", {
          id: call,
          version: valueOf<{ version: number }>(
            world.call("request.get", { id: call })
          ).version,
          type: s.field.id,
          plan: {
            resource: s.riza.id,
            startsAt: "2026-12-19T08:00",
            durationMin: 60,
          },
        })
      ).workOrder.id;
      const riza = day(s.riza.id).jobs;
      expect(riza.find((each) => each.workOrder.id === fromCall)?.address).toBe(
        "Moda Cad. 10, Kadıköy/İstanbul"
      );
      // A job already started is completed without starting it again.
      valueOf(
        world.call("workorder.transition", {
          id: fromCall,
          version: rowOf(world.call("workorder.work-order:get", fromCall))
            .version,
          transition: "start",
        })
      );
      expect(
        valueOf<{ ok: boolean }[]>(
          world.call("field.return.save", {
            rows: [{ workOrder: fromCall, outcome: "done" }],
          })
        )
      ).toEqual([{ workOrder: fromCall, ok: true, message: "" }]);
      expect(
        rowOf(world.call("workorder.work-order:get", fromCall)).status
      ).toBe("closed");
    },
    SLOW
  );
});

describe("a field return's odd ends", () => {
  type Money = { amount: { gross: number }; lines: unknown[] };
  const back = (...rows: object[]) =>
    valueOf<{ ok: boolean; message: string }[]>(
      world.call("field.return.save", { rows })
    );
  const read = (order: string): Money =>
    valueOf<Money>(world.call("workorder.line.list", { workOrder: order }));

  it(
    "leaves one nobody planned waiting, and prices only what is paid for",
    () => {
      const s = setUp();
      const open = (input: object = {}): string =>
        job({ type: s.field.id, account: s.customer.id, ...input });
      const [waiting, free, priced, named] = [
        open(),
        open({ coverage_type: "warranty" }),
        open(),
        open(),
      ] as const;
      setLabour(world, priced, { unitPrice: 5_000_000 });
      // A line without a price: its labour is what was taken.
      valueOf(
        world.call("workorder.line.add", {
          workOrder: named,
          description: "Conta",
          quantity: 10_000,
          unitPrice: 0,
        })
      );
      const done = (workOrder: string) => ({
        workOrder,
        outcome: "done",
        workDone: "Yapıldı",
        collected: 50_000,
        method: "cash",
      });
      expect(
        back(
          { workOrder: waiting, outcome: "skip" },
          done(free),
          done(priced),
          done(named)
        )
      ).toMatchObject([{ ok: true }, { ok: true }, { ok: true }, { ok: true }]);
      expect(
        rowOf(world.call("workorder.work-order:get", waiting))
      ).toMatchObject({ status: "open" });
      expect(read(free).amount.gross).toBe(0);
      expect(read(priced).lines).toHaveLength(1);
      expect(read(named).lines).toHaveLength(2);
    },
    SLOW
  );

  it(
    "goes again the day after today when its own day is gone",
    () => {
      const s = setUp();
      const late = job(
        { type: s.field.id, account: s.customer.id },
        { resource: s.cemal.id, startsAt: "2026-12-18T09:00" }
      );
      const old = writer(world);
      old
        .prepare(
          `UPDATE scheduling_plan SET starts_at = '2026-12-15T09:00', ends_at = '2026-12-15T10:00'
            WHERE owner_id = ?`
        )
        .run(late);
      old.close();
      expect(back({ workOrder: late, outcome: "skip" })).toMatchObject([
        { ok: true },
      ]);
      expect(
        world.read(
          `SELECT starts_at FROM scheduling_plan WHERE owner_id = '${late}'`
        )
      ).toEqual([{ starts_at: "2026-12-19T09:00" }]);
    },
    SLOW
  );
});
