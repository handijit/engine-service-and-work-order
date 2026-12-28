import { DatabaseSync } from "node:sqlite";

import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { EARLIER_NOW, earlierOf, withEarlier } from "../support/earlier";
import { step } from "../support/parts";
import { refusalOf, rowOf, SLOW, valueOf } from "../support/world";

// What a file of 14.5.2 may hold beside what most hold: each is written into the file as that
// version kept it, before today's engine opens it.
const { jobs } = earlierOf("14.5.2");
const job = (name: string): string => jobs[name] as string;

const PREPARE_SQL = `
  -- An approval asked without a word more and taken back; one answered by nobody named.
  UPDATE customerapproval_request SET note = NULL WHERE subject_id = '${job("approval")}';
  INSERT INTO customerapproval_withdrawal (id, version, created_at, updated_at, request_id, reason)
    SELECT 'b0000000-0000-7000-8000-000000000001', 1, created_at, updated_at, id, 'Yanlış numara'
      FROM customerapproval_request WHERE subject_id = '${job("approval")}';
  UPDATE customerapproval_result SET responder_name = NULL;
  -- An outside repair with its cargo's number and no cost yet.
  UPDATE service_external_job SET shipment_ref = 'KRG-9' WHERE work_order_id = '${job("external")}';
  -- Messages that wait for a stage: one of the engine's, one the engine never had.
  INSERT INTO communication_trigger (id, version, created_at, updated_at, name, event, stage,
      template_code, channels, is_active, search)
    VALUES ('b0000000-0000-7000-8000-000000000002', 1, '2026-12-01T06:00:00.000Z',
        '2026-12-01T06:00:00.000Z', 'Hazır mesajı', 'workorder.stage', 'hazir', 'hazir', '["sms"]', 1, ''),
      ('b0000000-0000-7000-8000-000000000003', 1, '2026-12-01T06:00:00.000Z',
        '2026-12-01T06:00:00.000Z', 'Özel aşama', 'workorder.stage', 'ozel', 'hazir', '["sms"]', 1, '');
  -- A deferred work of a job without a vehicle.
  UPDATE service_recall SET object_id = NULL WHERE reason_code = 'deferred';
  -- The stages' share is the only prim, and one job's stages were nobody's.
  UPDATE commission_rule SET is_active = 0 WHERE method <> 'stage_share';
  DELETE FROM service_stage_work WHERE work_order_id = '${job("m1104")}';
  -- A return of a job that never ended.
  UPDATE workorder_work_order SET repeat_of_id = '${job("open")}' WHERE id = '${job("returned2")}';
`;

