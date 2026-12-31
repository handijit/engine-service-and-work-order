import { attachmentOps, pairByAngle } from "@handijitcom/domain-attachment";
import type { AttachmentRecords } from "@handijitcom/domain-attachment";
import { WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";
import { COMPARISON_TEMPLATE } from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { jobLock } from "../job-lock";
import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import type { ServiceWorld } from "../world";
import { angleLabels, imagesOf } from "./intake-data";

const entity = z.object({ type: z.string().min(1), id: z.string().min(1) });

/**
 * The records with a job's lock before them: a job that is over takes no file, and none of its
 * files is changed or taken out, until it is opened again.
 */
const lockedRecords = (
  world: ServiceWorld,
  store: AttachmentRecords
): AttachmentRecords => {
  const refuseLocked = jobLock(world);
  const refuse = (type: string, id: string): void => {
    if (type === WORK_ORDER_TYPE) refuseLocked(id);
  };
  const ofDocument =
    <Input extends { documentId: string }, Answer>(
      write: (input: Input) => Answer
    ) =>
    (input: Input): Answer => {
      const document = store.getDocument(input.documentId);
      if (document !== null) refuse(document.entityType, document.entityId);
      return write(input);
    };
  return {
    ...store,
    createDocument: (input) => {
      refuse(input.entity.type, input.entity.id);
      return store.createDocument(input);
    },
    copyDocuments: (input) => {
      refuse(input.to.type, input.to.id);
      return store.copyDocuments(input);
    },
    addVersion: ofDocument(store.addVersion),
    setCurrentVersion: ofDocument(store.setCurrentVersion),
    deleteVersion: ofDocument(store.deleteVersion),
    updateDocument: ofDocument(store.updateDocument),
    setLocked: ofDocument(store.setLocked),
    removeDocument: ofDocument(store.removeDocument),
    restoreDocument: ofDocument(store.restoreDocument),
  };
};

/**
 * The attachments module (`attachments`): domain-attachment's records for main's attachment
 * service (its `attachment-records` channel), the list and the angle comparison of section 5.2.
 * Adding files and the scan inbox are main's work (files, thumbnails): `attachments.add` is main's
 * `attachments:files`. The `comparison` printout pairs a work order's intake and delivery photos by
 * angle (main hands their images in); its head is the work order's, while `workorder` is on.
 */
const attachmentsOperations = (world: ServiceWorld): ModuleOps => {
  const store = world.services.attachments;
  if (world.isModuleOn("attachments"))
    world.registry.outputs.set("comparison", {
      code: "comparison",
      module: "attachments",
      layouts: { A4: COMPARISON_TEMPLATE },
      data: (orderId, company, params) => {
        const labelOf = angleLabels(world.setting("intake.angles"));
        const before = imagesOf(params, ["intake"], labelOf);
        const after = imagesOf(params, ["delivery"], labelOf);
        const head = world.registry.subjects.get(WORK_ORDER_TYPE);
        return {
          ...(head === undefined ? {} : head(orderId)),
          company,
          document: { title: "ONARIM ÖZETİ", subtitle: "" },
          pairs: before.flatMap((photo) => {
            const match = after.find((other) => other.angle === photo.angle);
            return match === undefined
              ? []
              : [
                  {
                    label: photo.label,
                    before: photo.image,
                    after: match.image,
                  },
                ];
          }),
        };
      },
    });
  const handwritten = operationTable(world, "attachments", {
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
  return { ...attachmentOps(lockedRecords(world, store)), ...handwritten };
};

export { attachmentsOperations };
