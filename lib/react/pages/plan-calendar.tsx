import { useNavigation } from "@handijitcom/app-kit/react";
import type { CalendarBoard } from "@handijitcom/app-kit/react";
import { calendarDays } from "@handijitcom/app-kit";
import { toast } from "@handijitcom/ui";
import type { ComponentProps } from "react";
import { useState } from "react";

import { sayError, todayIso, useLoad, useService } from "../kit";
import type { Load } from "../kit";
import { movedResources } from "../plan-move";
import type { ServiceRoute } from "../routes";

/** The plan of the days a calendar shows (`planning.board`). */
type Board = {
  readonly resources: readonly { readonly id: string; readonly name: string }[];
  readonly items: readonly {
    readonly ownerId: string;
    /** What holds the time: a work order's plan entry or an appointment. */
    readonly ownerType: string;
    readonly workOrder: string | null;
    readonly resourceId: string;
    readonly startsAt: string;
    readonly endsAt: string;
    readonly title: string | null;
  }[];
  readonly pool: readonly {
    readonly id: string;
    readonly code: string;
    readonly account: string;
  }[];
};

/** What a page lays a plan's calendar out with. */
type PlanCalendar = {
  /** The calendar's props but its label and test id. */
  readonly board: Omit<
    ComponentProps<typeof CalendarBoard>,
    "label" | "testId"
  >;
  /** The plan's load: its entries count a tab, its failure is the page's. */
  readonly plan: Load<Board>;
};

/** domain-scheduling's holding of an appointment on the plan. */
const APPOINTMENT_HOLDING = "scheduling.appointment";

/** Minutes between two wall-clock times. */
const minutesOf = (start: string, end: string): number =>
  Math.max(
    1,
    Math.round((Date.parse(`${end}Z`) - Date.parse(`${start}Z`)) / 60_000)
  );

/**
 * The plan of the people by day in whole hours (ux/oto-servis.md 1.6), for app-kit's
 * `CalendarBoard`: a job of the pool dropped on an hour is planned there, a planned job moved or
 * stretched is planned again, a job opens its work order and an appointment its page's dialog.
 * Atölye's calendar takes every job; Gün planı's the field jobs (`flow`). Read on every
 * tab, for its count.
 */
const usePlanCalendar = ({
  flow,
  round,
  onChanged,
  onAppointmentOpen,
}: {
  readonly flow?: "workshop" | "field";
  /** Read again when it changes (the page saved something). */
  readonly round: number;
  /** After a job is planned or moved. */
  readonly onChanged: () => void;
  /** An appointment opened on the calendar (Atölye's dialog); none, it does not open. */
  readonly onAppointmentOpen?: (id: string) => void;
}): PlanCalendar => {
  const { call, lower } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const [date, setDate] = useState(todayIso);
  const [view, setView] = useState<"day" | "week" | "month">("day");
  // The plan of every day the calendar shows (a week's seven, a month's grid), so a job moved to
  // the next day stays in view (G9).
  const days = calendarDays(view, date, todayIso());
  const from = days[0]?.date ?? date;
  const to = days.at(-1)?.date ?? date;
  const plan = useLoad(
    () =>
      call<Board>("planning.board", {
        from,
        to,
        ...(flow === undefined ? {} : { flow }),
      }),
    [from, to, flow, round]
  );
  const assign = async (
    workOrder: string,
    slot: {
      start: string;
      end: string;
      resourceId?: string;
      fromResourceId?: string;
    }
  ): Promise<void> => {
    const resources = movedResources(
      (plan.data?.items ?? [])
        .filter((item) => item.workOrder === workOrder)
        .map((item) => item.resourceId),
      slot
    );
    if (resources.length === 0) {
      toast.error(
        `Gün ya da hafta görünümünde bir ${lower("resource")} sütununa bırakın.`
      );
      return;
    }
    try {
      await call("planning.assign", {
        workOrder,
        resources,
        startsAt: slot.start,
        durationMin: minutesOf(slot.start, slot.end),
      });
      toast.success("Planlandı.");
    } catch (error) {
      toast.error(sayError(error));
    }
    onChanged();
  };
  return {
    plan,
    board: {
      // Hour slots (ux/oto-servis.md 1.6): a job is planned in whole hours.
      slotMinutes: 60,
      view,
      onViewChange: setView,
      date,
      onDateChange: setDate,
      today: todayIso(),
      resources: (plan.data?.resources ?? []).map((resource) => ({
        id: resource.id,
        label: resource.name,
      })),
      events: (plan.data?.items ?? []).map((item) => ({
        id: item.workOrder ?? item.ownerId,
        title: item.title ?? "",
        start: item.startsAt,
        end: item.endsAt,
        resourceId: item.resourceId,
        isLocked: item.workOrder === null,
      })),
      pool: (plan.data?.pool ?? []).map((card) => ({
        id: card.id,
        title: card.code,
        detail: card.account,
      })),
      onPoolDrop: (id, slot) => void assign(id, slot),
      onEventChange: (change) => void assign(change.id, change),
      onEventOpen: (id) => {
        const item = plan.data?.items.find(
          (each) => (each.workOrder ?? each.ownerId) === id
        );
        if (item?.workOrder != null)
          navigation.navigate({ view: "work-order", id });
        else if (item?.ownerType === APPOINTMENT_HOLDING)
          onAppointmentOpen?.(id);
      },
    },
  };
};

export type { Board, PlanCalendar };
export { usePlanCalendar };
