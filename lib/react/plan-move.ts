/** Where a job was put on the calendar: the column it landed in and the one it came from. */
type Move = { readonly resourceId?: string; readonly fromResourceId?: string };

/**
 * Who a job is with after it is moved: the one it was taken from gives way to the one it was put
 * on, the others on it stay; a view without columns (the month) moves the day alone.
 */
const movedResources = (
  held: readonly string[],
  { resourceId, fromResourceId = resourceId }: Move
): string[] => {
  if (resourceId === undefined) return [...held];
  if (fromResourceId === undefined || !held.includes(fromResourceId))
    return [resourceId];
  return [
    ...new Set(
      held.map((each) => (each === fromResourceId ? resourceId : each))
    ),
  ];
};

export { movedResources };
