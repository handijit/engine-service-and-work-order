import { attachmentOps, pairByAngle } from "@handijitcom/domain-attachment";
import { z } from "zod";

import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import type { ServiceWorld } from "../world";

const entity = z.object({ type: z.string().min(1), id: z.string().min(1) });

/**
 * The attachments module (`attachments`): domain-attachment's records for main's attachment
 * service (its `attachment-records` channel), the list and the angle comparison of section 5.2.
 * Adding files and the scan inbox are main's work (files, thumbnails): `attachments.add` and
 * `attachments.scanInbox` come with the shell (M1b).
 */
const attachmentsOperations = (world: ServiceWorld): ModuleOps => {
  const store = world.services.attachments;
  const handwritten = operationTable(world, "attachments", {
    "attachments.list": operation({
      input: z.object({ entity, tag: z.string().optional() }),
      run: ({ entity: owner, tag }) =>
        store.listDocuments({
          entity: owner,
          ...(tag === undefined ? {} : { tag }),
        } as never),
    }),
    "attachments.compare": operation({
      input: z.object({
        entity,
        before: z.string().optional(),
        after: z.string().optional(),
      }),
      run: ({ entity: owner, before, after }) =>
        pairByAngle(store.listDocuments({ entity: owner } as never), {
          ...(before === undefined ? {} : { before }),
          ...(after === undefined ? {} : { after }),
        }),
    }),
  });
  return { ...attachmentOps(store), ...handwritten };
};

export { attachmentsOperations };
