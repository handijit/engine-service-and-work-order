import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { auditDialogs } from "@handijitcom/engine-kit/testing";
import { expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../lib/react");

it("every dialog keeps what is typed in it", () => {
  const pages = Object.fromEntries(
    readdirSync(ROOT, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".tsx"))
      .map((file) => [file, readFileSync(join(ROOT, file), "utf8")])
  );
  expect(Object.keys(pages).length).toBeGreaterThan(20);
  // e-invoice's dialog is a sheet to copy from: its values are shown, none is typed.
  expect(auditDialogs({ pages, reads: ["pages/e-invoice.tsx"] })).toEqual([]);
});
