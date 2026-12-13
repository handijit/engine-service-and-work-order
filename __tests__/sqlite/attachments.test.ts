import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { createDataContext } from "@handijitcom/data/sqlite";
import { createAttachmentStore } from "@handijitcom/domain-attachment/sqlite";

import { save, SLOW, valueOf, writer } from "../support/world";

const HASH = (digit: string): string => digit.repeat(64);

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
        const all = valueOf<unknown[]>(
          world.call("attachments.list", { entity })
        );
        expect(all).toHaveLength(2);
        expect(
          valueOf<unknown[]>(
            world.call("attachments.list", { entity, tag: "intake" })
          )
        ).toHaveLength(1);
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
