import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  EARLIER_NOW,
  EARLIER_VERSIONS,
  earlierOf,
  factsOf,
  toldAsOwed,
  readEarlier,
  withEarlier,
  countsOf,
  jobsBefore,
  jobsNow,
  unevenAccounts,
  unevenJobs,
} from "../support/earlier";
import {
  deliver as handOver,
  rowOf,
  save,
  setLabour,
  SLOW,
  valueOf,
} from "../support/world";

type Line = {
  id: string;
  version: number;
  kind: string;
  description: string;
  unitPrice: number;
  net: number;
  employeeId: string | null;
  isCustomerPaid: boolean;
};
type JobLines = {
  lines: Line[];
  isVatIncluded: boolean;
  amount: { before: number; vat: number };
};

const open = (version: string, now = () => EARLIER_NOW): TestWorld =>
  withEarlier(version, (file) => createTestWorld({ now, file }));

/** Each card's sale price (`Price4`) with its own rate. */
const PRICES_SQL = `SELECT p.name, p.kind, p.vat_rate AS rate, v.sale_price AS price
  FROM product_product p JOIN product_variant v ON v.product_id = p.id ORDER BY v.id`;
type Price = { name: string; kind: string; rate: number; price: number };

/**
 * 2.0.0 took a percent of the price with its VAT: a month not approved yet is without it (Veli's
 * job of November had its VAT on top already).
 */
const WITHOUT_VAT: Readonly<Record<string, readonly [string, number][]>> = {
  "2026-11": [
    ["Ali Usta", 57_417],
    ["Cem Usta", 86_120],
    ["Veli Usta", 234_444],
  ],
  "2026-12": [
    ["Cem Usta", 195_741],
    ["Veli Usta", 112_037],
  ],
};

/** Every table with its columns, and the indexes: what the file is built of. */
const layoutOf = (world: TestWorld): Record<string, unknown> => ({
  ...Object.fromEntries(
    world
      .read<{ name: string }>(
        `SELECT name FROM sqlite_schema WHERE type = 'table'
           AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name`
      )
      .map(({ name }) => [
        name,
        world
          .read<{ name: string; type: string; pk: number }>(
            `SELECT name, type, pk FROM pragma_table_info('${name}')`
          )
          .map((column) => `${column.name} ${column.type} ${column.pk}`)
          .sort(),
      ])
  ),
  indexes: world
    .read<{ name: string }>(
      `SELECT name FROM sqlite_schema WHERE type = 'index' AND sql IS NOT NULL ORDER BY name`
    )
    .map(({ name }) => name),
});

