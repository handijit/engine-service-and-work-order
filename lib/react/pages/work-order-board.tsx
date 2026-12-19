import { KanbanBoard, useNavigation } from "@handijitcom/app-kit/react";
import type { ReactElement } from "react";

import { useLoad, useService } from "../kit";
import type { Load } from "../kit";
import type { ServiceRoute } from "../routes";

/** A card of the board: an open work order in its column and how long it has stood there. */
type BoardCard = {
  readonly id: string;
  readonly version: number;
  readonly code: string;
  readonly account: string;
  readonly object: string | null;
  readonly minutes: number;
  readonly column: string;
};

/** The board as `planning.workshopBoard` answers it, by status. */
type BoardData = {
  readonly columns: readonly { readonly key: string; readonly label: string }[];
  readonly cards: readonly BoardCard[];
};

/** How long a card has stood in its column. */
const waited = (minutes: number): string =>
  minutes < 60
    ? `${String(minutes)} dk`
    : minutes < 24 * 60
      ? `${String(Math.floor(minutes / 60))} sa`
      : `${String(Math.floor(minutes / (24 * 60)))} gün`;

/** The open work orders by status (`planning.workshopBoard`), reloaded with `round`. */
const useWorkOrderBoard = (round: number): Load<BoardData> => {
  const { call } = useService();
  return useLoad(
    () => call<BoardData>("planning.workshopBoard", { by: "status" }),
    [round]
  );
};

/** The cards whose number, customer or object holds the search. */
const boardCards = (
  board: BoardData | null,
  search: string
): readonly BoardCard[] => {
  const query = search.trim().toLocaleLowerCase("tr-TR");
  return (board?.cards ?? []).filter(
    (card) =>
      query === "" ||
      [card.code, card.account, card.object ?? ""].some((text) =>
        text.toLocaleLowerCase("tr-TR").includes(query)
      )
  );
};

/**
 * The board of the open work orders (Atölye's Pano, a work order list's Pano view): a column per
 * status, a card per work order with its object, customer and waiting time; a card opens it.
 */
const WorkOrderBoard = ({
  board,
  cards,
  label,
  testId,
}: {
  readonly board: BoardData | null;
  readonly cards: readonly BoardCard[];
  readonly label: string;
  readonly testId: string;
}): ReactElement => {
  const navigation = useNavigation<ServiceRoute>();
  return (
    <KanbanBoard
      label={label}
      columns={(board?.columns ?? []).map((column) => ({
        id: column.key,
        title: column.label,
        emptyText: "Bu aşamada iş yok",
      }))}
      cards={cards.map((card) => ({
        id: card.id,
        columnId: card.column,
        title: card.code,
        subtitle: [card.object, card.account].filter(Boolean).join(" · "),
        meta: `${waited(card.minutes)} bu aşamada`,
      }))}
      onOpen={(id) => navigation.navigate({ view: "work-order", id })}
      testId={testId}
    />
  );
};

export type { BoardCard, BoardData };
export { boardCards, useWorkOrderBoard, WorkOrderBoard };
