import { defaultFeaturesOf } from "@handijitcom/engine-service-and-work-order";
import { describe, expect, it } from "vitest";

const feature = (id: string, isDefaultOn: boolean) => ({
  id,
  label: id,
  description: id,
  isDefaultOn,
});

describe("the features a new company starts with", () => {
  it("are the profile's features on by default, for main to hold", () => {
    // Guard: main builds a switched feature on these, so switching Usta primi on in a new
    // company keeps Lastik oteli on (the defaults were lost when main started from none).
    expect(
      defaultFeaturesOf({
        features: [
          feature("safekeeping", true),
          feature("commission", false),
          feature("feedback", false),
        ],
      })
    ).toEqual(["safekeeping"]);
    expect(defaultFeaturesOf({ features: [] })).toEqual([]);
  });
});
