/** One of something (`Qty4`). */
const ONE = 10_000;

/** What of a job's line its labour is read from. */
type LabourLine = {
  readonly kind: string;
  readonly description: string;
  readonly quantity: number;
  readonly unitCode: string | null;
  /** Kuruş, as the line's price is typed. */
  readonly net: number;
};

type JobLabour = {
  /** What the job's labour comes to, in kuruş. */
  readonly net: number;
  /** What the work was, each once; none for a labour of no name. */
  readonly names: readonly string[];
};

const nameOf = ({ description, quantity, unitCode }: LabourLine): string => {
  if (quantity === ONE) return description;
  const count = (quantity / ONE).toLocaleString("tr-TR");
  return unitCode === "HUR"
    ? `${description} (${count} saat)`
    : `${description} × ${count}`;
};

/**
 * A job's labour as it is shown (engine document section 5.2): one name and one amount. The file
 * keeps it as the labour line and a row for each work picked from a card or written by an earlier
 * version, so what the job owes, its prim and its support periods are what they were.
 */
const jobLabour = (lines: readonly LabourLine[], plain: string): JobLabour => {
  const rows = [
    ...lines.filter(({ kind }) => kind === "service"),
    ...lines.filter(({ kind }) => kind === "labour"),
  ];
  return {
    net: rows.reduce((sum, { net }) => sum + net, 0),
    names: [
      ...new Set(
        rows
          .filter(
            ({ kind, description }) =>
              kind === "service" || description !== plain
          )
          .map(nameOf)
      ),
    ],
  };
};

export type { JobLabour, LabourLine };
export { jobLabour };
