import {
  CalendarBoard,
  KanbanBoard,
  Page,
  WriteButton,
} from "@handijitcom/app-kit/react";
import {
  Button,
  DateField,
  EmptyState,
  Field,
  SegmentedControl,
  Select,
  Table,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useCallback, useEffect, useState } from "react";

import type { ServiceBridge } from "./bridge";
import { operationInvoke, rowsOf, valueOf } from "./bridge";
import { NoticeAlert, reporter } from "./notice";
import type { Notice } from "./notice";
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

/** How long a card has stood in its column: minutes, then hours, then days. */
const waited = (minutes: number): string =>
  minutes < 60
    ? `${String(minutes)} dk`
    : minutes < 24 * 60
      ? `${String(Math.floor(minutes / 60))} sa`
      : `${String(Math.floor(minutes / (24 * 60)))} gün`;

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
  const [notice, setNotice] = useState<Notice | null>(null);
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
    reporter(setNotice)(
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
      <NoticeAlert notice={notice} testId="plan-notice" />
    </section>
  );
};

/**
 * Atölye panosu (`workshop-board`, section 6.1): the open work orders by the sector's stage
 * (`planning.workshopBoard`) or by resource, each with the time it has stood there; by resource
 * a card moves to another resource (`planning.moveCard`), a stage changes only through the work
 * order's own steps.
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
  const [notice, setNotice] = useState<Notice | null>(null);
  const load = useCallback(() => {
    void valueOf<{ columns: { key: string; label: string }[]; cards: Card[] }>(
      operationInvoke(bridge)("planning.workshopBoard", { by })
    ).then(setBoard);
  }, [bridge, by]);
  useEffect(load, [load]);
  return (
    <Page
      title="Atölye panosu"
      testId="workshop-board-page"
      toolbar={
        <SegmentedControl
          label="Sütunlar"
          value={by}
          onChange={setBy}
          options={[
            { value: "status", label: "Aşamaya göre" },
            { value: "resource", label: `${term("resource")} bazında` },
          ]}
        />
      }
    >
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
          meta: waited(card.minutes),
        }))}
        canMove={() =>
          by === "status"
            ? `Aşama, ${lower(term("workOrder"))} adımlarıyla değişir.`
            : null
        }
        onMove={(cardId, columnId) => {
          const card = (board as { cards: Card[] }).cards.find(
            (row) => row.id === cardId
          ) as Card;
          reporter(setNotice)(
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
      <NoticeAlert notice={notice} testId="board-notice" />
    </Page>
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
 * offered to the free ones (`planning.reschedule.suggest`), one click assigning it. app-kit's
 * page: the staff member and the day in its toolbar, the two steps in its actions.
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
  const [rows, setRows] = useState<Suggestion[] | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const tell = reporter(setNotice);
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
  const assign = (row: Suggestion, candidate: Suggestion["candidates"][0]) =>
    tell(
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
    );
  return (
    <Page
      title="Yeniden planlama"
      subtitle={`Gelemeyen ${lower(term("employee"))} işaretlenir, o günkü işleri boştaki ${lower(term("resource.plural"))} arasında yeniden planlanır.`}
      layout="scroll"
      testId="reschedule"
      toolbar={
        <>
          <Field label={term("employee")}>
            {(props) => (
              <Select
                id={props.id}
                label={term("employee")}
                placeholder="Seçin"
                options={staff}
                value={employee}
                onChange={setEmployee}
              />
            )}
          </Field>
          <Field label="Gün">
            {(props) => (
              <DateField
                {...props}
                value={day}
                onChange={(event) => setDay(event.target.value)}
              />
            )}
          </Field>
        </>
      }
      actions={
        <>
          <Button
            variant={UIVariant.SECONDARY}
            size={UISize.SMALL}
            onClick={() => tell(suggest())}
          >
            Adayları göster
          </Button>
          <WriteButton
            variant={UIVariant.PRIMARY}
            size={UISize.SMALL}
            onClick={() =>
              tell(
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
          </WriteButton>
        </>
      }
    >
      <NoticeAlert notice={notice} testId="reschedule-notice" />
      {rows === null || rows.length === 0 ? (
        <EmptyState
          size="sm"
          title={
            rows === null
              ? `${term("employee")} ve günü seçin`
              : "Yeniden planlanacak iş yok"
          }
          description={
            rows === null
              ? "Gelemedi, o günün işlerini boştaki adaylara açar."
              : "Bu personelin o gün planlı işi yok."
          }
        />
      ) : (
        <Table density="compact" aria-label="Yeniden planlanacak işler">
          <thead>
            <tr>
              <th scope="col">{term("workOrder")}</th>
              <th scope="col">Planlı saat</th>
              <th scope="col">Uygun {lower(term("resource.plural"))}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const fits = row.candidates.filter((candidate) => candidate.fits);
              return (
                <tr key={row.workOrder.id}>
                  <td>{row.workOrder.code}</td>
                  <td>
                    {row.startsAt.slice(11)}–{row.endsAt.slice(11)}
                  </td>
                  <td>
                    {fits.length === 0 ? (
                      "Bu saatte boş aday yok."
                    ) : (
                      <span className="hd-service-actions">
                        {fits.map((candidate) => (
                          <WriteButton
                            key={candidate.resource.id}
                            variant={UIVariant.SECONDARY}
                            size={UISize.SMALL}
                            onClick={() => assign(row, candidate)}
                          >
                            {candidate.resource.name}
                          </WriteButton>
                        ))}
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      )}
    </Page>
  );
};

export { DayPlan, Reschedule, WorkshopBoard };
