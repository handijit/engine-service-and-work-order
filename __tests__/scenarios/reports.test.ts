import { mergePermissions } from "@handijitcom/access";
import { builtinRoleId, createAccessStore } from "@handijitcom/access/sqlite";
import { createDataContext } from "@handijitcom/data/sqlite";
import { WORK_ORDER_PERMISSIONS } from "@handijitcom/domain-work-order";
import { SERVICE_PERMISSIONS } from "@handijitcom/engine-service-and-work-order";
import { watchScans } from "@handijitcom/engine-kit/testing";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { initialValues } from "@handijitcom/report";
import type { ReportDefinition, ReportPage } from "@handijitcom/report";
import { WORKFLOW_PERMISSIONS } from "@handijitcom/workflow";
import { describe, expect, it } from "vitest";

import { refusalOf, save, SLOW, valueOf, writer } from "../support/world";

type Catalogue = {
  module: string;
  label: string;
  reports: { id: string; title: string; code: string }[];
}[];
type Opened = {
  definition: ReportDefinition;
  granted: string[];
  today: string;
  options: Record<string, { value: string; label: string }[]>;
};

/** The wave 1 reports of section 6.5 the oto servis module set has. */
const BUILT = [
  "R01",
  "R02",
  "R04",
  "R05",
  "R10",
  "R11",
  "R12",
  "R13",
  "R16",
  "R20",
  "R22",
  "R24",
  "R25",
  "R26",
  "R31",
  "R33",
  "R37",
  "R40",
];

/** The reports listed once the file has a row for them. */
const SHOWN_WITH_ROWS = [
  { id: "service.r08", code: "R08" },
  { id: "service.r39", code: "R39" },
];

