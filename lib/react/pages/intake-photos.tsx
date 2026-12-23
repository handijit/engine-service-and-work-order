import { PhotoDropZone } from "@handijitcom/app-kit/react";
import type { PhotoItem } from "@handijitcom/app-kit/react";
import type { ReactNode } from "react";
import { useState } from "react";

import { useService } from "../kit";

/** A `data:` URL's bytes. */
const bytesOf = (dataUrl: string): Uint8Array => {
  const binary = atob(dataUrl.slice(dataUrl.indexOf(",") + 1));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1)
    bytes[index] = binary.charCodeAt(index);
  return bytes;
};

/**
 * An intake's photos (ux/oto-servis.md 1.5): dropped on its one screen, attached to the record once
 * it is open, each with its optional tag (Ön, Arka … Hasar) as its angle. A photo attached stays
 * attached, so a save that was cut goes on with the others.
 */
const useIntakePhotos = (
  /** The record's type the photos are filed on. */
  type: string,
  testId: string
): {
  /** The drop zone, a cell of the intake's form. */
  readonly zone: ReactNode;
  readonly count: number;
  /** Photos are here that are not on a record yet. */
  readonly isUnsaved: boolean;
  /** Attaches the new ones to the record: null, or the sentence that says what is missing. */
  readonly save: (record: string) => Promise<string | null>;
} => {
  const { bridge } = useService();
  const [photos, setPhotos] = useState<readonly PhotoItem[]>([]);
  const [saved, setSaved] = useState<ReadonlySet<string>>(new Set());
  const fresh = photos.filter((photo) => !saved.has(photo.id));
  const save = async (record: string): Promise<string | null> => {
    if (fresh.length === 0) return null;
    try {
      const { outcomes } = (await bridge.invoke("attachments:photos", {
        entity: { type, id: record },
        tag: "intake",
        photos: fresh.map((photo) => ({
          name: photo.name,
          bytes: bytesOf(photo.dataUrl),
          ...(photo.tag === undefined ? {} : { angle: photo.tag }),
        })),
      })) as { outcomes: { status: string; message?: string }[] };
      setSaved(new Set([...saved, ...fresh.map((photo) => photo.id)]));
      const refused = outcomes.find((each) => each.status === "rejected");
      return refused === undefined
        ? null
        : (refused.message ?? "Bir fotoğraf eklenemedi.");
    } catch {
      return "Fotoğraflar eklenemedi. Dosyaları denetleyip yeniden deneyin.";
    }
  };
  return {
    count: photos.length,
    isUnsaved: fresh.length > 0,
    save,
    zone: (
      <div className="hd-service-wide">
        <PhotoDropZone
          label="Fotoğraf (isteğe bağlı)"
          photos={photos}
          // A photo already attached stays: the zone only adds and tags the new ones.
          onChange={(next) =>
            setPhotos([
              ...photos.filter((photo) => saved.has(photo.id)),
              ...next.filter((photo) => !saved.has(photo.id)),
            ])
          }
          testId={testId}
        />
      </div>
    ),
  };
};

export { useIntakePhotos };