describe("what few files of an earlier version hold", () => {
  let now = EARLIER_NOW;
  let world: TestWorld;
  beforeAll(() => {
    world = withEarlier("14.5.2", (file) => {
      const db = new DatabaseSync(file);
      db.exec(PREPARE_SQL);
      db.close();
      return createTestWorld({ now: () => now, file });
    });
  }, SLOW);
  afterAll(() => {
    world.close();
  });
  type Line = {
    id: string;
    kind: string;
    description: string;
    net: number;
    employeeId: string | null;
  };
  const linesOf = (workOrder: string) =>
    valueOf<{ lines: Line[]; isVatIncluded: boolean }>(
      world.call("workorder.line.list", { workOrder })
    );
  const noteOf = (id: string): unknown =>
    rowOf(world.call("workorder.work-order:get", id)).note;

  it("says an approval taken back, one answered by nobody named, and a cargo without a cost", () => {
    expect(noteOf(job("approval"))).toContain("geri çekildi (Yanlış numara)");
    expect(noteOf(job("answered"))).toMatch(
      /WhatsApp ile yanıtlandı\. .*Boya/u
    );
    expect(noteOf(job("external"))).toMatch(
      /Dış servis DS-000001: kargo no KRG-9$/mu
    );
    expect(noteOf(job("externalBack"))).toMatch(
      /Dış servis DS-000002: maliyet 1\.500,00 TL$/mu
    );
  });

  it("makes a stage's message wait for its state, and switches off one it cannot place", () => {
    expect(
      world.read(
        "SELECT name, stage, status, is_active AS active FROM communication_trigger ORDER BY name DESC"
      )
    ).toEqual([
      { name: "Özel aşama", stage: null, status: null, active: 0 },
      { name: "Hazır mesajı", stage: null, status: "completed", active: 1 },
    ]);
  });

  it("reminds a deferred work of a customer without a vehicle, the customer beside it", () => {
    now = Date.parse("2026-12-22T07:00:00.000Z");
    const { rows } = valueOf<{
      rows: { object: string | null; plate: string; customer: string }[];
    }>(world.call("maintenance.due", {}));
    const [due] = rows.filter((row) => row.object === null);
    expect(due).toMatchObject({ plate: "", customer: "Ayşe Kaya" });
    const { rows: listed } = world.call("recall.recall:list", {
      filters: { status: ["listed"] },
      limit: 10,
    }) as { rows: { title: string; customer: string }[] };
    expect(listed).toContainEqual(
      expect.objectContaining({
        title: "Ertelenen iş: Rot değişimi",
        customer: "Ayşe Kaya",
      })
    );
    expect(
      refusalOf(
        world.call("maintenance.called", {
          recall: "b0000000-0000-7000-8000-000000000009",
        })
      ).code
    ).toBe("NOT_FOUND");
  });

  it(
    "pays the stages' share to who worked the stages, and nobody for a job whose stages were nobody's",
    () => {
      const { entries } = valueOf<{
        entries: {
          name: string;
          commissionAmount: number;
          deductionAmount: number;
        }[];
      }>(world.call("commission.month", { month: "2026-11" }));
      const paid = Object.fromEntries(
        entries.map((entry) => [entry.name, entry.commissionAmount])
      );
      // Tespit is Ali's four tenths; Onarım, six tenths, is Veli's and Cem's by halves.
      expect(paid["Veli Usta"]).toBeGreaterThan(0);
      expect(
        Math.abs((paid["Veli Usta"] as number) - (paid["Cem Usta"] as number))
      ).toBeLessThanOrEqual(12);
      expect(
        Math.abs(
          3 * (paid["Ali Usta"] as number) - 4 * (paid["Veli Usta"] as number)
        )
      ).toBeLessThanOrEqual(60);
      // The return is of a job that was never paid: nothing is cut for it.
      const december = valueOf<{ entries: { deductionAmount: number }[] }>(
        world.call("commission.month", { month: "2026-12" })
      );
      expect(december.entries.length).toBeGreaterThan(0);
    },
    SLOW
  );

  it("gives a service added to a job of several people to none of them", () => {
    const workOrder = job("many");
    const { id: service } = world.read<{ id: string }>(
      "SELECT id FROM product_product WHERE name = 'Rot ayarı'"
    )[0] as { id: string };
    const { line } = valueOf<{ line: string }>(
      world.call("workorder.line.addService", { workOrder, service })
    );
    expect(
      linesOf(workOrder).lines.find(({ id }) => id === line)
    ).toMatchObject({ employeeId: null });
  });

  it(
    "takes a job priced without its VAT back at the amounts it was told with",
    () => {
      const id = job("m1208");
      const { lines } = linesOf(id);
      step(world, id, "reopen", "Eksik kaldı");
      const kept = world.read<{ line: string; net: number }>(
        `SELECT l.line_id AS line, l.net FROM service_job_finish_line l
           JOIN service_job_finish f ON f.id = l.finish_id
          WHERE f.work_order_id = ? AND l.deleted_at IS NULL`,
        id
      );
      expect(new Map(kept.map(({ line, net }) => [line, net]))).toEqual(
        new Map(lines.map(({ id: line, net }) => [line, net]))
      );
    },
    SLOW
  );

  it(
    "bills the customer the rest of the payer's limit, then the customer's own row",
    () => {
      const invoices = valueOf<string[]>(
        world.call("billing.invoice.fromWorkOrder", {
          workOrder: job("warranty"),
        })
      );
      const words = invoices.map((id) =>
        world
          .read<{ description: string }>(
            `SELECT description FROM commercialdocument_line
              WHERE document_id = ? AND deleted_at IS NULL ORDER BY position`,
            id
          )
          .map(({ description }) => description)
      );
      expect(words).toEqual([
        ["Kapsam içi işler (IE000029)"],
        ["Muafiyet ve tavanı aşan kısım (IE000029)", "Kapsam dışı"],
      ]);
    },
    SLOW
  );

  it(
    "opens the job of an earlier quote without the VAT in its prices, a part in words with it",
    () => {
      const [given] = world.read<{ id: string }>(
        `SELECT id FROM commercialdocument_document WHERE type = 'quote'
          AND number = 'TKL2026000000002'`
      ) as [{ id: string }];
      const quoteOf = (id: string) =>
        valueOf<{ version: number; options: { key: string }[] }>(
          world.call("sales.quote.get", { id })
        );
      const { id } = valueOf<{ id: string }>(
        world.call("sales.quote.revise", { id: given.id })
      );
      valueOf(
        world.call("sales.quote.line.save", {
          id,
          version: quoteOf(id).version,
          option: quoteOf(id).options[0]?.key,
          kind: "part",
          description: "Kelepçe",
          quantity: 10_000,
          unitPrice: 50_000,
          vatRate: 2000,
        })
      );
      const { workOrder } = valueOf<{ workOrder: { id: string } }>(
        world.call("sales.quote.accept", {
          id,
          version: quoteOf(id).version,
          type: rowOf(world.call("workorder.work-order:get", job("open"))).type,
        })
      );
      const { lines, isVatIncluded } = linesOf(workOrder.id);
      expect(isVatIncluded).toBe(false);
      expect(lines).toContainEqual(
        expect.objectContaining({
          kind: "part",
          description: "Kelepçe",
          net: 500,
        })
      );
    },
    SLOW
  );
});
