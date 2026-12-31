import { COVERAGE_TYPE_OPTIONS } from "@handijitcom/engine-service-and-work-order";
import { formatDate } from "@handijitcom/ui";
import type { ReactElement } from "react";

import { useService, wallText } from "../kit";
import { faultText } from "./faults";
import type { Fault } from "./faults";

/** The job's own words and choices, as the page reads them. */
type JobOrder = {
  readonly id: string;
  readonly type: string;
  readonly status: string;
  readonly complaint: string | null;
  readonly finding: string | null;
  /** What an earlier version left on the job; a field only where there is one. */
  readonly note: string | null;
  readonly coverage_type: string;
  readonly opened_on: string;
  readonly planned_start: string | null;
};

/** Whose job it is and on what (`workorder.head`). */
type JobHead = {
  readonly customer: { readonly id: string; readonly name: string };
  readonly object: {
    readonly id: string;
    readonly code: string;
    readonly name: string;
  } | null;
  /** The kilometres written on this job; an object without a meter (a phone) has no label. */
  readonly meter: { readonly value: number; readonly day: string } | null;
  readonly meterLabel: string | null;
  readonly meterUnit: string | null;
};

/** What is told of the job itself, all of it changed in "Düzenle". */
type JobAbout = {
  readonly order: JobOrder;
  readonly head: JobHead;
  readonly types: readonly { readonly id: string; readonly name: string }[];
  /** The program's own intake fields' values (a phone's screen lock). */
  readonly fields: Readonly<Record<string, string>>;
  /** The library's code found on the job (the `faults` module). */
  readonly fault: Fault | null;
};

/**
 * What the job was opened with, only to be read: each name over its value, one after the other as
 * they fit. One nothing was written for is left out.
 */
const JobFacts = ({
  order,
  head,
  types,
  fields,
  fault,
  isPlanned,
}: JobAbout & {
  /** Its plan is still ahead of it. */
  readonly isPlanned: boolean;
}): ReactElement => {
  const { profile } = useService();
  const { meter, meterLabel, meterUnit } = head;
  const facts: readonly {
    readonly label: string;
    readonly value: string | null | undefined;
    /** Words, not a figure: they take the room that is left. */
    readonly isText?: boolean;
  }[] = [
    {
      label: "İş türü",
      value: types.find(({ id }) => id === order.type)?.name,
    },
    {
      label: meterLabel ?? "",
      value:
        meterLabel === null || meter === null
          ? null
          : `${meter.value.toLocaleString("tr-TR")} ${meterUnit ?? ""}`.trim(),
    },
    { label: "Açılış", value: formatDate(order.opened_on) },
    {
      label: "Plan",
      value:
        isPlanned && order.planned_start !== null
          ? wallText(order.planned_start)
          : null,
    },
    {
      label: "Ödeme şekli",
      value:
        order.coverage_type === "paid"
          ? null
          : COVERAGE_TYPE_OPTIONS.find(
              ({ value }) => value === order.coverage_type
            )?.label,
    },
    ...(profile.intake?.fields ?? []).map(({ key, label }) => ({
      label,
      value: fields[key],
    })),
    { label: "Şikâyet", value: order.complaint, isText: true },
    { label: "Tespit", value: order.finding, isText: true },
    {
      label: "Arıza kodu",
      value: fault === null ? null : faultText(fault),
      isText: true,
    },
    { label: "İş notu", value: order.note, isText: true },
  ];
  return (
    // Spans: the head's line under the title is one paragraph.
    <span className="hd-service-facts" data-testid="job-facts">
      {facts.map(({ label, value, isText = false }) =>
        (value ?? "") === "" ? null : (
          <span key={label} className={isText ? "is-text" : undefined}>
            <span className="is-label">{label}</span> <span>{value}</span>
          </span>
        )
      )}
    </span>
  );
};

export type { JobAbout, JobHead, JobOrder };
export { JobFacts };
