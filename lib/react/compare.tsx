import { Page } from "@handijitcom/app-kit/react";
import {
  Alert,
  Button,
  Card,
  CardBody,
  CardMedia,
  Field,
  Input,
  SectionHeader,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useCallback, useEffect, useState } from "react";

import type { ServiceBridge } from "./bridge";
import { operationInvoke, rowsOf, valueOf } from "./bridge";
import { lower, useTerm } from "./terms";

/** A photo of a pair (domain-attachment's document, the fields the screen reads). */
type Photo = { readonly id: string; readonly title: string };

/** An angle's intake and delivery photos (`intake.compare`), with the angle's label. */
type Pair = {
  readonly angle: string;
  readonly label: string;
  readonly before: Photo | null;
  readonly after: Photo | null;
};

type Order = { readonly id: string; readonly code: string };

/** A document's preview as main answers it (`attachments:preview`). */
type Preview = {
  readonly image: string | null;
  readonly thumbnail: string | null;
  readonly error: string | null;
};

/** A photo of the pair: its image, else why there is none. */
const PhotoCard = ({
  caption,
  photo,
  image,
}: {
  readonly caption: string;
  readonly photo: Photo | null;
  readonly image: string | null | undefined;
}): ReactElement => (
  <Card>
    {photo !== null && typeof image === "string" ? (
      <CardMedia ratio={4 / 3} fit="contain">
        <img src={image} alt={`${caption}: ${photo.title}`} />
      </CardMedia>
    ) : null}
    <CardBody>
      <p>
        {caption}
        {photo === null
          ? ": fotoğraf yok"
          : image === undefined
            ? ": yükleniyor…"
            : image === null
              ? ": görüntülenemiyor"
              : ""}
      </p>
    </CardBody>
  </Card>
);

/**
 * Öncesi ve sonrası (section 6.4 `comparison`): a work order's intake and delivery photos side
 * by side by angle (`intake.compare`), each drawn from main's preview of the attachment
 * (`attachments:preview`); the comparison printed or saved as a PDF (`outputs:print`,
 * `outputs:pdf` of `comparison`). A work order is found by its number, or opened with its id.
 */
const Compare = ({
  bridge,
  workOrder,
}: {
  readonly bridge: ServiceBridge;
  readonly workOrder?: string | undefined;
}): ReactElement => {
  const term = useTerm();
  const invoke = operationInvoke(bridge);
  const [code, setCode] = useState("");
  const [order, setOrder] = useState<Order | null>(null);
  const [pairs, setPairs] = useState<Pair[]>([]);
  const [images, setImages] = useState<Record<string, string | null>>({});
  const [notice, setNotice] = useState<string | null>(null);

  const open = useCallback(
    async (found: Order): Promise<void> => {
      const read = operationInvoke(bridge);
      const answer = await valueOf<Pair[]>(
        read("intake.compare", { workOrder: found.id })
      );
      setOrder(found);
      setPairs(answer);
      setImages({});
      setNotice(
        answer.length === 0
          ? `Bu ${lower(term("workOrder"))} için açılı fotoğraf yok.`
          : null
      );
      const photos = answer.flatMap((pair) =>
        [pair.before, pair.after].filter(
          (photo): photo is Photo => photo !== null
        )
      );
      for (const photo of photos) {
        const preview = (await bridge.invoke("attachments:preview", {
          documentId: photo.id,
        })) as Preview;
        setImages((shown) => ({ ...shown, [photo.id]: preview.image }));
      }
    },
    [bridge, term]
  );

  // Opened with a work order (from its record): its number from its row, then its photos.
  useEffect(() => {
    if (workOrder === undefined) return;
    void (async () => {
      const reply = (await operationInvoke(bridge)(
        "workorder.work-order:get",
        workOrder
      )) as { ok: boolean; row?: Order; message?: string };
      if (!reply.ok) throw new Error(reply.message);
      const row = reply.row as Order;
      setCode(row.code);
      await open({ id: row.id, code: row.code });
    })().catch((error: Error) => setNotice(error.message));
  }, [bridge, workOrder, open]);

  const find = async (): Promise<void> => {
    // Work order numbers are ASCII (`IE000001`): matched whole without the Turkish İ.
    const wanted = code.trim().toUpperCase();
    const rows = await rowsOf<Order>(
      invoke("workorder.work-order:list", { search: wanted, limit: 10 })
    );
    const found =
      rows.find((row) => row.code.toUpperCase() === wanted) ?? rows[0];
    if (found === undefined) {
      setOrder(null);
      setPairs([]);
      setNotice(`Bu numarayla ${lower(term("workOrder"))} bulunamadı.`);
      return;
    }
    await open({ id: found.id, code: found.code });
  };

  const output = async (channel: "outputs:print" | "outputs:pdf") => {
    const item = { output: "comparison", record: (order as Order).id };
    const done = (await bridge.invoke(channel, item)) as {
      printed?: boolean;
      fileName?: string | null;
      error: string | null;
    };
    setNotice(
      done.error ??
        (done.printed === true
          ? "Yazıcıya gönderildi."
          : done.fileName === null || done.fileName === undefined
            ? null
            : `${done.fileName} kaydedildi.`)
    );
  };

  const attempt = (work: () => Promise<void>): void => {
    void work().catch((error: Error) => setNotice(error.message));
  };

  return (
    <Page title="Öncesi ve sonrası" layout="scroll" testId="compare">
      <div className="hd-service-row">
        <Field label={`${term("workOrder")} numarası`}>
          {(props) => (
            <Input
              {...props}
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
          )}
        </Field>
        <Button onClick={() => attempt(find)} disabled={code.trim() === ""}>
          Göster
        </Button>
      </div>
      {notice === null ? null : <Alert>{notice}</Alert>}
      {order === null ? null : (
        <>
          <SectionHeader
            title={`${term("workOrder")} ${order.code}`}
            size="sm"
            as="h3"
            action={
              <>
                <Button onClick={() => attempt(() => output("outputs:print"))}>
                  Yazdır
                </Button>
                <Button onClick={() => attempt(() => output("outputs:pdf"))}>
                  PDF olarak kaydet
                </Button>
              </>
            }
          />
          {pairs.map((pair) => (
            <div key={pair.angle} aria-label={pair.label}>
              <SectionHeader title={pair.label} size="sm" as="h3" />
              <PhotoCard
                caption="Önce"
                photo={pair.before}
                image={pair.before === null ? null : images[pair.before.id]}
              />
              <PhotoCard
                caption="Sonra"
                photo={pair.after}
                image={pair.after === null ? null : images[pair.after.id]}
              />
            </div>
          ))}
        </>
      )}
    </Page>
  );
};

export { Compare };
