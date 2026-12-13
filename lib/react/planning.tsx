import { CalendarBoard, KanbanBoard } from "@handijitcom/app-kit/react";
import {
  Alert,
  Button,
  Input,
  SegmentedControl,
  Select,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useCallback, useEffect, useState } from "react";

import type { ServiceBridge } from "./bridge";
import { operationInvoke, rowsOf, valueOf } from "./bridge";
import { lower, useTerm } from "./terms";

type Card = {
  id: string;
  version: number;
  code: string;
  account: string;
  object: string | null;
  minutes: number;
  column: string;
};
type Board = {
  resources: { id: string; name: string }[];
  items: {
    ownerId: string;
    workOrder: string | null;
    resourceId: string;
    startsAt: string;
    endsAt: string;
    title: string | null;
  }[];
  pool: Card[];
};

/** Minutes between two wall-clock times (`YYYY-MM-DDTHH:MM`). */
const minutesOf = (start: string, end: string): number =>
  Math.max(
    1,
    Math.round((Date.parse(`${end}Z`) - Date.parse(`${start}Z`)) / 60_000)
  );

/** A refusal's sentence shown; the work's own message otherwise. */
const tell =
  (setNotice: (text: string) => void) =>
  (work: Promise<string>): void => {
    void work.then(setNotice, (error: Error) => setNotice(error.message));
  };

/**
 * Gün planı ve randevu (`day-plan`, section 6.1, F4): the resources' day on app-kit's calendar
 * board, the pool of unplanned work beside it; a card dropped on a resource's hour assigns the
 * work order there (`planning.assign`), an item moved is assigned again.
 */
const DayPlan = ({
  bridge,
  today,
}: {
  readonly bridge: ServiceBridge;
  readonly today: string;
}): ReactElement => {
  const invoke = operationInvoke(bridge);
  const [date, setDate] = useState(today);
  const [view, setView] = useState<"day" | "week" | "month">("day");
  const [board, setBoard] = useState<Board | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const load = useCallback(() => {
    void valueOf<Board>(
      operationInvoke(bridge)("planning.board", { from: date, to: date })
    ).then(setBoard);
  }, [bridge, date]);
  useEffect(load, [load]);
  const assign = (
    workOrder: string,
    slot: { start: string; end: string; resourceId?: string }
  ) =>
    tell(setNotice)(
      valueOf(
        invoke("planning.assign", {
          workOrder,
          resources: [slot.resourceId],
          startsAt: slot.start,
          durationMin: minutesOf(slot.start, slot.end),
        })
      ).then(() => {
        load();
        return "Planlandı.";
      })
    );
  return (
    <section aria-label="Gün planı">
      <CalendarBoard
        label="Gün planı"
        view={view}
        onViewChange={setView}
        date={date}
        onDateChange={setDate}
        today={today}
        isLoading={board === null}
        resources={(board?.resources ?? []).map((resource) => ({
          id: resource.id,
          label: resource.name,
        }))}
        events={(board?.items ?? []).map((item) => ({
          // A work order's plan moves; an appointment is changed on its own screen.
          id: item.workOrder ?? item.ownerId,
          title: item.title ?? "",
          start: item.startsAt,
          end: item.endsAt,
          resourceId: item.resourceId,
          isLocked: item.workOrder === null,
        }))}
        pool={(board?.pool ?? []).map((card) => ({
          id: card.id,
          title: card.code,
          detail: card.account,
        }))}
        onPoolDrop={assign}
        onEventChange={(change) => assign(change.id, change)}
        testId="day-plan"
      />
      {notice === null ? null : (
        <Alert data-testid="plan-notice">{notice}</Alert>
      )}
    </section>
  );
};

/**
 * Atölye panosu (`workshop-board`, section 6.1): the open work orders by state or by resource,
 * each with the time it has stood there; by resource a card moves to another resource
 * (`planning.moveCard`), a state changes only through the work order's own steps.
 */
