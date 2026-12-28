import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { expect, it } from "vitest";

import {
  reportPage,
  rowOf,
  save,
  setLabour,
  SLOW,
  valueOf,
} from "../support/world";

type Committed = {
  readonly batchId: number;
  readonly report: { readonly rows: readonly { readonly id: string }[] };
};

/** An import taken back after its records were used: what jobs, quotes and orders name stays. */
it(
  "leaves an imported record that is used, says why, and takes back the unused ones",
  () => {
    const world = createTestWorld();
    try {
      const type = save(world, "workorder.type", {
        code: "ONR",
        name: "Onarım",
      }).id;
      const owner = save(world, "party.account", {
        name: "Sahip",
        kind: "individual",
      }).id;
      /** Two rows imported, the first one used; what the undo answers. */
      const undone = (
        channel: string,
        mapping: Readonly<Record<string, number>>,
        rows: readonly (readonly string[])[],
        use: (id: string) => void
      ): unknown => {
        const { batchId, report } = world.call<Committed>(
          `${channel}:import-commit`,
          { fileName: "liste.xlsx", mapping, rows }
        );
        use(report.rows[0]?.id as string);
        return world.call(`${channel}:import-undo`, batchId);
      };
      const oneStays = {
        ok: true,
        done: 1,
        skipped: [expect.objectContaining({})],
      };
      const job = (account: string, object?: string): string =>
        save(world, "workorder.work-order", {
          type,
          account,
          ...(object === undefined ? {} : { object }),
        }).id;

      let quote = "";
      expect(
        undone(
          "party.account",
          { name: 0, kind: 1 },
          [
            ["Ayşe", "Bireysel"],
            ["Burak", "Bireysel"],
          ],
          (account) => {
            quote = valueOf<{ id: string }>(
              world.call("sales.quote.create", { account, subject: "Montaj" })
            ).id;
          }
        )
      ).toMatchObject(oneStays);
      expect(
        valueOf(world.call("sales.quote.get", { id: quote }))
      ).toMatchObject({ customer: { name: "Ayşe" } });

      // A customer nothing names but their vehicle.
      expect(
        undone(
          "party.account",
          { name: 0, kind: 1 },
          [
            ["Cem", "Bireysel"],
            ["Derya", "Bireysel"],
          ],
          (id) => {
            save(world, "vehicle.profile", { plate: "34 CC 100", owner: id });
          }
        )
      ).toMatchObject(oneStays);

      let order = "";
      expect(
        undone(
          "vehicle.profile",
          { plate: 0, owner: 1 },
          [
            ["34 AB 123", "Sahip"],
            ["34 AB 124", "Sahip"],
          ],
          (id) => {
            const { object } = world.call<{ row: { object: string } }>(
              "vehicle.profile:get",
              id
            ).row;
            order = job(owner, object);
          }
        )
      ).toMatchObject(oneStays);
      expect(
        valueOf(world.call("workorder.head", { id: order }))
      ).toMatchObject({ object: { code: "34 AB 123" } });

      let purchase = "";
      expect(
        undone(
          "catalog.product",
          { code: 0, name: 1, kind: 2 },
          [
            ["P1", "Pompa", "Parça"],
            ["P2", "Conta", "Parça"],
          ],
          (product) => {
            [purchase = ""] = valueOf<string[]>(
              world.call("parts.purchaseOrder.draft", {
                items: [{ supplier: owner, product, quantity: 10_000 }],
              })
            );
          }
        )
      ).toMatchObject(oneStays);
      expect(
        valueOf(world.call("parts.purchaseOrder.lines", { id: purchase }))
      ).toMatchObject({ lines: [{ code: "P1" }] });
    } finally {
      world.close();
    }
  },
  SLOW
);

/** What only a deleted job or draft names is free: its rows may stand in the file without it. */
it(
  "takes back what only a deleted job, order or quote named",
  () => {
    const world = createTestWorld();
    try {
      const imported = (
        channel: string,
        mapping: Readonly<Record<string, number>>,
        row: readonly string[]
      ) => {
        const { batchId, report } = world.call<Committed>(
          `${channel}:import-commit`,
          { fileName: "liste.xlsx", mapping, rows: [row] }
        );
        return { batchId, id: report.rows[0]?.id as string };
      };
      const removed = (channel: string, id: string): void => {
        const { version } = world.call<{ row: { version: number } }>(
          `${channel}:get`,
          id
        ).row;
        rowOf(world.call(`${channel}:remove`, { id, version }));
      };
      const type = save(world, "workorder.type", {
        code: "ONR",
        name: "Onarım",
      }).id;
      const owner = save(world, "party.account", {
        name: "Sahip",
        kind: "individual",
      }).id;
      const usta = save(world, "staff.employee", { name: "Usta Bir" }).id;
      const part = imported("catalog.product", { code: 0, name: 1, kind: 2 }, [
        "P1",
        "Pompa",
        "Parça",
      ]);
      const ordered = imported(
        "catalog.product",
        { code: 0, name: 1, kind: 2 },
        ["P2", "Conta", "Parça"]
      );
      const vendor = imported("party.account", { name: 0, kind: 1 }, [
        "Merkez Elektronik",
        "Tedarikçi",
      ]);

      const workOrder = save(world, "workorder.work-order", {
        type,
        account: owner,
      }).id;
      valueOf(
        world.call("workorder.line.add", {
          workOrder,
          product: part.id,
          quantity: 10_000,
          unitPrice: 10_000,
        })
      );
      setLabour(world, workOrder, { unitPrice: 10_000, employee: usta });
      valueOf(
        world.call("workorder.external.send", {
          workOrder,
          vendor: vendor.id,
          destination: "Merkez",
        })
      );
      const [sent] = valueOf<{
        rows: [{ id: string; version: number }];
      }>(
        world.call("workorder.external.list", { tab: "sent", workOrder })
      ).rows;
      valueOf(
        world.call("workorder.external.return", {
          id: sent.id,
          version: sent.version,
        })
      );
      const [purchase = ""] = valueOf<string[]>(
        world.call("parts.purchaseOrder.draft", {
          items: [{ supplier: owner, product: ordered.id, quantity: 10_000 }],
        })
      );
      const undo = (channel: string, batch: number): unknown =>
        world.call(`${channel}:import-undo`, batch);
      const all = [
        ["catalog.product", part],
        ["catalog.product", ordered],
        ["party.account", vendor],
      ] as const;
      for (const [channel, { batchId }] of all)
        expect(undo(channel, batchId), channel).toMatchObject({ done: 0 });

      const staff = world.call<{ row: { version: number } }>(
        "staff.employee:get",
        usta
      ).row;
      expect(
        world.call("staff.employee:remove", {
          id: usta,
          version: staff.version,
        })
      ).toMatchObject({ ok: false });

      valueOf(
        world.call("workorder.transition", {
          id: workOrder,
          version: world.call<{ row: { version: number } }>(
            "workorder.work-order:get",
            workOrder
          ).row.version,
          transition: "cancel",
          reason: "Vazgeçildi",
        })
      );
      removed("workorder.work-order", workOrder);
      removed("staff.employee", usta);
      removed("parts.purchase-order", purchase);
      for (const [channel, { batchId }] of all)
        expect(undo(channel, batchId), channel).toMatchObject({
          done: 1,
          skipped: [],
        });
    } finally {
      world.close();
    }
  },
  SLOW
);

