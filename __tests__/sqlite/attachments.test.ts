import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { createDataContext } from "@handijitcom/data/sqlite";
import { createAttachmentStore } from "@handijitcom/domain-attachment/sqlite";

import { deliver, rowOf, save, SLOW, valueOf, writer } from "../support/world";

const HASH = (digit: string): string => digit.repeat(64);

describe("attachments: a job that is over", () => {
  it(
    "takes no file and gives none up until it is opened again",
    () => {
      const world = createTestWorld();
      try {
        const owner = save(world, "party.account", {
          name: "Sahip",
          kind: "individual",
        });
        const { id } = save(world, "workorder.work-order", {
          type: save(world, "workorder.type", { code: "ISLIK", name: "Onarım" })
            .id,
          account: owner.id,
        });
        const entity = { type: "workorder.work_order", id };
        const records = (method: string, input: unknown) =>
          world.call("attachment-records", { method, args: [input] }) as {
            ok: boolean;
            value?: { id: string; version: number };
            error?: { code: string; message: string };
          };
        const paper = (title: string) =>
          records("createDocument", { entity, title });
        const kept = paper("Fiş").value as { id: string; version: number };
        const ref = { documentId: kept.id, version: kept.version };
        deliver(world, id);
        for (const refused of [
          paper("Sonradan"),
          records("removeDocument", ref),
          records("updateDocument", { ...ref, patch: { title: "Başka" } }),
        ])
          expect(JSON.stringify(refused)).toContain("Yeniden aç");
        expect(records("listDocuments", { entity }).value).toHaveLength(1);
        // Nor does a call's paper come onto it; a paper of no job is nobody's lock.
        const call = { type: "party.account", id: owner.id };
        const letter = records("createDocument", {
          entity: call,
          title: "Mektup",
        }).value as { id: string; version: number };
        expect(
          JSON.stringify(records("copyDocuments", { from: call, to: entity }))
        ).toContain("Yeniden aç");
        expect(
          records("removeDocument", {
            documentId: letter.id,
            version: letter.version,
          }).ok
        ).toBe(true);
        expect(
          records("removeDocument", {
            documentId: "01a26e49-0000-7000-8000-000000000000",
            version: 1,
          }).ok
        ).toBe(false);
        const { version } = rowOf(world.call("workorder.work-order:get", id));
        valueOf(
          world.call("workorder.transition", {
            id,
            version,
            transition: "reopen",
          })
        );
        expect(records("removeDocument", ref).ok).toBe(true);
      } finally {
        world.close();
      }
    },
    SLOW
  );
});

describe("attachments: the records main's service keeps, listed and paired by angle", () => {
  it(
    "lists a record's documents by tag and pairs intake and delivery photos",
    () => {
      const world = createTestWorld();
      try {
        const owner = save(world, "party.account", {
          name: "Sahip",
          kind: "individual",
        });
        const entity = { type: "party.account", id: owner.id };
        // What main's attachment service writes when two photos are taken (domain-attachment's store).
        const db = writer(world);
        const store = createAttachmentStore(createDataContext(db));
        for (const [digit, tag] of [
          ["a", "intake"],
          ["b", "delivery"],
        ] as const) {
          store.putFile({
            hash: HASH(digit),
            storedName: `${HASH(digit)}.jpg`,
            size: 10,
            mime: "image/jpeg",
            extension: "jpg",
            kind: "image",
            width: null,
            height: null,
            thumbnail: null,
          });
          store.createDocument({
            entity,
            file: { hash: HASH(digit), fileName: `${tag}.jpg` },
            tag,
            angle: "front",
          });
        }
        db.close();
        expect(
          valueOf<{ angle: string }[]>(
            world.call("attachments.compare", { entity })
          )
        ).toMatchObject([{ angle: "front" }]);
        expect(
          valueOf<unknown[]>(
            world.call("attachments.compare", {
              entity,
              before: "before",
              after: "after",
            })
          )
        ).toEqual([]);
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
