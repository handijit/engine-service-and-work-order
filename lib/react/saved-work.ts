/** Everything typed on a job's page, saved before it is left or printed; what was refused is said. */
const savedWork = async (work: {
  readonly settled: () => Promise<string | null>;
  readonly say: (problem: string | null) => void;
}): Promise<boolean> => {
  const problem = await work.settled();
  work.say(problem);
  return problem === null;
};

export { savedWork };
