import { messageOf } from "@handijitcom/app-kit";
import { Dashboard as AppKitDashboard, Page } from "@handijitcom/app-kit/react";
import type { DashboardTile } from "@handijitcom/app-kit/react";
import { Alert, Heading, Text } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useEffect, useState } from "react";

import type { ServiceBridge } from "./bridge";
import { operationInvoke, valueOf } from "./bridge";
import { money } from "./format";

/** A tile's rows (report's `DashboardTileResult`), or why it failed. */
type TileResult =
  | {
      readonly status: "ok";
      readonly rows: readonly {
        readonly key: string;
        readonly values: Readonly<Record<string, unknown>>;
      }[];
    }
  | { readonly status: "failed"; readonly message: string };

/** A tile as `dashboard.tiles` answers it. */
type TileCard = {
  readonly id: string;
  readonly title: string;
  readonly description: string | null;
  readonly link: string | null;
  readonly result?: TileResult;
};

type Tiles = {
  readonly figures: readonly TileCard[];
  readonly today: readonly TileCard[];
  readonly attention: readonly TileCard[];
};

/** A figure's value: a money column (`amount`, kuruş) as lira, a count as it is. */
const figureOf = (card: TileCard): string => {
  // app-kit's box asks its content in every state; it shows it only once read.
  if (card.result?.status !== "ok") return "–";
  const values = card.result.rows[0]?.values ?? {};
  return "amount" in values
    ? money(Number(values.amount))
    : String(values.count ?? 0);
};

/** A day or an instant as people read it ("22.08.2026", "14.12.2026 14:12"); else as it is. */
const shownValue = (value: unknown): string => {
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text))
    return text.split("-").reverse().join(".");
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text))
    return new Intl.DateTimeFormat("tr-TR", {
      dateStyle: "short",
      timeStyle: "short",
      timeZone: "Europe/Istanbul",
    }).format(Date.parse(text));
  return text;
};

/** A list row in words: its values that say something, joined. */
const lineOf = (values: Readonly<Record<string, unknown>>): string =>
  Object.values(values)
    .filter((value) => value !== null && value !== "")
    .map(shownValue)
    .join(" · ");

/** A list tile's rows in words, one a line. */
const TileRows = ({ card }: { card: TileCard }): ReactElement => (
  <ul className="hd-service-lines">
    {/* Drawn only once the box has its rows (its states come first). */}
    {(card.result as Extract<TileResult, { status: "ok" }>).rows.map((row) => (
      <li key={row.key}>{lineOf(row.values)}</li>
    ))}
  </ul>
);

/** A tile's own states for app-kit's box: a failure's sentence, no rows, not read. */
const statesOf = (card: TileCard) => ({
  isLoading: card.result === undefined,
  error: card.result?.status === "failed" ? card.result.message : null,
  isEmpty: card.result?.status === "ok" && card.result.rows.length === 0,
});

/**
 * Pano (`dashboard`, section 6.1, audit E11): app-kit's `pano` pattern, the four figures the
 * modules registered side by side , today's plan and the attention list as wider
 * boxes; a box that leads somewhere opens its screen from its title (Enter on the box too).
 */
const Dashboard = ({
  bridge,
  onOpen,
}: {
  readonly bridge: ServiceBridge;
  readonly onOpen: (view: string) => void;
}): ReactElement => {
  const [tiles, setTiles] = useState<Tiles | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    void valueOf<Tiles>(operationInvoke(bridge)("dashboard.tiles", {})).then(
      (value) => {
        setError(null);
        setTiles(value);
      },
      (failure: unknown) => setError(messageOf(failure))
    );
  }, [bridge, round]);
  const reload = (): void => setRound((current) => current + 1);
  const opener = (card: TileCard) =>
    card.link === null ? {} : { onOpen: () => onOpen(card.link as string) };
  const boxes: DashboardTile[] =
    tiles === null
      ? []
      : [
          ...tiles.figures.map((card): DashboardTile => ({
            id: card.id,
            title: card.title,
            ...opener(card),
            error: statesOf(card).error,
            isLoading: card.result === undefined,
            // The box names the figure; its body is the value and its context.
            render: () => (
              <>
                <Heading level={4} size="xl">
                  {figureOf(card)}
                </Heading>
                {card.description === null ? null : (
                  <Text variant="caption" tone="secondary">
                    {card.description}
                  </Text>
                )}
              </>
            ),
          })),
          ...[...tiles.today, ...tiles.attention].map(
            (card): DashboardTile => ({
              id: card.id,
              title: card.title,
              span: 2,
              ...opener(card),
              ...statesOf(card),
              empty: { title: "Kayıt yok." },
              render: () => <TileRows card={card} />,
            })
          ),
        ];
  return (
    <Page title="Pano" layout="scroll" testId="dashboard">
      {tiles !== null &&
      tiles.today.length === 0 &&
      tiles.attention.length === 0 ? (
        <Alert tone="info">Şimdilik ilgilenilmesi gereken bir şey yok.</Alert>
      ) : null}
      <AppKitDashboard
        tiles={boxes}
        isLoading={tiles === null && error === null}
        error={error}
        onRetry={reload}
        onRefresh={reload}
        empty={{ title: "Panoda gösterilecek kutu yok." }}
      />
    </Page>
  );
};

export { Dashboard };
