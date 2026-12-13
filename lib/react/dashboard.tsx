import { Alert, Button, SectionHeader, Stat } from "@handijitcom/ui";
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
  if (card.result === undefined || card.result.status === "failed") return "–";
  const values = card.result.rows[0]?.values ?? {};
  return "amount" in values
    ? money(Number(values.amount))
    : String(values.count ?? 0);
};

/** A list row in words: its values that say something, joined. */
const lineOf = (values: Readonly<Record<string, unknown>>): string =>
  Object.values(values)
    .filter((value) => value !== null && value !== "")
    .map(String)
    .join(" · ");

const TileList = ({
  card,
  onOpen,
}: {
  card: TileCard;
  onOpen: (view: string) => void;
}): ReactElement => (
  <div aria-label={card.title}>
    <SectionHeader
      title={card.title}
      size="sm"
      as="h3"
      action={
        card.link === null ? undefined : (
          <Button onClick={() => onOpen(card.link as string)}>Aç</Button>
        )
      }
    />
    {card.result === undefined ? null : card.result.status === "failed" ? (
      <Alert>{card.result.message}</Alert>
    ) : card.result.rows.length === 0 ? (
      <p>Kayıt yok.</p>
    ) : (
      <ul>
        {card.result.rows.map((row) => (
          <li key={row.key}>{lineOf(row.values)}</li>
        ))}
      </ul>
    )}
  </div>
);

/**
 * Pano (`dashboard`, section 6.1): the four figures the modules registered (ui `Stat`), today's
 * plan and the attention list; a tile that leads somewhere opens its screen.
 */
const Dashboard = ({
  bridge,
  onOpen,
}: {
  readonly bridge: ServiceBridge;
  readonly onOpen: (view: string) => void;
}): ReactElement => {
  const [tiles, setTiles] = useState<Tiles | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    void valueOf<Tiles>(operationInvoke(bridge)("dashboard.tiles", {})).then(
      setTiles,
      (error: Error) => setNotice(error.message)
    );
  }, [bridge]);
  if (notice !== null) return <Alert>{notice}</Alert>;
  if (tiles === null) return <p>Pano okunuyor…</p>;
  return (
    <section aria-label="Pano">
      <div>
        {tiles.figures.map((card) => (
          <div key={card.id}>
            <Stat
              label={card.title}
              value={figureOf(card)}
              {...(card.description === null
                ? {}
                : { description: card.description })}
            />
            {card.link === null ? null : (
              <Button onClick={() => onOpen(card.link as string)}>
                {card.title}: aç
              </Button>
            )}
          </div>
        ))}
      </div>
      {tiles.today.map((card) => (
        <TileList key={card.id} card={card} onOpen={onOpen} />
      ))}
      <SectionHeader title="İlgilenilmesi gerekenler" as="h2" size="sm" />
      {tiles.attention.length === 0 ? (
        <p>Şimdilik bekleyen bir şey yok.</p>
      ) : (
        tiles.attention.map((card) => (
          <TileList key={card.id} card={card} onOpen={onOpen} />
        ))
      )}
    </section>
  );
};

export { Dashboard };
