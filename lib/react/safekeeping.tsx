import type { RecordInvoke } from "@handijitcom/app-kit/records";
import { Alert, Badge, Button, Input } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useCallback, useEffect, useState } from "react";

import type { ServiceBridge } from "./bridge";
import { operationInvoke, rowsOf, valueOf } from "./bridge";
import { ServiceRecordScreen } from "./screens";

type Grid = {
  bins: number;
  occupied: number;
  free: number;
  cells: { id: string; code: string; item: { label: string } | null }[];
};
type Waiting = {
  item: { id: string; label: string };
  owner: string;
  phone: string;
  waitingDays: number;
  notices: number;
};

/** A refusal's sentence shown, else what the work tells. */
const teller =
  (setNotice: (text: string) => void) =>
  (work: Promise<string>): void => {
    void work.then(setNotice, (error: Error) => setNotice(error.message));
  };

/**
 * Emanet ve raf (`safekeeping`, section 6.1; the sector's "Lastik oteli"): the items' record
 * screen, the occupancy grid, the placement by scanning the bin then the label (K-12) and the
 * hand-back by the scanned label (a wrong one is refused and writes nothing), and an item marked
 * ready to be taken.
 */
const Safekeeping = ({
  bridge,
  invoke: recordInvoke,
}: {
  readonly bridge: ServiceBridge;
  readonly invoke: RecordInvoke;
}): ReactElement => {
  const invoke = operationInvoke(bridge);
  const [grid, setGrid] = useState<Grid | null>(null);
  const [bin, setBin] = useState("");
  const [label, setLabel] = useState("");
  const [handBack, setHandBack] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const tell = teller(setNotice);
  const load = useCallback(() => {
    void valueOf<Grid>(
      operationInvoke(bridge)("safekeeping.occupancy", {})
    ).then(setGrid);
  }, [bridge]);
  useEffect(load, [load]);
  /** The item of the label typed or scanned, handed back or marked ready. */
  const byLabel = async (
    channel: "safekeeping.release" | "safekeeping.ready",
    done: string
  ): Promise<string> => {
    const [item] = await rowsOf<{ id: string }>(
      invoke("safekeeping.item:list", { search: handBack, limit: 1 })
    );
    if (item === undefined) return "Bu etiketle emanet bulunamadı.";
    await valueOf(
      invoke(
        channel,
        channel === "safekeeping.release"
          ? { item: item.id, labelScan: handBack }
          : { item: item.id }
      )
    );
    load();
    return done;
  };
  return (
    <section aria-label="Emanet ve raf">
      <ServiceRecordScreen screen="safekeeping" invoke={recordInvoke} />
      <p data-testid="safekeeping-occupancy">
        {grid === null
          ? "Raflar okunuyor…"
          : `${String(grid.occupied)} dolu, ${String(grid.free)} boş göz`}
      </p>
      <div>
        {(grid?.cells ?? []).map((cell) => (
          <Badge key={cell.id}>
            {cell.code}: {cell.item?.label ?? "boş"}
          </Badge>
        ))}
      </div>
      <Input
        aria-label="Raf etiketi"
        value={bin}
        onChange={(event) => setBin(event.target.value)}
      />
      <Input
        aria-label="Emanet etiketi"
        value={label}
        onChange={(event) => setLabel(event.target.value)}
      />
      <Button
        onClick={() =>
          tell(
            valueOf<{ bin: string }>(
              invoke("safekeeping.place", { binScan: bin, labelScan: label })
            ).then((placed) => {
              load();
              return `${placed.bin} gözüne yerleşti.`;
            })
          )
        }
      >
        Yerleştir
      </Button>
      <Input
        aria-label="Teslim edilecek etiket"
        value={handBack}
        onChange={(event) => setHandBack(event.target.value)}
      />
      <Button
        onClick={() =>
          tell(byLabel("safekeeping.ready", "Hazır; bekleme günü başladı."))
        }
      >
        Hazır
      </Button>
      <Button
        onClick={() =>
          tell(byLabel("safekeeping.release", "Teslim edildi; göz boşaldı."))
        }
      >
        Teslim et
      </Button>
      {notice === null ? null : (
        <Alert data-testid="safekeeping-notice">{notice}</Alert>
      )}
    </section>
  );
};

/**
 * Teslim alınmayanlar (`uncollected`, section 6.1): the goods ready and not taken, the longest
 * waiting first, with their notices; a call to the owner is kept in the notice log.
 */
const Uncollected = ({
  bridge,
}: {
  readonly bridge: ServiceBridge;
}): ReactElement => {
  const invoke = operationInvoke(bridge);
  const [rows, setRows] = useState<Waiting[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const load = useCallback(() => {
    void valueOf<Waiting[]>(
      operationInvoke(bridge)("safekeeping.uncollected.list", {})
    ).then(setRows);
  }, [bridge]);
  useEffect(load, [load]);
  return (
    <section aria-label="Teslim alınmayanlar">
      {rows.length === 0 ? <p>Teslim alınmayan emanet yok.</p> : null}
      <ul>
        {rows.map((row) => (
          <li key={row.item.id}>
            {row.item.label} · {row.owner} · {row.phone} · {row.waitingDays} gün
            · {row.notices} bildirim
            <Button
              onClick={() =>
                teller(setNotice)(
                  valueOf(
                    invoke("safekeeping.notice.record", {
                      items: [row.item.id],
                      channel: "phone",
                      body: "Teslim alınmadı araması yapıldı.",
                    })
                  ).then(() => {
                    load();
                    return "Arama bildirim defterine yazıldı.";
                  })
                )
              }
            >
              Arandı
            </Button>
          </li>
        ))}
      </ul>
      {notice === null ? null : (
        <Alert data-testid="uncollected-notice">{notice}</Alert>
      )}
    </section>
  );
};

export { Safekeeping, Uncollected };