const WorkshopBoard = ({
  bridge,
}: {
  readonly bridge: ServiceBridge;
}): ReactElement => {
  const term = useTerm();
  const invoke = operationInvoke(bridge);
  const [by, setBy] = useState<"status" | "resource">("status");
  const [board, setBoard] = useState<{
    columns: { key: string; label: string }[];
    cards: Card[];
  } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const load = useCallback(() => {
    void valueOf<{ columns: { key: string; label: string }[]; cards: Card[] }>(
      operationInvoke(bridge)("planning.workshopBoard", { by })
    ).then(setBoard);
  }, [bridge, by]);
  useEffect(load, [load]);
  return (
    <section aria-label="Atölye panosu">
      <SegmentedControl
        label="Sütunlar"
        value={by}
        onChange={setBy}
        options={[
          { value: "status", label: "Duruma göre" },
          { value: "resource", label: "Kaynağa göre" },
        ]}
      />
      <KanbanBoard
        label="Atölye panosu"
        isLoading={board === null}
        columns={(board?.columns ?? []).map((column) => ({
          id: column.key,
          title: column.label,
        }))}
        cards={(board?.cards ?? []).map((card) => ({
          id: card.id,
          columnId: card.column,
          title: card.code,
          subtitle: [card.object, card.account].filter(Boolean).join(" · "),
          meta: `${String(card.minutes)} dk`,
        }))}
        canMove={() =>
          by === "status"
            ? `Durum, ${lower(term("workOrder"))} adımlarıyla değişir.`
            : null
        }
        onMove={(cardId, columnId) => {
          const card = (board as { cards: Card[] }).cards.find(
            (row) => row.id === cardId
          ) as Card;
          tell(setNotice)(
            valueOf(
              invoke("planning.moveCard", {
                workOrder: card.id,
                version: card.version,
                resource: columnId,
              })
            ).then(() => {
              load();
              return `${term("resource")} değişti.`;
            })
          );
        }}
        testId="workshop-board"
      />
      {notice === null ? null : (
        <Alert data-testid="board-notice">{notice}</Alert>
      )}
    </section>
  );
};

type Suggestion = {
  workOrder: { id: string; code: string };
  startsAt: string;
  endsAt: string;
  candidates: { resource: { id: string; name: string }; fits: boolean }[];
};

/**
 * Yeniden planlama (`reschedule`, section 6.1): a staff member who could not come is marked
 * away for the day (`staff.availability.markAbsent`), and each of their work orders that day is
 * offered to the free ones (`planning.reschedule.suggest`), one click assigning it.
 */
const Reschedule = ({
  bridge,
  today,
}: {
  readonly bridge: ServiceBridge;
  readonly today: string;
}): ReactElement => {
  const term = useTerm();
  const invoke = operationInvoke(bridge);
  const [staff, setStaff] = useState<{ value: string; label: string }[]>([]);
  const [employee, setEmployee] = useState<string | null>(null);
  const [day, setDay] = useState(today);
  const [rows, setRows] = useState<Suggestion[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    void rowsOf<{ id: string; name: string }>(
      operationInvoke(bridge)("staff.employee:list", { limit: 200 })
    ).then((rows) =>
      setStaff(rows.map((row) => ({ value: row.id, label: row.name })))
    );
  }, [bridge]);
  const suggest = async (): Promise<string> => {
    const found = await valueOf<Suggestion[]>(
      invoke("planning.reschedule.suggest", { employee, day })
    );
    setRows(found);
    return found.length === 0
      ? "Bu gün planlı işi yok."
      : `${String(found.length)} iş yeniden planlanacak.`;
  };
  return (
    <section aria-label="Yeniden planlama">
      <Select
        label={term("employee")}
        options={staff}
        value={employee}
        onChange={setEmployee}
      />
      <Input
        aria-label="Gün"
        type="date"
        value={day}
        onChange={(event) => setDay(event.target.value)}
      />
      <Button
        onClick={() =>
          tell(setNotice)(
            valueOf(
              invoke("staff.availability.markAbsent", {
                employee,
                from: day,
                to: day,
              })
            ).then(suggest)
          )
        }
      >
        Gelemedi
      </Button>
      <Button onClick={() => tell(setNotice)(suggest())}>
        Adayları göster
      </Button>
      <ul>
        {rows.map((row) => (
          <li key={row.workOrder.id}>
            {row.workOrder.code} · {row.startsAt}
            {row.candidates
              .filter((candidate) => candidate.fits)
              .map((candidate) => (
                <Button
                  key={candidate.resource.id}
                  onClick={() =>
                    tell(setNotice)(
                      valueOf(
                        invoke("planning.assign", {
                          workOrder: row.workOrder.id,
                          resources: [candidate.resource.id],
                          startsAt: row.startsAt,
                          durationMin: minutesOf(row.startsAt, row.endsAt),
                        })
                      ).then(
                        () =>
                          `${row.workOrder.code} ${candidate.resource.name} adına planlandı.`
                      )
                    )
                  }
                >
                  {candidate.resource.name}
                </Button>
              ))}
          </li>
        ))}
      </ul>
      {notice === null ? null : (
        <Alert data-testid="reschedule-notice">{notice}</Alert>
      )}
    </section>
  );
};

export { DayPlan, Reschedule, WorkshopBoard };
