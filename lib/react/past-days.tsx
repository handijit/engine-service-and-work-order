import { Checkbox } from "@handijitcom/ui";
import type { ReactElement, ReactNode } from "react";
import { useState } from "react";

import { DayField, fieldError, todayIso } from "./kit";

/** The days of a job written after its day, as the operations take them. */
type PastDays = {
  readonly receivedOn?: string;
  readonly deliveredOn?: string;
};

/**
 * "Kabul tarihi" (ux/oto-servis.md 1.5): today, or a day before it; on a past day the job may be over
 * already, with the day it was handed over. The three stand in a row of their own, so nothing
 * else moves as they come.
 */
const usePastDays = ({
  label,
  lead,
  overLabel,
  overDayLabel,
  isReadOnly = false,
  isClose = false,
  error = null,
}: {
  readonly label: string;
  /** A field that stands before the day, in its row. */
  readonly lead?: ReactNode;
  /** The tick of a job already over; none where a past day only dates the record. */
  readonly overLabel?: string;
  readonly overDayLabel?: string;
  readonly isReadOnly?: boolean;
  /** Narrower columns, in a dialog. */
  readonly isClose?: boolean;
  readonly error?: unknown;
}): {
  readonly fields: ReactElement;
  /** What the operation takes: nothing for a job of today. */
  readonly days: PastDays;
  readonly isTouched: boolean;
  /** What is missing, or null. */
  readonly problem: string | null;
} => {
  const today = todayIso();
  const [receivedOn, setReceivedOn] = useState(today);
  const [deliveredOn, setDeliveredOn] = useState<string | null>(null);
  const isPast = receivedOn !== "" && receivedOn < today;
  const isOver = isPast && deliveredOn !== null;
  return {
    days: {
      ...(receivedOn === today ? {} : { receivedOn }),
      ...(isOver ? { deliveredOn } : {}),
    },
    isTouched: receivedOn !== today,
    problem:
      receivedOn === "" || (isOver && deliveredOn === "")
        ? "Tarihi seçin."
        : null,
    fields: (
      <div
        className={`hd-service-wide hd-service-fields${isClose ? " hd-service-fields--close" : ""}`}
      >
        {lead}
        <DayField
          label={label}
          value={receivedOn}
          max={today}
          readOnly={isReadOnly}
          error={fieldError(error, "receivedOn")}
          onChange={setReceivedOn}
        />
        {isPast && overLabel !== undefined ? (
          <div className="hd-service-tick">
            <Checkbox
              label={overLabel}
              checked={isOver}
              onChange={(event) =>
                setDeliveredOn(event.target.checked ? receivedOn : null)
              }
              disabled={isReadOnly}
              testId="past-over"
            />
          </div>
        ) : null}
        {isOver ? (
          <DayField
            label={overDayLabel ?? ""}
            value={deliveredOn}
            max={today}
            readOnly={isReadOnly}
            error={fieldError(error, "deliveredOn")}
            onChange={setDeliveredOn}
          />
        ) : null}
      </div>
    ),
  };
};

export type { PastDays };
export { usePastDays };
