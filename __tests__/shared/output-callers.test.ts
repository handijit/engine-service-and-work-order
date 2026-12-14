import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { SERVICE_OUTPUTS } from "@handijitcom/engine-service-and-work-order";
import { describe, expect, it } from "vitest";

const REACT = join(__dirname, "..", "..", "lib", "react");

/** Every screen's source, read once. */
const screens = readdirSync(REACT, { recursive: true })
  .map(String)
  .filter((file) => file.endsWith(".tsx"))
  .map((file) => readFileSync(join(REACT, file), "utf8"))
  .join("\n");

/** Whether a screen asks main for the output, or names it among the slips it prints. */
const hasCaller = (code: string): boolean =>
  screens.includes(`output: "${code}"`) ||
  new RegExp(`(^|\\s)("${code}"|${code}): \\{\\s*name:`, "m").test(screens);

describe("the printed outputs (section 6.4, audit N02)", () => {
  it("prints every wave 1 output from a screen, not only through main's channel", () => {
    // The technicians' commission screen (an optional feature) comes with engine 3.1.
    const later = new Set(["commission-statement"]);
    const missing = Object.keys(SERVICE_OUTPUTS).filter(
      (code) => !later.has(code) && !hasCaller(code)
    );
    expect(missing).toEqual([]);
  });

  it("offers Excel on a screen for every output that writes one", () => {
    const excel = Object.entries(SERVICE_OUTPUTS)
      .filter(([, spec]) => (spec as { excel?: boolean }).excel === true)
      .map(([code]) => code);
    expect(excel.length).toBeGreaterThan(0);
    for (const code of excel) {
      // A screen writes the output's Excel file.
      expect(screens).toMatch(new RegExp(`excel\\(\\{\\s*output: "${code}"`));
    }
  });
});