// Every update carries the old records to the new layout, from every version ever published.
describe.each(EARLIER_VERSIONS)("a file of %s", (version) => {
  const earlier = earlierOf(version);
  const [major] = version.split(".");
  let world: TestWorld;
  beforeAll(() => {
    world = open(version);
  }, SLOW);
  afterAll(() => {
    world.close();
  });

  it(
    "keeps every balance, till, stock, month, prim, invoice and total to the kuruş",
    () => {
      type Person = [string, number, ...number[]];
      type Facts = {
        primMonths: Record<string, { people: Person[] }>;
      } & Record<string, unknown>;
      const { primMonths: told, ...rest } = earlier.facts as Facts;
      const isToldAgain = (): void => {
        const { primMonths, ...now } = factsOf(world) as Facts;
        expect(now).toEqual(toldAsOwed(rest, now));
        const approved = ["2026-08", "2026-09", "2026-10"];
        for (const [month, { people }] of Object.entries(told)) {
          if (major !== "15" || approved.includes(month)) {
            expect(primMonths[month]).toEqual({ people });
            continue;
          }
          expect(
            primMonths[month]?.people.map(([name, base]) => [name, base])
          ).toEqual(WITHOUT_VAT[month]);
        }
      };
      isToldAgain();
      // Opened again, nothing moves a second time.
      world.restart();
      isToldAgain();
    },
    SLOW
  );

  it(
    "adds up on every job of the list: its total, what was paid and what is left",
    () => {
      const { rows } = valueOf<{
        rows: {
          id: string;
          code: string;
          status: string;
          total: number | null;
          paid: number;
          remaining: number;
        }[];
      }>(world.call("workorder.view.list", { limit: 200 }));
      expect(rows.length).toBeGreaterThan(20);
      expect(
        rows
          .filter(({ status }) => status !== "cancelled")
          .filter(
            ({ total, paid, remaining }) => (total ?? 0) - paid !== remaining
          )
      ).toEqual([]);
      // The deposit of an open job is told of it; where the version gave it to the customer's oldest
      // debt it stays there, and the job's page says so.
      const { id, paid } = rows.find(({ code }) => code === "IE000017") as {
        id: string;
        paid: number;
      };
      const { elsewhere, received } = valueOf<{
        elsewhere: number;
        received: number;
      }>(world.call("workorder.money", { workOrder: id }));
      expect(received).toBe(paid);
      expect([paid, elsewhere]).toEqual(
        major === "15" ? [50_000, 0] : [0, 50_000]
      );
    },
    SLOW
  );

  it(
    "loses no record",
    () => {
      expect(countsOf(world, Object.keys(earlier.rows))).toEqual(earlier.rows);
      expect(unevenAccounts(world)).toEqual([]);
      expect(world.read("PRAGMA foreign_key_check")).toEqual([]);
      expect(world.read("PRAGMA integrity_check")).toEqual([
        { integrity_check: "ok" },
      ]);
    },
    SLOW
  );

  // What a payment had closed stays closed: no job shown as paid is owed for again.
  it(
    "keeps what each job comes to, what is left of it and where it stands",
    () => {
      const before = jobsBefore(version);
      expect(before.length).toBeGreaterThan(20);
      expect(before.some((job) => job.open > 0)).toBe(true);
      expect(jobsNow(world)).toEqual(before);
      expect(unevenJobs(world)).toEqual([]);
    },
    SLOW
  );

  it(
    "is built as a new file is",
    () => {
      const fresh = createTestWorld({ now: () => EARLIER_NOW });
      try {
        expect(layoutOf(world)).toEqual(layoutOf(fresh));
      } finally {
        fresh.close();
      }
    },
    SLOW
  );

  it(
    "shows each old labour as a row of Hizmetler, by its own name, price and staff member",
    () => {
      const { lines } = valueOf<JobLines>(
        world.call("workorder.line.list", { workOrder: earlier.jobs.many })
      );
      const kinds = new Set(lines.map((line) => line.kind));
      if (major === "15") {
        // One labour held the services' prices: it stays the one amount, their names are noted.
        expect(kinds).toEqual(new Set(["part", "labour"]));
        return;
      }
      expect(kinds).toEqual(new Set(["part", "service"]));
      const named = lines.filter((line) =>
        ["Motor", "Şanzıman", "Elektrik"].includes(line.description)
      );
      expect(named.map((line) => line.unitPrice)).toEqual([
        1_111_100, 2_222_200, 3_333_300,
      ]);
      expect(new Set(named.map((line) => line.employeeId)).size).toBe(3);
    },
    SLOW
  );

  it(
    "has a part's price with its VAT in it, raised once; a service's and a 2.0.0 file's stay",
    () => {
      const old = readEarlier<Price>(version, PRICES_SQL);
      expect(new Set(old.map(({ kind }) => kind))).toEqual(
        new Set(["stock", "service"])
      );
      expect(new Set(old.map(({ rate }) => rate)).size).toBeGreaterThan(1);
      const wanted = old.map(({ name, kind, rate, price }) => [
        name,
        kind === "service" || major === "15"
          ? price
          : Math.round((price * (10_000 + rate)) / 10_000),
      ]);
      const prices = () =>
        world.read<Price>(PRICES_SQL).map(({ name, price }) => [name, price]);
      expect(prices()).toEqual(wanted);
      world.restart();
      expect(prices()).toEqual(wanted);
    },
    SLOW
  );

  it(
    "reminds a deferred work from its day on, and until it is taken off the list",
    () => {
      let now = EARLIER_NOW;
      const later = open(version, () => now);
      type Row = Record<string, unknown> & { id: string; version: number };
      type Due = {
        plan: string | null;
        recall: { id: string; version: number } | null;
        work: string;
        plate: string;
        dueOn: string;
        calledAt: string | null;
        isBooked: boolean;
      };
      const due = () =>
        valueOf<{ rows: Due[] }>(later.call("maintenance.due", {})).rows.filter(
          ({ recall }) => recall !== null
        );
      const listed = () =>
        (
          later.call("recall.recall:list", {
            filters: { status: ["listed", "invited"] },
            limit: 100,
          }) as { rows: Row[] }
        ).rows.filter(({ reason }) => reason === "deferred");
      try {
        expect([due(), listed()]).toEqual([[], []]);
        now = Date.parse("2026-12-22T07:00:00.000Z");
        // 2.0.0 had no deferring.
        if (major === "15") {
          expect([due(), listed()]).toEqual([[], []]);
          return;
        }
        const [first] = due() as [Due];
        expect(due()).toEqual([
          expect.objectContaining({
            plan: null,
            work: "Ertelenen iş: Rot değişimi",
            dueOn: "2026-12-22",
            calledAt: null,
          }),
        ]);
        expect(first.plate).not.toBe("");
        expect(listed().map(({ title }) => title)).toEqual([
          `Ertelenen iş: Rot değişimi (${first.plate})`,
        ]);
        const recall = first.recall?.id;
        valueOf(later.call("maintenance.called", { recall }));
        expect(due()[0]?.calledAt).not.toBeNull();
        valueOf(later.call("maintenance.booked", { recall }));
        const [booked] = due() as [Due];
        expect(booked.isBooked).toBe(true);
        rowOf(
          later.call("recall.recall:save", {
            ...booked.recall,
            status: "dismissed",
          })
        );
        expect([due(), listed()]).toEqual([[], []]);
        expect(later.call("maintenance.called", { recall })).toMatchObject({
          ok: false,
          code: "WRONG_STATUS",
        });
        // The scan of a later day lists none twice; what was given up or done stays away.
        now = Date.parse("2027-03-01T07:00:00.000Z");
        valueOf(later.call("recall.scan", {}));
        expect(due().map(({ work, dueOn }) => [work, dueOn])).toEqual([
          ["Ertelenen iş: Filtre", "2027-01-10"],
          ["Ertelenen iş: Yağ (lt)", "2027-03-01"],
        ]);
        expect(listed()).toHaveLength(2);
      } finally {
        later.close();
      }
    },
    SLOW
  );

  it(
    "prints the slips given as they were given",
    () => {
      const now = earlier.papers.map(({ output, record }) => ({
        output,
        record,
        text: valueOf<{ html: string }>(
          world.call("outputs.render", { output, record, layout: "A4" })
        )
          .html.replace(/<style[\s\S]*?<\/style>/g, "")
          .replace(/<[^>]+>/g, " ")
          .replace(/\s+/g, " ")
          .trim(),
      }));
      expect(now).toEqual(earlier.papers);
    },
    SLOW
  );
});

