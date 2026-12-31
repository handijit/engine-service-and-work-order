import type { BarItem, ProgramBar } from "@handijitcom/app-kit/program-react";
import type { ServiceProgramProfile } from "@handijitcom/engine-service-and-work-order";
import { termOf } from "@handijitcom/engine-service-and-work-order";

import { homeOf } from "./home-tiles";
import { todayIso } from "./kit";
import type { ServiceRoute } from "./routes";
import {
  countOf,
  isFieldProgram,
  isToGo,
  OPEN_STATES,
  partsTabsOf,
} from "./views";

type Run = Parameters<ProgramBar<ServiceRoute>["read"]>[0];

/** A figure of the bar and the read it comes from: the query of the list it opens. */
type BarFigure = BarItem<ServiceRoute> & {
  readonly from: string;
  readonly input: object;
  readonly pick: (answer: never) => number;
};

const totalOf = ({ total }: { readonly total: number }): number => total;

/**
 * The figures under every screen: the trade's own first (the jobs under way, the tyre sets kept,
 * the day's field jobs), then what is owed, the till, the bank and the parts running out. Each is
 * read from what its list is drawn from.
 */
const barFigures = (profile: ServiceProgramProfile): readonly BarFigure[] => {
  const { tiles, nextUp } = homeOf(profile);
  const term = termOf(profile.terms);
  const own: readonly BarFigure[] =
    nextUp === "storage"
      ? [
          {
            id: "kept",
            label: `Depodaki ${term("custody.plural").toLocaleLowerCase("tr-TR")}`,
            kind: "count",
            open: { view: "storage", tab: "sets" },
            from: "safekeeping.view.list",
            input: { limit: 1 },
            pick: totalOf,
          },
          {
            id: "free",
            label: "Boş göz",
            kind: "count",
            open: { view: "storage", tab: "grid" },
            from: "safekeeping.view.today",
            input: {},
            pick: ({ freeBins }: { readonly freeBins: number }) => freeBins,
          },
          {
            id: "appointments",
            label: "Bugünkü randevu",
            kind: "count",
            open: { view: "workshop", tab: "appointments", isToday: true },
            from: "safekeeping.view.today",
            input: {},
            pick: ({ appointments }: { readonly appointments: number }) =>
              appointments,
          },
        ]
      : tiles.includes("calls.urgent")
        ? [
            {
              id: "field",
              label: "Bugünkü işler",
              kind: "count",
              open: { view: "day-plan", tab: "calendar" },
              from: "field.day",
              input: { day: todayIso() },
              pick: ({
                jobs,
              }: {
                readonly jobs: readonly Parameters<typeof isToGo>[0][];
              }) => jobs.filter(isToGo).length,
            },
            {
              id: "recalls",
              label: "Bakımı gelen",
              kind: "count",
              open: { view: "customers", tab: "recalls" },
              from: "recall.recall:list",
              input: { filters: { status: ["listed", "invited"] }, limit: 1 },
              pick: totalOf,
            },
          ]
        : [
            {
              id: "inside",
              label: isFieldProgram(profile)
                ? "Açık iş"
                : term("workOrder.inProgress"),
              kind: "count",
              open: { view: "work-orders", tab: "open" },
              from: "workorder.view.counts",
              input: {},
              pick: (counts: Readonly<Record<string, number>>) =>
                countOf(counts, OPEN_STATES),
            },
          ];
  return [
    ...own,
    {
      id: "receivables",
      label: "Alacak",
      kind: "money",
      open: { view: "customers", tab: "debtors" },
      from: "billing.receivables",
      input: {},
      pick: ({ amount }: { readonly amount: number }) => amount,
    },
    ...(partsTabsOf(profile).includes("suppliers") && nextUp !== "storage"
      ? [
          {
            id: "payables",
            label: "Borç",
            kind: "money" as const,
            open: { view: "parts", tab: "suppliers" } as const,
            from: "parts.supplier.list",
            input: { limit: 1 },
            pick: ({ owed }: { readonly owed: number }) => owed,
          },
        ]
      : []),
    {
      id: "cash",
      label: "Kasa",
      kind: "money",
      open: { view: "billing", tab: "money", till: "cash" },
      from: "billing.cash.balances",
      input: {},
      pick: ({ cash }: { readonly cash: number }) => cash,
    },
    {
      id: "bank",
      label: "Banka",
      kind: "money",
      open: { view: "billing", tab: "money", till: "bank" },
      from: "billing.cash.balances",
      input: {},
      pick: ({ bank }: { readonly bank: number }) => bank,
    },
    ...(tiles.includes("low-stock") && nextUp !== "storage"
      ? [
          {
            id: "low",
            label: term("part.low"),
            kind: "count" as const,
            open: { view: "parts", tab: "products", isLow: true } as const,
            isWarning: true,
            from: "catalog.product:list",
            input: {
              filters: { kind: ["stock"], "low-stock": true },
              limit: 1,
            },
            pick: totalOf,
          },
        ]
      : []),
  ];
};

/** The bar of a program (`ProgramFrame` `bar`); a figure whose read fails is not known ("—"). */
const programBar = (
  profile: ServiceProgramProfile
): ProgramBar<ServiceRoute> => ({
  items: barFigures(profile).map(
    ({ id, label, kind, open, isWarning = false }) => ({
      id,
      label,
      kind,
      open,
      isWarning,
    })
  ),
  read: async (run: Run) => {
    // The day's figures are the day's it is read on.
    const figures = barFigures(profile);
    // Two figures of one read ask it once.
    const answers = new Map<string, Promise<unknown>>();
    const ask = ({ from, input }: BarFigure): Promise<unknown> => {
      const known = answers.get(from);
      if (known !== undefined) return known;
      const asked = run(from, input).catch(() => null);
      answers.set(from, asked);
      return asked;
    };
    return Object.fromEntries(
      await Promise.all(
        figures.map(async (figure) => {
          const answer = await ask(figure);
          return [
            figure.id,
            answer === null ? null : figure.pick(answer as never),
          ] as const;
        })
      )
    );
  },
});

export { programBar };
