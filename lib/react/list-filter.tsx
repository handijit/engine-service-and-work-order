import type { Period } from "@handijitcom/app-kit";
import { PeriodPicker } from "@handijitcom/app-kit/react";
import { AppliedFilters } from "@handijitcom/ui";
import type { ReactElement } from "react";

/** The days a list is narrowed to, and which day of its rows they are: "Geliş tarihi: Tümü". */
const PeriodFilter = ({
  label = "Tarih",
  value,
  onChange,
}: {
  readonly label?: string;
  readonly value: Period;
  readonly onChange: (period: Period) => void;
}): ReactElement => (
  <span className="hd-service-period">
    {/* The box has the name for a reader already. */}
    <span aria-hidden="true">{`${label}:`}</span>
    <PeriodPicker value={value} onChange={onChange} label={label} />
  </span>
);

/** The filter a list was opened with (a figure of Bugün), over its rows: one press takes it off. */
const ListFilter = ({
  group,
  label,
  onRemove,
}: {
  readonly group: string;
  readonly label: string;
  readonly onRemove: () => void;
}): ReactElement => (
  <div className="hd-service-filter">
    <AppliedFilters filters={[{ key: group, group, label, onRemove }]} />
  </div>
);

export { ListFilter, PeriodFilter };
