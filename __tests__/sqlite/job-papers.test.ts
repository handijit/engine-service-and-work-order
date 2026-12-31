import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { orderSetup, partCard } from "../support/parts";
import {
  deliver,
  rowOf,
  save,
  setLabour,
  SLOW,
  valueOf,
  writer,
} from "../support/world";

let world: TestWorld;
beforeEach(() => {
  world = createTestWorld({
    now: () => Date.parse("2026-12-26T09:00:00.000Z"),
  });
});
afterEach(() => {
  world.close();
});

/** A job of one part (250), two services (1.200 and 300) and a typed labour (450): 2.200 TL. */
const openJob = (): string => {
  const { type, account } = orderSetup(world);
  const part = partCard(world, "BALATA");
  const job = save(world, "workorder.work-order", {
    type: type.id,
    account: account.id,
  }).id;
  valueOf(
    world.call("workorder.line.add", {
      workOrder: job,
      product: part.id,
      description: "Ön balata takımı",
      quantity: 10_000,
      unitPrice: 2_500_000,
      deductStock: false,
    })
  );
  for (const [name, price] of [
    ["Fren bakımı", 12_000_000],
    ["Rot ayarı", 3_000_000],
  ] as const)
    valueOf(
      world.call("workorder.line.addService", {
        workOrder: job,
        service: valueOf<string>(
          world.call("catalog.service.save", { name, price, vatRate: 2000 })
        ),
      })
    );
  setLabour(world, job, { unitPrice: 4_500_000 });
  return job;
};

/** What a printout says, its tags and its look taken out. */
const textOf = (output: string, record: string, more: object = {}): string =>
  valueOf<{ html: string }>(
    world.call("outputs.render", { output, record, ...more })
  )
    .html.replace(/<style[\s\S]*?<\/style>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|\s+/g, " ");

const NAMES = ["Ön balata takımı", "Fren bakımı", "Rot ayarı", "İşçilik"];
/** What each row comes to, as it is priced. */
const PRICED = ["250,00", "1.200,00", "300,00", "450,00"];
/** A paper of today has the labour as one, by its names, with what it comes to. */
const saysOne = (text: string, total: string): void => {
  expect(text).toMatch(/Ön balata takımı [^A-ZÇĞİÖŞÜ]*250,00 TL/u);
  expect(text).toMatch(/Fren bakımı, Rot ayarı [^A-ZÇĞİÖŞÜ]*1\.950,00 TL/u);
  expect(text).not.toMatch(/hizmet/iu);
  expect(text).toContain(total);
};
/** On a billing paper each row stands with its own amount, before the next row's name. */
const says = (text: string, total: string): void => {
  NAMES.forEach((name, index) => {
    const row = text.slice(text.indexOf(name));
    const end = Math.min(
      ...NAMES.filter((each) => each !== name)
        .map((each) => row.indexOf(each))
        .filter((at) => at > 0),
      120
    );
    expect(text).toContain(name);
    expect(row.slice(0, end)).toContain(`${PRICED[index] as string} TL`);
  });
  expect(text).toContain(total);
};

