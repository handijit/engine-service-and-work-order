import { expect, it } from "vitest";

import { movedResources } from "../lib/react/plan-move";

it("keeps who else is on a job moved on the calendar", () => {
  const both = ["ali", "veli"];
  // Moved within a column, into another one, onto the one already there.
  expect(
    movedResources(both, { resourceId: "ali", fromResourceId: "ali" })
  ).toEqual(both);
  expect(
    movedResources(both, { resourceId: "can", fromResourceId: "ali" })
  ).toEqual(["can", "veli"]);
  expect(
    movedResources(both, { resourceId: "veli", fromResourceId: "ali" })
  ).toEqual(["veli"]);
  // A longer one says no column it came from.
  expect(movedResources(both, { resourceId: "veli" })).toEqual(both);
});

it("keeps everyone on a job moved in the month, which has no columns", () => {
  expect(movedResources(["ali", "veli"], {})).toEqual(["ali", "veli"]);
});

it("gives a job from the pool to the one it is dropped on", () => {
  expect(movedResources([], { resourceId: "ali" })).toEqual(["ali"]);
  expect(movedResources([], {})).toEqual([]);
});
