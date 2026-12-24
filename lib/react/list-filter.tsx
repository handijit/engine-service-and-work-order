import { AppliedFilters } from "@handijitcom/ui";
import type { ReactElement } from "react";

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

export { ListFilter };
