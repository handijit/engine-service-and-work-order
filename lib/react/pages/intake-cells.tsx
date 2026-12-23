import type { ReactElement, ReactNode } from "react";

/** A field of the intake's form; its key keeps it, and its focus, as others come before it. */
type IntakeCell = { readonly key: string; readonly node: ReactNode };

/** The most fields a row takes. */
const ROW = 5;

/**
 * The intake's fields in full rows (ux/oto-servis.md 1.5): shared out as evenly as they go, the
 * longer rows first, and each row filled to its end, so no row is left half empty whatever the
 * object asks.
 */
const IntakeCells = ({
  cells,
}: {
  readonly cells: readonly IntakeCell[];
}): ReactElement => {
  const rows = Math.ceil(cells.length / ROW);
  const least = Math.floor(cells.length / rows);
  const longer = cells.length % rows;
  /** How many fields the row of a cell has. */
  const widthOf = (index: number): number =>
    index < longer * (least + 1) ? least + 1 : least;
  return (
    <div className="hd-service-cells hd-service-wide">
      {cells.map(({ key, node }, index) => (
        <div key={key} data-of={widthOf(index)}>
          {node}
        </div>
      ))}
    </div>
  );
};

export type { IntakeCell };
export { IntakeCells };