/** A card with money on its account: the refusal names a way the program has. */
it(
  "says what to do with a customer whose account has movements",
  () => {
    const world = createTestWorld();
    try {
      const { batchId, report } = world.call<Committed>(
        "party.account:import-commit",
        {
          fileName: "liste.xlsx",
          mapping: { name: 0, kind: 1 },
          rows: [["Ayşe", "Bireysel"]],
        }
      );
      const id = report.rows[0]?.id as string;
      valueOf(
        world.call("billing.payment.collect", {
          account: id,
          amount: 10_000,
          method: "cash",
          accept: ["over_debt"],
        })
      );
      const { version } = world.call<{ row: { version: number } }>(
        "party.account:get",
        id
      ).row;
      const removed = world.call<{ ok: boolean; message: string }>(
        "party.account:remove",
        { id, version }
      );
      const undone = world.call<{ skipped: { reason: string }[] }>(
        "party.account:import-undo",
        batchId
      );
      expect(removed.ok).toBe(false);
      for (const said of [removed.message, undone.skipped[0]?.reason]) {
        expect(said).toContain("“Müşteriyi sil”");
        expect(said).not.toMatch(/pasif/i);
      }
    } finally {
      world.close();
    }
  },
  SLOW
);

/** "Önceki borcu" is the import's own: only what came after it holds the customer. */
it(
  "takes back an unused customer with an opening debt, which leaves no trace in the till or the debts",
  () => {
    const world = createTestWorld();
    try {
      const debts = () => ({
        receivables: valueOf(world.call("billing.receivables", {})),
        debtors: valueOf(world.call("billing.debtors", {})),
        till: valueOf(world.call("billing.cashSession.current", {})),
        accounts: world.call<{ total: number }>("party.account:list", {}).total,
        reports: Object.fromEntries(
          valueOf<{ reports: { id: string }[] }[]>(
            world.call("dashboard.report.list")
          )
            .flatMap((group) => group.reports)
            .map(({ id }) => {
              const { rows, totals } = reportPage(
                world,
                id.replace("service.", "")
              );
              return [id, { rows, totals }];
            })
        ),
      });
      const imported = (rows: readonly (readonly string[])[]) =>
        world.call<Committed>("party.account:import-commit", {
          fileName: "liste.xlsx",
          mapping: { name: 0, kind: 1, opening_balance: 2 },
          rows,
        });
      const undo = (batchId: number) =>
        world.call<{ done: number; skipped: { reason: string }[] }>(
          "party.account:import-undo",
          batchId
        );
      const collect = (account: string): void => {
        valueOf(
          world.call("billing.payment.collect", {
            account,
            amount: 10_000,
            method: "cash",
            accept: ["over_debt"],
          })
        );
      };
      // The till is open before either import.
      collect(
        save(world, "party.account", { name: "Eski", kind: "individual" }).id
      );
      const before = debts();

      const unused = imported([["Ayşe", "Bireysel", "1.500,00"]]);
      expect(debts()).not.toEqual(before);
      expect(Object.keys(before.reports).length).toBeGreaterThan(10);
      expect(debts().till).toEqual(before.till);
      expect(undo(unused.batchId)).toMatchObject({ done: 1, skipped: [] });
      expect(debts()).toEqual(before);

      const used = imported([
        ["Burak", "Bireysel", "1.500,00"],
        ["Cem", "Bireysel", "2.000,00"],
        ["Derya", "Bireysel", "3.000,00"],
      ]);
      const [paid, worked] = used.report.rows.map(({ id }) => id) as [
        string,
        string,
      ];
      collect(paid);
      const type = save(world, "workorder.type", {
        code: "ONR",
        name: "Onarım",
      }).id;
      save(world, "workorder.work-order", { type, account: worked });
      const { done, skipped } = undo(used.batchId);
      expect(done).toBe(1);
      expect(skipped.map(({ reason }) => reason).sort()).toEqual([
        expect.stringContaining("iş emrinde"),
        expect.stringContaining("Hesabında hareket"),
      ]);
    } finally {
      world.close();
    }
  },
  SLOW
);
