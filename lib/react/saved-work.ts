import { toast } from "@handijitcom/ui";

/** Everything typed on a job's page, saved before it is left or printed; what was refused is said. */
const savedWork = async (work: {
  readonly settled: () => Promise<string | null>;
}): Promise<boolean> => {
  const problem = await work.settled();
  if (problem !== null) toast.error(problem);
  return problem === null;
};

export { savedWork };