// Every paper of a job names its parts and its labour with what they come to,
// and their sum is the job's total on the screen, its debt and its invoice.
describe("a job's papers", () => {
  it(
    "print the part and the labour with the total, the VAT in the prices",
    () => {
      const job = openJob();
      const { amount } = valueOf<{ amount: { gross: number } }>(
        world.call("workorder.line.list", { workOrder: job })
      );
      expect(amount.gross).toBe(220_000);
      saysOne(textOf("work-order", job), "Toplam 2.200,00");
      saysOne(textOf("service-report", job), "Toplam 2.200,00");
      const [proforma] = valueOf<string[]>(
        world.call("billing.proforma.fromWorkOrder", { workOrder: job })
      );
      says(
        textOf("proforma", proforma as string),
        "Mal / hizmet toplamı (KDV hariç) 1.833,33 TL KDV %20 366,67 TL Genel toplam 2.200,00"
      );
      // The intake's slip and the technician's form have no amounts at all.
      expect(textOf("intake-receipt", job)).not.toContain("2.200,00");
      expect(textOf("field-form", job)).not.toContain("2.200,00");
      const { invoices } = deliver(world, job, { invoice: true });
      says(textOf("invoice", invoices[0] as string), "Genel toplam 2.200,00");
      // The invoice's page lists the same rows; with no discount nothing stands before the subtotal.
      const page = valueOf<{
        lines: { description: string; amount: number }[];
        before: unknown[];
      }>(world.call("billing.invoice.lines", { invoice: invoices[0] }));
      expect(page.before).toEqual([]);
      expect(page.lines.reduce((sum, { amount }) => sum + amount, 0)).toBe(
        220_000
      );
      for (const { description } of page.lines)
        expect(textOf("invoice", invoices[0] as string)).toContain(description);
      for (const layout of ["A4", "A5", "receipt-80"]) {
        const slip = textOf("delivery-receipt", job, { layout });
        saysOne(slip, "Toplam 2.200,00");
        expect(slip).toMatch(/Parçalar 250,00.*İşçilik 1\.950,00/);
      }
      expect(
        rowOf(world.call("party.account:get", rowOfAccount(job))).balance
      ).toBe(220_000);
    },
    SLOW
  );
  it(
    "write the VAT that comes on top under them",
    () => {
      const job = openJob();
      const { invoices } = deliver(world, job, {
        invoice: true,
        vatIncluded: false,
      });
      for (const [output, record] of [
        ["work-order", job],
        ["service-report", job],
        ["delivery-receipt", job],
      ] as const) {
        const text = textOf(output, record);
        saysOne(text, "Toplam 2.200,00");
        expect(text).toMatch(/KDV 440,00.*Genel toplam 2\.640,00/);
      }
      says(textOf("invoice", invoices[0] as string), "2.640,00");
    },
    SLOW
  );
  it(
    "name a work without a price",
    () => {
      const job = openJob();
      valueOf(
        world.call("workorder.line.addService", {
          workOrder: job,
          service: valueOf<string>(
            world.call("catalog.service.save", {
              name: "Genel kontrol",
              price: 0,
              vatRate: 2000,
            })
          ),
        })
      );
      const [proforma] = valueOf<string[]>(
        world.call("billing.proforma.fromWorkOrder", { workOrder: job })
      );
      const free = /Genel kontrol [^A-Za-z]*0,00 TL/;
      expect(textOf("work-order", job)).toMatch(free);
      expect(textOf("proforma", proforma as string)).toMatch(free);
      const { invoices } = deliver(world, job, { invoice: true });
      for (const [output, record] of [
        ["delivery-receipt", job],
        ["service-report", job],
        ["invoice", invoices[0] as string],
      ] as const)
        expect(textOf(output, record)).toMatch(/Genel kontrol .*0,00 TL/);
    },
    SLOW
  );
  it(
    "print a slip an earlier version gave as it was given",
    () => {
      const job = openJob();
      deliver(world, job);
      const item = { output: "delivery-receipt", record: job, layout: "A4" };
      valueOf(world.call("outputs.keep", { items: [{ ...item, params: {} }] }));
      const db = writer(world);
      db.exec(
        "UPDATE doctemplate_print SET data = json_remove(data, '$.works', '$.worksNet')"
      );
      db.close();
      const slips = valueOf<{ slips: { slip: string }[]; isChanged: boolean }>(
        world.call("outputs.slips", item)
      );
      expect(slips.isChanged).toBe(false);
      const text = textOf("delivery-receipt", job, {
        params: { slip: slips.slips[0]?.slip },
      });
      says(text, "Toplam 2.200,00");
      expect(text).toContain("HİZMETLER VE İŞÇİLİK");
      expect(text).toMatch(/Hizmetler 1\.500,00 TL İşçilik 450,00/);
    },
    SLOW
  );
  it(
    "number their sections in the order they print, with and without an object",
    () => {
      const bare = openJob();
      const { type, account } = rowOf(
        world.call("workorder.work-order:get", bare)
      ) as unknown as { type: string; account: string };
      const whole = save(world, "workorder.work-order", {
        type,
        account,
        object: (
          save(world, "vehicle.profile", {
            plate: "34 ORN 100",
            owner: account,
          }) as unknown as { object: string }
        ).object,
      }).id;
      setLabour(world, whole, { unitPrice: 4_500_000 });
      const sections = (output: string, record: string): string[] =>
        [...textOf(output, record).matchAll(/(\d\d) · \p{Lu}/gu)].map(
          (match) => match[1] as string
        );
      const proforma = (job: string): string =>
        valueOf<string[]>(
          world.call("billing.proforma.fromWorkOrder", { workOrder: job })
        )[0] as string;
      // Nothing was complained of: no empty section, and the numbers go on without it.
      expect(sections("work-order", bare)).toEqual(["01", "02"]);
      expect(sections("work-order", whole)).toEqual(["01", "02", "03"]);
      valueOf(
        world.call("workorder.change", { workOrder: whole, complaint: "Ses" })
      );
      expect(sections("work-order", whole)).toEqual(["01", "02", "03", "04"]);
      expect(sections("proforma", proforma(bare))).toEqual(["01", "02"]);
      expect(sections("proforma", proforma(whole))).toEqual(["01", "02", "03"]);
    },
    SLOW
  );
  it(
    "leave out a labour that is only its staff member's",
    () => {
      const { type, account } = orderSetup(world);
      const job = save(world, "workorder.work-order", {
        type: type.id,
        account: account.id,
      }).id;
      const staff = save(world, "staff.employee", { name: "Ali Usta" });
      setLabour(world, job, { employee: staff.id });
      deliver(world, job);
      expect(textOf("delivery-receipt", job)).not.toMatch(/İşçilik/);
      expect(textOf("work-order", job)).not.toMatch(/İşçilik/);
    },
    SLOW
  );
});

const rowOfAccount = (job: string): string =>
  rowOf(world.call("workorder.work-order:get", job)).account as string;