// Section 6.5: every report of the module set over the sample workshop (engine document section
// 10), its page with the filters it opens with, a printout and its files; a user without a module's
// key sees neither its reports nor their rows.
describe("reports: the Reports screen's registry, pages, printouts and files", () => {
  it(
    "names the object's identity by its types' one label, else the general \"Kimlik no\"",
    () => {
      const world = createTestWorld();
      try {
        const r39 = () =>
          valueOf<Opened>(
            world.call("dashboard.report.get", { id: "service.r39" })
          ).definition.columns[0]?.label;
        // A new program has the vehicle type alone.
        expect(r39()).toBe("Plaka");
        save(world, "asset.type", {
          code: "kombi",
          name: "Kombi",
          identity_label: "Seri no",
        });
        expect(r39()).toBe("Kimlik no");
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "names each report in a few words, what it holds stands under its name",
    () => {
      const world = createTestWorld();
      try {
        const long = valueOf<Catalogue>(world.call("dashboard.report.list"))
          .flatMap((group) => group.reports)
          .filter(({ title }) => title.length > 40)
          .map(({ title }) => title);
        expect(long).toEqual([]);
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "reads no growing table from end to end as a report opens",
    () => {
      let watch: ReturnType<typeof watchScans> | undefined;
      const world = createTestWorld({
        sector: {
          operations: ({ db: { raw } }) => {
            const tables = (
              raw
                .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
                .all() as { name: string }[]
            ).map(({ name }) => name);
            watch = watchScans(raw, tables);
            return {};
          },
        },
      });
      try {
        valueOf(world.call("sample.load"));
        const before = watch?.findings().length ?? 0;
        const reports = valueOf<Catalogue>(
          world.call("dashboard.report.list")
        ).flatMap((group) => group.reports);
        for (const { id } of reports) {
          const { definition, today } = valueOf<Opened>(
            world.call("dashboard.report.get", { id })
          );
          const filters = initialValues(definition, today);
          valueOf(
            world.call("dashboard.report.page", { id, request: { filters } })
          );
        }
        expect(watch?.findings().slice(before)).toEqual([]);
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "lists every report by module and reads each over the sample workshop",
    () => {
      const world = createTestWorld();
      try {
        valueOf(world.call("sample.load"));
        const catalogue = valueOf<Catalogue>(
          world.call("dashboard.report.list")
        );
        const all = catalogue.flatMap((group) => group.reports);
        expect(all.map((each) => each.code).sort()).toEqual(BUILT);
        // A module's group in the sector's word where it has one (the engine's "İş emri" here);
        // the plans' reminders are Hatırlatma's.
        expect(
          catalogue.find((group) => group.module === "workorder")
        ).toMatchObject({ label: "İş emri" });
        expect(
          catalogue
            .find((group) => group.module === "recall")
            ?.reports.map((each) => each.code)
        ).toContain("R10");
        // The object's identity and name in the program's words, never "Plaka / kimlik".
        const measured = valueOf<Opened>(
          world.call("dashboard.report.get", { id: "service.r39" })
        ).definition;
        expect(JSON.stringify(measured)).not.toMatch(
          /\{object|Plaka \/ kimlik/
        );
        expect(measured.description).toContain("cihaz ve yıla göre");
        expect(measured.columns[0]?.label).not.toBe("Plaka / kimlik");
        expect(
          valueOf<Catalogue>(
            world.call("dashboard.report.list", { query: "avans" })
          ).flatMap((group) => group.reports.map((each) => each.code))
        ).toEqual(["R26", "R40"]);

        const pages = new Map<string, ReportPage>();
        for (const { id, code } of [...all, ...SHOWN_WITH_ROWS]) {
          const opened = valueOf<Opened>(
            world.call("dashboard.report.get", { id })
          );
          expect(opened.definition).not.toHaveProperty("source");
          // Every row: a period it asks for is the last year, any other is left open.
          const required =
            opened.definition.filters?.find((each) => each.key === "period")
              ?.required === true;
          const filters = {
            ...initialValues(opened.definition, opened.today),
            period: required
              ? {
                  from: `${String(Number(opened.today.slice(0, 4)) - 1)}${opened.today.slice(4)}`,
                  to: opened.today,
                }
              : null,
          };
          const page = valueOf<ReportPage>(
            world.call("dashboard.report.page", { id, request: { filters } })
          );
          pages.set(code, page);
          if (opened.definition.groupings !== undefined)
            for (const grouping of opened.definition.groupings)
              valueOf(
                world.call("dashboard.report.page", {
                  id,
                  request: { filters, grouping: grouping.key },
                })
              );
        }
        const opened = valueOf<Opened>(
          world.call("dashboard.report.get", { id: "service.r02" })
        );
        expect(opened.options.type).toHaveLength(5);
        expect(opened.options.employee?.length).toBeGreaterThan(0);
        // The sample's six orders still in the shop, waiting since they were opened.
        expect(pages.get("R02")?.total).toBe(6);
        expect(
          (pages.get("R02")?.rows ?? []).every(
            (row) => typeof row.values.status_label === "string"
          )
        ).toBe(true);
        // Every completed sample order (34 handed over) is a row of the
        // profitability, its margin net less cost.
        const profit = pages.get("R16") as ReportPage;
        expect(profit.total).toBe(34);
        for (const row of profit.rows)
          expect(row.values.margin).toBe(
            Number(row.values.net) - Number(row.values.cost)
          );
        expect(pages.get("R10")?.total).toBe(25);
        expect(pages.get("R24")?.rows.length).toBeGreaterThan(0);
        // Personel maliyeti: the sample staff's months, each cost its salary, prim and expenses.
        const cost = pages.get("R40") as ReportPage;
        expect(cost.rows.length).toBeGreaterThan(0);
        for (const row of cost.rows)
          expect(row.values.cost).toBe(
            ["salary", "prim", "own", "adjusted", "business"].reduce(
              (total, key) => total + Number(row.values[key]),
              0
            )
          );
        // No prim of its own under Raporlar (7.0): R24 is the ustas' work, without a prim.
        expect(
          pages.get("R24")?.rows.every((row) => !("prim" in row.values))
        ).toBe(true);

        // A printout and its files go through the `report` output.
        const params = {
          request: {
            filters: { period: { from: "2020-01-01", to: opened.today } },
          },
        };
        const printed = valueOf<{ html: string; paper: string }>(
          world.call("outputs.render", {
            output: "report",
            record: "service.r16",
            params,
          })
        );
        expect(printed.paper).toBe("A4-landscape");
        // The 34 rows' net: labour (one fee a job, ux/oto-servis.md 1.6) and stock parts at their
        // card prices.
        expect(printed.html).toContain("67.129,16 TL");
        // The filter line under the letterhead names what was chosen, never its id.
        valueOf(world.call("shell.company.save", { name: "Usta Oto" }));
        for (const key of ["type", "resource"]) {
          const [choice] = opened.options[key] as [
            { value: string; label: string },
          ];
          const { html } = valueOf<{ html: string }>(
            world.call("outputs.render", {
              output: "report",
              record: "service.r16",
              params: {
                request: {
                  filters: { ...params.request.filters, [key]: choice.value },
                },
              },
            })
          );
          expect(html).toContain(choice.label);
          expect(html).not.toContain(choice.value);
        }
        const excel = valueOf<{ fileName: object; tables: unknown[] }>(
          world.call("outputs.excel", {
            output: "report",
            record: "service.r16",
            params: { ...params, columns: ["code", "net"] },
          })
        );
        expect(excel.fileName).toMatchObject({
          detail: `2020-01-01-${opened.today}`,
        });
        expect(excel.tables).toHaveLength(1);
        expect(
          valueOf<{ fileName: object }>(
            world.call("outputs.excel", {
              output: "report",
              record: "service.r01",
              params: { ...params, format: "csv" },
            })
          ).fileName
        ).toMatchObject({ document: "Günlük iş özeti" });

        // A request left out reads every row; a required period may have one end only.
        expect(
          valueOf<ReportPage>(
            world.call("dashboard.report.page", { id: "service.r16" })
          ).total
        ).toBe(34);
        expect(
          valueOf<{ html: string }>(
            world.call("outputs.render", {
              output: "report",
              record: "service.r16",
            })
          ).html
        ).toContain("67.129,16 TL");
        expect(
          valueOf<{ tables: unknown[] }>(
            world.call("outputs.excel", {
              output: "report",
              record: "service.r16",
            })
          ).tables
        ).toHaveLength(1);
        for (const period of [
          { from: opened.today, to: null },
          { from: null, to: opened.today },
        ])
          expect(
            valueOf<ReportPage>(
              world.call("dashboard.report.page", {
                id: "service.r01",
                request: { filters: { period } },
              })
            ).total
          ).toBe(1);

        expect(
          refusalOf(world.call("dashboard.report.get", { id: "service.r99" }))
        ).toMatchObject({ code: "NOT_FOUND", reason: "reportNotFound" });
        expect(
          refusalOf(
            world.call("dashboard.report.page", {
              id: "service.r02",
              request: { filters: { nope: 1 } },
            })
          )
        ).toMatchObject({ code: "INVALID", reason: "INVALID_REQUEST" });

        // With users on, a role with the billing key alone sees billing's reports only.
        const db = writer(world);
        const access = createAccessStore(createDataContext(db), {
          permissions: mergePermissions(
            SERVICE_PERMISSIONS,
            WORKFLOW_PERMISSIONS,
            WORK_ORDER_PERMISSIONS
          ),
        });
        access.roles.ensureBuiltins();
        access.users.save({
          name: "Yönetici",
          code: "ADM",
          roleId: builtinRoleId("admin"),
          secretKind: "password",
          secret: "Servis-Parola-2026",
        });
        const clerk = access.users.save({
          name: "Kasa",
          code: "KAS",
          roleId: access.roles.save({
            name: "Kasa",
            permissions: [
              "service.dashboard.read",
              "service.billing.read",
              "service.outputs.read",
            ],
          }).id,
          secretKind: "pin",
          secret: "4826",
        }).id;
        db.close();
        expect(
          valueOf<Catalogue>(
            world.call("dashboard.report.list", {}, clerk)
          ).map((group) => group.module)
        ).toEqual(["billing"]);
        expect(
          refusalOf(
            world.call(
              "dashboard.report.page",
              { id: "service.r16", request: {} },
              clerk
            )
          )
        ).toMatchObject({ code: "FORBIDDEN", reason: "RESTRICTED" });
        expect(
          refusalOf(
            world.call(
              "outputs.render",
              { output: "report", record: "service.r16", params },
              clerk
            )
          )
        ).toMatchObject({ code: "FORBIDDEN", reason: "RESTRICTED" });
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "offers the month and the year before in every report's period",
    () => {
      const world = createTestWorld();
      try {
        const without = valueOf<Catalogue>(world.call("dashboard.report.list"))
          .flatMap((group) => group.reports)
          .filter(({ id }) =>
            valueOf<Opened>(
              world.call("dashboard.report.get", { id })
            ).definition.filters?.some(
              (filter) =>
                filter.type === "dateRange" &&
                filter.quickRanges !== undefined &&
                !["lastMonth", "lastYear"].every((range) =>
                  (filter.quickRanges as readonly string[]).includes(range)
                )
            )
          )
          .map(({ code }) => code);
        expect(without).toEqual([]);
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "leaves out the reports of a module that is off",
    () => {
      const world = createTestWorld({
        modules: [
          "core",
          "party",
          "attachments",
          "messaging",
          "catalog",
          "asset",
          "vehicle",
          "forms",
          "workorder",
          "billing",
          "outputs",
          "transfer",
          "sample",
          "shell",
          "dashboard",
        ],
      });
      try {
        const codes = valueOf<Catalogue>(
          world.call("dashboard.report.list")
        ).flatMap((group) => group.reports.map((each) => each.code));
        expect(codes).not.toContain("R04");
        expect(codes).toContain("R16");
        expect(
          refusalOf(world.call("dashboard.report.get", { id: "service.r04" }))
        ).toMatchObject({ code: "NOT_FOUND" });
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
