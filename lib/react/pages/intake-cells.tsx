import type { ReactElement, ReactNode } from "react";

/** A field of the intake's form; its key keeps it, and its focus, as others come before it. */
type IntakeCell = { readonly key: string; readonly node: ReactNode };

/** The most fields a row takes. */
const ROW = 5;

/**
 * The intake's fields (ux/oto-servis.md 1.5): each group starts on a row of its own and is shared out
 * as evenly as it goes, every row filled to its end.
 */
const IntakeCells = ({
  groups,
}: {
  readonly groups: readonly (readonly IntakeCell[])[];
}): ReactElement => (
  <div className="hd-service-cells hd-service-wide">
    {groups.flatMap((cells) => {
      const rows = Math.ceil(cells.length / ROW);
      const least = Math.floor(cells.length / rows);
      const longer = cells.length % rows;
      return cells.map(({ key, node }, index) => (
        // How many fields the row of a cell has.
        <div
          key={key}
          data-of={index < longer * (least + 1) ? least + 1 : least}
        >
          {node}
        </div>
      ));
    })}
  </div>
);

export type { IntakeCell };
export { IntakeCells };