describe("a job of an earlier version", () => {
  const { jobs } = earlierOf("14.5.2");
  const job = (name: string): string => jobs[name] as string;
  let world: TestWorld;
  beforeAll(() => {
    world = open("14.5.2");
  }, SLOW);
  afterAll(() => {
    world.close();
  });
  const linesOf = (workOrder: string): JobLines =>
    valueOf<JobLines>(world.call("workorder.line.list", { workOrder }));
  const orderOf = (id: string) =>
    rowOf(world.call("workorder.work-order:get", id));
  const finishesOf = (workOrder: string) =>
    world.read(
      `SELECT day, delivered_on, step, net, gross FROM service_job_finish
        WHERE work_order_id = ? AND deleted_at IS NULL`,
      workOrder
    );
  const deliver = (workOrder: string): void => {
    const { version, isVatIncluded } = valueOf<{
      version: number;
      isVatIncluded: boolean;
    }>(world.call("workorder.delivery", { workOrder }));
    valueOf(
      world.call("workorder.deliver", {
        workOrder,
        version,
        vatIncluded: isVatIncluded,
      })
    );
  };

  it(
    "whose work had ended is only handed over: its day stays, its rows ask for a reopening",
    () => {
      const [before] = finishesOf(job("ready"));
      expect(before).toMatchObject({ delivered_on: null, step: 1 });
      expect(orderOf(job("ready")).status).toBe("completed");
      const [line] = linesOf(job("ready")).lines as [Line];
      expect(
        world.call("workorder.line.update", {
          id: line.id,
          version: line.version,
          unitPrice: 1,
        })
      ).toMatchObject({ ok: false, code: "WRONG_STATUS" });
      deliver(job("ready"));
      expect(finishesOf(job("ready"))).toEqual([
        { ...before, delivered_on: "2026-12-20" },
      ]);
    },
    SLOW
  );

  it(
    "keeps what its total never had in its note, which no paper of the customer's says",
    () => {
      const order = orderOf(job("answered"));
      expect(order.note).toContain("Boya");
      expect(order.note).toContain("Pahalı");
      expect(
        linesOf(job("answered")).lines.map((line) => line.description)
      ).not.toContain("Boya");
      const { html } = valueOf<{ html: string }>(
        world.call("outputs.render", {
          output: "work-order",
          record: job("answered"),
          layout: "A4",
        })
      );
      expect(html).not.toContain("Pahalı");
    },
    SLOW
  );

  it(
    "takes a part without its VAT, at the price its card had: picked, changed to, or a service's",
    () => {
      const workOrder = job("open");
      const cards = readEarlier<Price & { id: string }>(
        "14.5.2",
        PRICES_SQL.replace("p.name", "p.id, p.name")
      ).filter(({ kind }) => kind === "stock");
      const priceIn = (id: string): number | undefined =>
        linesOf(workOrder).lines.find((line) => line.id === id)?.unitPrice;
      expect(cards).toHaveLength(3);
      for (const { id: product, price } of cards) {
        const line = valueOf<string>(
          world.call("workorder.line.add", {
            workOrder,
            product,
            quantity: 10_000,
          })
        );
        expect(priceIn(line)).toBe(price);
      }
      const written = valueOf<string>(
        world.call("workorder.line.add", {
          workOrder,
          description: "Elle yazılan",
          quantity: 10_000,
          unitPrice: 10_000,
        })
      );
      const [first] = cards as [Price & { id: string }];
      valueOf(
        world.call("workorder.line.update", {
          id: written,
          version: linesOf(workOrder).lines.find((line) => line.id === written)
            ?.version,
          product: first.id,
        })
      );
      expect(priceIn(written)).toBe(first.price);
      expect(linesOf(workOrder).isVatIncluded).toBe(false);
    },
    SLOW
  );

  it(
    "charges what goes over a package at the part's price without its VAT",
    () => {
      const workOrder = job("open");
      const { id: part } = world.read<{ id: string }>(
        "SELECT id FROM product_product WHERE name = 'Balata'"
      )[0] as { id: string };
      const service = valueOf<string>(
        world.call("catalog.service.save", {
          name: "Balata paketi",
          price: 12_000_000,
          vatRate: 2000,
          parts: [{ product: part, quantity: 10_000 }],
          isPackage: true,
        })
      );
      const { parts } = valueOf<{ parts: [string] }>(
        world.call("workorder.line.addService", { workOrder, service })
      );
      const lineOf = (is: (line: Line) => boolean) =>
        linesOf(workOrder).lines.find(is);
      valueOf(
        world.call("workorder.line.update", {
          id: parts[0],
          version: lineOf(({ id }) => id === parts[0])?.version,
          quantity: 20_000,
        })
      );
      expect(
        lineOf(({ description }) => description.startsWith("Paket aşımı"))
          ?.unitPrice
      ).toBe(2_345_678);
      expect(
        lineOf(({ description }) => description === "Balata paketi")?.unitPrice
      ).toBe(10_000_000);
    },
    SLOW
  );

  it(
    "prices a part on an earlier quote's revision as the quote's other rows are",
    () => {
      const [given] = world.read<{ id: string }>(
        `SELECT id FROM commercialdocument_document WHERE type = 'quote'
          AND prices_include_vat = 0 ORDER BY created_at DESC`
      ) as [{ id: string }];
      type Quote = {
        id: string;
        version: number;
        isVatOnTop: boolean;
        options: { key: string }[];
      };
      const quoteOf = (id: string): Quote =>
        valueOf<Quote>(world.call("sales.quote.get", { id }));
      const { id } = valueOf<{ id: string }>(
        world.call("sales.quote.revise", { id: given.id })
      );
      const draft = quoteOf(id);
      expect(draft.isVatOnTop).toBe(true);
      const { id: product } = world.read<{ id: string }>(
        "SELECT id FROM product_product WHERE name = 'Filtre'"
      )[0] as { id: string };
      valueOf(
        world.call("sales.quote.line.save", {
          id,
          version: draft.version,
          option: draft.options[0]?.key,
          kind: "part",
          product,
          quantity: 10_000,
        })
      );
      // Its card's 366.666 has ten per cent in it.
      expect(
        world.read(
          "SELECT unit_price FROM commercialdocument_line WHERE document_id = ? AND description = 'Filtre' AND deleted_at IS NULL",
          id
        )
      ).toContainEqual({ unit_price: 333_333 });
    },
    SLOW
  );

  it(
    "takes a service without its VAT, the VAT on top as before",
    () => {
      const card = world.read<{ id: string }>(
        "SELECT id FROM product_product WHERE name = 'Fren bakımı'"
      )[0] as { id: string };
      const workOrder = job("open");
      const { line } = valueOf<{ line: string }>(
        world.call("workorder.line.addService", {
          workOrder,
          service: card.id,
        })
      );
      const added = linesOf(workOrder);
      const price = world.read<{ price: number }>(
        "SELECT sale_price AS price FROM product_variant WHERE product_id = ?",
        card.id
      )[0]?.price as number;
      expect(added.lines.find((each) => each.id === line)?.unitPrice).toBe(
        Math.round(price / 1.2)
      );
      expect(added.amount.vat).toBeGreaterThan(0);
      expect(orderOf(workOrder).total).toBe(
        added.amount.before + added.amount.vat
      );
    },
    SLOW
  );

  it(
    "says which rows the customer pays, and bills them so",
    () => {
      const workOrder = job("mixedOpen");
      expect(
        linesOf(workOrder).lines.map((line) => [
          line.description,
          line.isCustomerPaid,
        ])
      ).toEqual([
        ["Kapsamda", false],
        ["Kapsam dışı", true],
      ]);
      expect(
        world
          .read<{ amount: number }>(
            `SELECT amount FROM party_movement WHERE source_id = ? AND reversed_by IS NULL
               AND reversal_of IS NULL AND deleted_at IS NULL ORDER BY amount`,
            workOrder
          )
          .map(({ amount }) => amount)
      ).toEqual([18_000, 48_000]);
      expect(
        valueOf(world.call("workorder.delivery", { workOrder }))
      ).toMatchObject({
        isVatIncluded: false,
        amount: { gross: 66_000 },
        money: { total: 18_000, remaining: 18_000 },
      });
    },
    SLOW
  );

  it(
    "keeps each row's staff member until one is chosen for the job",
    () => {
      const workOrder = job("many");
      const staffOf = () =>
        new Set(
          linesOf(workOrder).lines.flatMap((each) => each.employeeId ?? [])
        );
      expect(staffOf().size).toBe(3);
      const [first] = [...staffOf()];
      valueOf(
        world.call("workorder.labour.save", { workOrder, employee: first })
      );
      expect(staffOf()).toEqual(new Set([first]));
    },
    SLOW
  );

  it(
    "prints a proforma's rows on the job's own prices and the VAT below, on an old job and on a new one",
    () => {
      const card = world.read<{ id: string }>(
        "SELECT id FROM product_product WHERE name = 'Balata'"
      )[0] as { id: string };
      const old = orderOf(job("open"));
      const made = save(world, "workorder.work-order", {
        type: old.type,
        account: old.account,
        object: old.object,
      }).id;
      valueOf(
        world.call("workorder.line.add", {
          workOrder: made,
          product: card.id,
          quantity: 10_000,
        })
      );
      /** Each row's price and amount, then the lines without VAT, KDV and Genel toplam (kuruş). */
      const printed = (workOrder: string) => {
        const [record] = valueOf<string[]>(
          world.call("billing.proforma.fromWorkOrder", { workOrder })
        );
        const { html } = valueOf<{ html: string }>(
          world.call("outputs.render", { output: "proforma", record })
        );
        const kurus = (pattern: RegExp): number[] =>
          [...html.matchAll(pattern)].map((found) =>
            Number((found[1] as string).replace(/\D/g, ""))
          );
        return {
          rows: kurus(
            /<tr><td>\d+<\/td>.*?<td class="num">([^<]*)<\/td><\/tr>/g
          ),
          sums: kurus(
            /<tr><td>(?:Mal \/ hizmet[^<]*|KDV[^<]*|Genel toplam)<\/td><td class="num">([^<]*)</g
          ),
        };
      };
      // On the job's own prices: the old one's are without VAT, the new one's have it in them.
      for (const [workOrder, isVatIn] of [
        [job("open"), false],
        [made, true],
      ] as const) {
        const { rows, sums } = printed(workOrder);
        // A row of VAT for each rate.
        const subtotal = sums[0] as number;
        const gross = sums.at(-1) as number;
        const vat = sums.slice(1, -1).reduce((sum, each) => sum + each, 0);
        expect(rows.reduce((sum, amount) => sum + amount, 0)).toBe(
          isVatIn ? gross : subtotal
        );
        expect(subtotal + vat).toBe(gross);
        expect(vat).toBeGreaterThan(0);
        expect(gross).toBe(orderOf(workOrder).total);
      }
      // The card's 281,48 TL has its 20 % in it.
      const { rows, sums } = printed(made);
      expect([rows, sums]).toEqual([[28_148], [23_457, 4_691, 28_148]]);
    },
    SLOW
  );

  it(
    "is handed over from wherever it stood, a job out at an external service once it is back",
    () => {
      const standing = world.read<{ id: string; status: string }>(
        `SELECT id, status FROM workorder_work_order WHERE deleted_at IS NULL
           AND status NOT IN ('closed', 'delivered', 'cancelled') ORDER BY code`
      );
      expect(standing.length).toBeGreaterThan(5);
      for (const { id, status } of standing) {
        if (status === "at_external_service") {
          const [out] = valueOf<{ rows: { id: string; version: number }[] }>(
            world.call("workorder.external.list", {
              tab: "sent",
              workOrder: id,
            })
          ).rows as [{ id: string; version: number }];
          valueOf(
            world.call("workorder.external.return", {
              id: out.id,
              version: out.version,
              price: 1_000_000,
            })
          );
        }
        deliver(id);
      }
      expect(
        world.read(
          `SELECT COUNT(*) AS n FROM workorder_work_order WHERE deleted_at IS NULL
             AND status NOT IN ('closed', 'delivered', 'cancelled')`
        )
      ).toEqual([{ n: 0 }]);
    },
    SLOW
  );

  it(
    "pays a new job by today's rules alone, whoever had an hourly or a stage share one",
    () => {
      const december = () =>
        valueOf<{
          entries: { commissionAmount: number }[];
        }>(world.call("commission.month", { month: "2026-12" })).entries;
      const { staff } = world.read<{ staff: string }>(
        "SELECT staff_id AS staff FROM commission_rule WHERE method = 'hourly'"
      )[0] as { staff: string };
      const paid = (): number =>
        december().reduce((sum, entry) => sum + entry.commissionAmount, 0);
      const before = paid();
      const old = orderOf(job("m1215"));
      const { id } = save(world, "workorder.work-order", {
        type: old.type,
        account: old.account,
        object: old.object,
      });
      setLabour(world, id, { unitPrice: 24_000_000, employee: staff });
      handOver(world, id, { vatIncluded: true });
      // 2.000 TL without its VAT by the 10 % rule; the hourly rule pays 100 TL an hour.
      expect(paid() - before).toBe(20_000);
      expect(
        world.read(
          "SELECT method, amount, is_active AS active, deleted_at AS gone FROM commission_rule WHERE method IN ('hourly', 'stage_share') ORDER BY method"
        )
      ).toEqual([
        { method: "hourly", amount: 10_000, active: 1, gone: null },
        { method: "stage_share", amount: null, active: 1, gone: null },
      ]);
    },
    SLOW
  );

  it(
    "keeps its hourly rule to itself: switched off and on, it stays the rule it was",
    () => {
      const ruleOf = () =>
        (
          world.call("commission.rule:list", { limit: 50 }) as {
            rows: {
              id: string;
              version: number;
              method: string;
              amount: number;
              active: boolean;
            }[];
          }
        ).rows.find((rule) => rule.method === "hourly") as {
          id: string;
          version: number;
          amount: number;
          active: boolean;
        };
      const { id, version, amount } = ruleOf();
      rowOf(world.call("commission.rule:save", { id, version, active: false }));
      expect(ruleOf()).toMatchObject({ id, amount, active: false });
      rowOf(
        world.call("commission.rule:save", {
          id,
          version: ruleOf().version,
          active: true,
        })
      );
      expect(ruleOf()).toMatchObject({ id, amount, active: true });
    },
    SLOW
  );
});
