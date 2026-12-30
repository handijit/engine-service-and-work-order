import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { expect, it } from "vitest";

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";

import { backupOf } from "../support/backup";
import {
  EARLIER_NOW,
  jobsBefore,
  jobsNow,
  unevenJobs,
  withEarlier,
  writeEarlier,
} from "../support/earlier";
import { setLabour, SLOW, valueOf } from "../support/world";

// The deposit of IE000017 had closed 500 TL of the older IE000002: written on, it stays there.
it.each(["11.0.0", "14.5.2", "16.0.4"])(
  "leaves what a deposit had closed in a file of %s as it was, whatever is done to its job",
  (version) => {
    withEarlier(version, (file) => {
      const world = createTestWorld({ now: () => EARLIER_NOW, file });
      const job = (code: string) => {
        const found = jobsNow(world).find((each) => each.code === code);
        return found as NonNullable<typeof found>;
      };
      try {
        const older = job("IE000002");
        const { id, open } = job("IE000017");
        expect(older).toMatchObject({ total: 158_720, open: 108_720 });
        setLabour(world, id, { name: "Ek işçilik", unitPrice: 1_000_000 });
        const grown = job("IE000017").open;
        expect(grown).toBeGreaterThan(open);
        expect(job("IE000002")).toEqual(older);
        // What is taken for it today is its own.
        valueOf(
          world.call("billing.payment.collect", {
            workOrder: id,
            amount: 20_000,
            method: "cash",
            ownFirst: true,
          })
        );
        expect(job("IE000017").open).toBe(grown - 20_000);
        expect(job("IE000002")).toEqual(older);
        expect(
          valueOf(world.call("workorder.money", { workOrder: id }))
        ).toMatchObject({ received: 20_000, elsewhere: 50_000 });
        expect(unevenJobs(world)).toEqual([]);
      } finally {
        world.close();
      }
    });
  },
  SLOW
);

const matchesOf = (world: TestWorld): number =>
  (
    world.read("SELECT COUNT(*) AS n FROM service_earlier_match") as [
      { n: number },
    ]
  )[0].n;

it("keeps no earlier match in a file that starts today", () => {
  const world = createTestWorld({ now: () => EARLIER_NOW });
  try {
    expect(matchesOf(world)).toBe(0);
  } finally {
    world.close();
  }
});

/** A backup as the earlier version took it: its archive carries that version's file. */
const earlierBackup = async (
  version: string,
  folder: string,
  of: TestWorld
): Promise<string> => {
  const taken = await backupOf({
    ...of,
    directory: folder,
    data: {
      request: async (asked: { type: string; path: string }) => {
        const { manifest } = (await of.data.request(asked as never)) as {
          manifest: object;
        };
        rmSync(asked.path);
        writeEarlier(version, asked.path);
        const db = new DatabaseSync(asked.path, { readOnly: true });
        const [row] = db.prepare("PRAGMA user_version").all() as [
          { user_version: number },
        ];
        db.close();
        return {
          manifest: { ...manifest, schemaVersion: row.user_version },
          attachments: [],
        };
      },
    } as never,
  }).create("manual");
  return taken.path;
};

// The versions of 2.0.0 brought each deposit back to its job: they have none.
it.each([
  ["11.0.0", 1],
  ["14.5.2", 2],
  ["15.1.6", 0],
  ["16.0.4", 2],
])(
  "restores a backup of %s with every job as it was, %i earlier matches kept",
  async (version, matches) => {
    const folder = mkdtempSync(join(tmpdir(), "earlier-backup-"));
    const world = createTestWorld({ now: () => EARLIER_NOW });
    try {
      const path = await earlierBackup(version, folder, world);
      await backupOf(world).restore(path);
      expect(jobsNow(world)).toEqual(jobsBefore(version));
      expect(matchesOf(world)).toBe(matches);
      expect(unevenJobs(world)).toEqual([]);
      expect(world.read("PRAGMA foreign_key_check")).toEqual([]);
      world.restart();
      expect(matchesOf(world)).toBe(matches);
    } finally {
      world.close();
      rmSync(folder, { recursive: true, force: true });
    }
  },
  SLOW
);
