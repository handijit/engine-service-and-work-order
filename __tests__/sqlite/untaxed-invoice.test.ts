import type { UntaxedLines } from "@handijitcom/domain-commercial-document";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, expect, it } from "vitest";

import { orderSetup } from "../support/parts";
import {
  refusalOf,
  rowOf,
  save,
  setLabour,
  SLOW,
  valueOf,
  writer,
} from "../support/world";

// A line without VAT cannot be invoiced until it is said why (GİB's exemption code): the card says
// it, or the form asks once and the code goes with the delivery.

let world: TestWorld;
let type: string;
let account: string;
beforeEach(() => {
  world = createTestWorld();
  const setup = orderSetup(world);
  type = setup.type.id;
  account = setup.account.id;
});
afterEach(() => world.close());

/** A job with one part, at the card's own rate, and labour at the company's. */
const jobWith = (card: object, hasLabour = true): string => {
  const part = save(world, "catalog.product", {
    code: "P0",
    name: "Kitap",
    sale_price: 1_000_000,
    ...card,
  });
  const job = save(world, "workorder.work-order", { type, account }).id;
  valueOf(
    world.call("workorder.line.add", {
      workOrder: job,
      product: part.id,
      quantity: 10_000,
      unitPrice: 1_000_000,
      deductStock: false,
    })
  );
  if (hasLabour) setLabour(world, job, { unitPrice: 4_500_000 });
  return job;
};
const deliver = (workOrder: string, input: object): unknown => {
  const { version } = valueOf<{ version: number }>(
    world.call("workorder.delivery", { workOrder })
  );
  return world.call("workorder.deliver", { workOrder, version, ...input });
};
const untaxedOf = (workOrder: string): UntaxedLines =>
  valueOf(world.call("billing.invoice.untaxed", { workOrder }));
const statusOf = (job: string): unknown =>
  rowOf(world.call("workorder.work-order:get", job)).status;
/** The exemption codes on the job's invoices, line by line. */
const codesOf = (job: string): unknown[] => {
  const file = writer(world);
  const rows = file
    .prepare(
      `SELECT l.exemption_code AS code FROM commercialdocument_line l
        JOIN commercialdocument_document d ON d.id = l.document_id
       WHERE d.origin_id = ? AND d.type = 'sales_invoice' ORDER BY l.position`
    )
    .all(job);
  file.close();
  return rows.map((row) => row.code);
};

it(
  "refuses the delivery by its field, and nothing of it is written",
  () => {
    const job = jobWith({ vat_rate: 0 });
    expect(untaxedOf(job)).toMatchObject({ count: 1, unsaid: 1 });
    const before = statusOf(job);
    const refusal = refusalOf(deliver(job, { invoice: true }));
    expect(refusal.fields).toEqual(["exemption"]);
    expect(statusOf(job)).toBe(before);
    expect(codesOf(job)).toEqual([]);
  },
  SLOW
);

it(
  "issues with the code given, on the line without VAT alone",
  () => {
    const job = jobWith({ vat_rate: 0 });
    valueOf(deliver(job, { invoice: true, exemption: "350" }));
    expect(statusOf(job)).toBe("closed");
    expect(codesOf(job)).toEqual(["350", null]);
  },
  SLOW
);

it(
  "refuses a code that is none of GİB's",
  () => {
    const job = jobWith({ vat_rate: 0 });
    expect(
      refusalOf(deliver(job, { invoice: true, exemption: "999" })).fields
    ).toEqual(["exemption"]);
    expect(codesOf(job)).toEqual([]);
  },
  SLOW
);

it(
  "takes the card's own code and asks nothing",
  () => {
    const job = jobWith({ vat_rate: 0, exemption: "335" });
    expect(untaxedOf(job)).toMatchObject({ count: 1, unsaid: 0, code: "335" });
    valueOf(deliver(job, { invoice: true }));
    expect(codesOf(job)).toEqual(["335", null]);
  },
  SLOW
);

it(
  "asks once for every line of a company whose rate is 0 %",
  () => {
    valueOf(
      world.call("core.settings.save", { key: "company.vat_rate", value: 0 })
    );
    const job = jobWith({});
    expect(untaxedOf(job)).toMatchObject({ count: 2, unsaid: 2 });
    valueOf(deliver(job, {}));
    // Handed over without an invoice, issued later.
    refusalOf(world.call("billing.invoice.issueWorkOrder", { workOrder: job }));
    valueOf(
      world.call("billing.invoice.issueWorkOrder", {
        workOrder: job,
        exemption: "350",
      })
    );
    expect(codesOf(job)).toEqual(["350", "350"]);
  },
  SLOW
);

it(
  "asks nothing of a job with VAT",
  () => {
    const job = jobWith({ vat_rate: 2000 });
    expect(untaxedOf(job)).toMatchObject({ count: 0, unsaid: 0 });
    valueOf(deliver(job, { invoice: true }));
    expect(codesOf(job)).toEqual([null, null]);
  },
  SLOW
);

it(
  "asks for a line whose card was removed since",
  () => {
    const job = jobWith({ vat_rate: 0, exemption: "335" }, false);
    const file = writer(world);
    file.exec(
      "UPDATE product_variant SET deleted_at = '2026-12-01T00:00:00.000Z'"
    );
    file.close();
    expect(untaxedOf(job)).toMatchObject({ count: 1, unsaid: 1 });
  },
  SLOW
);

it(
  "keeps a card's code only while its own rate is 0 %",
  () => {
    const part = save(world, "catalog.product", {
      code: "P0",
      name: "Kitap",
      vat_rate: 0,
      exemption: "335",
    });
    const read = () => rowOf(world.call("catalog.product:get", part.id));
    expect(read().exemption).toBe("335");
    save(world, "catalog.product", {
      id: part.id,
      version: read().version as number,
      vat_rate: 2000,
    });
    expect(read().exemption).toBeNull();

    const service = valueOf<string>(
      world.call("catalog.service.save", {
        name: "Eğitim",
        price: 1_000_000,
        vatRate: 0,
        exemption: "350",
      })
    );
    const card = () =>
      valueOf<{ version: number; exemption: string | null }>(
        world.call("catalog.service.get", { id: service })
      );
    // A cell that writes its own value keeps the code.
    valueOf(
      world.call("catalog.service.save", {
        id: service,
        version: card().version,
        price: 2_000_000,
      })
    );
    expect(card().exemption).toBe("350");
    valueOf(
      world.call("catalog.service.save", {
        id: service,
        version: card().version,
        vatRate: null,
      })
    );
    expect(card().exemption).toBeNull();
  },
  SLOW
);
