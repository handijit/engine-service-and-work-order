import type { RecordInvoke, RecordRow } from "@handijitcom/app-kit/records";
import { Page, PatternState, WriteButton } from "@handijitcom/app-kit/react";
import { messageOf } from "@handijitcom/app-kit";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  EmptyState,
  Field,
  Input,
  PageSection,
  StatStrip,
  Table,
  Text,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useCallback, useEffect, useState } from "react";

import type { ServiceBridge } from "./bridge";
import { operationInvoke, valueOf } from "./bridge";
import { NoticeAlert, reporter } from "./notice";
import type { Notice } from "./notice";
import { useRowsChanged } from "./refresh";
import { ServiceRecordScreen } from "./screens";
import { lower, useTerm } from "./terms";

type Cell = {
  id: string;
  code: string;
  zone: string;
  item: { id: string; label: string } | null;
};
type Grid = { bins: number; occupied: number; free: number; cells: Cell[] };
type Waiting = {
  item: { id: string; label: string };
  owner: string;
  /** As people read it ("0533 111 22 33"), null for none. */
  phone: string | null;
  waitingDays: number;
  notices: number;
};
type Suggested = { id: string; code: string; zone: string };

/** The states of an item still kept (domain-safekeeping's open ones). */
const OPEN = ["received", "stored", "out"];

/** A bin's number in two digits at least (`A-07`). */
const two = (value: number): string => String(value).padStart(2, "0");

/**
 * The codes of `count` new bins of a block, after the block's highest number (`A-01` … `A-12`,
 * then `A-13` …); a bin of another pattern does not move the count.
 */
const nextBinCodes = (
  cells: readonly Cell[],
  block: string,
  count: number
): string[] => {
  const prefix = `${block}-`;
  const highest = Math.max(
    0,
    ...cells
      .map((cell) => cell.code)
      .filter((code) => code.startsWith(prefix))
      .map((code) => Number(code.slice(prefix.length)))
      .filter((number) => Number.isInteger(number))
  );
  return Array.from(
    { length: count },
    (_, index) => `${prefix}${two(highest + index + 1)}`
  );
};

/**
 * An item's shelf and hand-back (the detail's tab of `safekeeping`): where it lies, the first
 * free bins for one not on a shelf and its placement by scanning the bin, then its label (K-12);
 * marking it ready; the hand-back, its label scanned apart from the item chosen in the list, so a
 * wrong label is refused (`BLOCKED` `labelMismatch`) and nothing is written.
 */
const ItemShelf = ({
  bridge,
  row,
  onChanged,
}: {
  readonly bridge: ServiceBridge;
  readonly row: RecordRow;
  readonly onChanged: () => void;
}): ReactElement => {
  const term = useTerm();
  const invoke = operationInvoke(bridge);
  const id = String(row.id);
  const status = String(row.status);
  const bin = typeof row.bin === "string" && row.bin !== "" ? row.bin : null;
  const isOpen = OPEN.includes(status);
  const isShelved = status === "stored";
  const [suggested, setSuggested] = useState<Suggested[] | null>(null);
  const [binScan, setBinScan] = useState("");
  const [labelScan, setLabelScan] = useState("");
  const [handScan, setHandScan] = useState("");
  const [handedTo, setHandedTo] = useState("");
  const [notice, setNotice] = useState<Notice | null>(null);
  const tell = reporter(setNotice);
  useEffect(() => {
    if (!isOpen || isShelved) return;
    void valueOf<Suggested[]>(
      operationInvoke(bridge)("safekeeping.position.suggest", { item: id })
    ).then(setSuggested, () => setSuggested([]));
  }, [bridge, id, isOpen, isShelved]);
  const custody = lower(term("custody"));
  const place = () =>
    tell(
      valueOf<{ id: string; bin: string }>(
        invoke("safekeeping.place", { binScan, labelScan })
      ).then((placed) => {
        setBinScan("");
        setLabelScan("");
        onChanged();
        return placed.id === id
          ? `${String(row.label)} ${placed.bin} gözüne yerleşti.`
          : `${labelScan} etiketli ${custody} ${placed.bin} gözüne yerleşti.`;
      })
    );
  const ready = () =>
    tell(
      valueOf(invoke("safekeeping.ready", { item: id })).then(() => {
        onChanged();
        return "Teslime hazır; bekleme günü başladı.";
      })
    );
  const release = () =>
    tell(
      valueOf(
        invoke("safekeeping.release", {
          item: id,
          labelScan: handScan,
          ...(handedTo.trim() === "" ? {} : { handedTo: handedTo.trim() }),
        })
      ).then(() => {
        setHandScan("");
        onChanged();
        // Only an item on a shelf frees a bin.
        return bin === null
          ? "Teslim edildi."
          : `Teslim edildi; ${bin} gözü boşaldı.`;
      })
    );
  return (
    <div className="hd-service-form" data-testid="safekeeping-shelf">
      <Text variant="small">
        {isShelved && bin !== null
          ? `${bin} gözünde.`
          : isOpen
            ? "Rafa yerleşmedi."
            : `Bu ${custody} artık saklanmıyor.`}
      </Text>
      {isOpen && !isShelved ? (
        <PageSection title="Rafa yerleştir" headingLevel="h3" spacing="sm">
          <Text variant="small" tone="secondary">
            {suggested === null
              ? "Boş gözler okunuyor…"
              : suggested.length === 0
                ? "Uygun boş göz yok; Raf doluluğu'ndan göz ekleyin."
                : `Önerilen göz: ${suggested.map((one) => one.code).join(", ")}`}
          </Text>
          <div className="hd-service-row">
            <Field label="Raf gözü (okutun)">
              {(props) => (
                <Input
                  {...props}
                  value={binScan}
                  onChange={(event) => setBinScan(event.target.value)}
                />
              )}
            </Field>
            <Field label={`${term("custody")} etiketi (okutun)`}>
              {(props) => (
                <Input
                  {...props}
                  value={labelScan}
                  onChange={(event) => setLabelScan(event.target.value)}
                />
              )}
            </Field>
            <WriteButton
              variant={UIVariant.PRIMARY}
              size={UISize.SMALL}
              onClick={place}
            >
              Yerleştir
            </WriteButton>
          </div>
        </PageSection>
      ) : null}
      {isOpen ? (
        <PageSection title="Teslim" headingLevel="h3" spacing="sm">
          <div className="hd-service-row">
            <Field label="Okutulan etiket">
              {(props) => (
                <Input
                  {...props}
                  value={handScan}
                  onChange={(event) => setHandScan(event.target.value)}
                />
              )}
            </Field>
            <Field label="Teslim alan">
              {(props) => (
                <Input
                  {...props}
                  value={handedTo}
                  onChange={(event) => setHandedTo(event.target.value)}
                />
              )}
            </Field>
          </div>
          <div className="hd-service-actions">
            <WriteButton
              variant={UIVariant.SECONDARY}
              size={UISize.SMALL}
              onClick={ready}
            >
              Teslime hazır
            </WriteButton>
            <WriteButton
              variant={UIVariant.PRIMARY}
              size={UISize.SMALL}
              onClick={release}
            >
              Teslim et
            </WriteButton>
          </div>
        </PageSection>
      ) : null}
      <NoticeAlert notice={notice} testId="safekeeping-notice" />
    </div>
  );
};

/**
 * The occupancy grid (`safekeeping.occupancy`, section 6.1 "doluluk ızgarası"): how many bins
 * hold an item, each block's bins with what lies in them, and new bins added to a block
 * (`safekeeping.bin.save`), numbered after its last one.
 */
const BinGrid = ({
  bridge,
  onBack,
}: {
  readonly bridge: ServiceBridge;
  readonly onBack: () => void;
}): ReactElement => {
  const term = useTerm();
  const invoke = operationInvoke(bridge);
  const [grid, setGrid] = useState<Grid | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [block, setBlock] = useState("");
  const [count, setCount] = useState("10");
  const [notice, setNotice] = useState<Notice | null>(null);
  const tell = reporter(setNotice);
  const load = useCallback(() => {
    void valueOf<Grid>(
      operationInvoke(bridge)("safekeeping.occupancy", {})
    ).then(setGrid, (error: Error) => setFailure(error.message));
  }, [bridge]);
  useEffect(load, [load]);
  const add = () =>
    tell(
      (async () => {
        const name = block.trim().toLocaleUpperCase("tr-TR");
        const many = Number(count);
        if (name === "" || !Number.isInteger(many) || many < 1 || many > 200)
          throw new Error(
            "Blok adını ve 1 ile 200 arasında göz sayısını yazın."
          );
        const codes = nextBinCodes((grid as Grid).cells, name, many);
        for (const [index, code] of codes.entries())
          await valueOf(
            invoke("safekeeping.bin.save", {
              code,
              zone: name,
              pickOrder: index,
            })
          );
        load();
        return `${codes[0] as string} – ${codes.at(-1) as string} gözleri eklendi.`;
      })()
    );
  const zones = [...new Set((grid?.cells ?? []).map((cell) => cell.zone))];
  return (
    <Page
      title="Raf doluluğu"
      subtitle={`${term("custody.plural")}: gözler ve içlerindekiler`}
      layout="scroll"
      testId="safekeeping-grid"
      actions={
        <Button
          variant={UIVariant.SECONDARY}
          size={UISize.SMALL}
          onClick={onBack}
        >
          Listeye dön
        </Button>
      }
    >
      <PatternState
        isLoading={grid === null && failure === null}
        error={failure}
        onRetry={() => {
          setFailure(null);
          load();
        }}
      >
        <StatStrip
          variant="card"
          aria-label="Raf doluluğu"
          items={[
            { value: String(grid?.bins ?? 0), label: "Göz" },
            { value: String(grid?.occupied ?? 0), label: "Dolu" },
            { value: String(grid?.free ?? 0), label: "Boş" },
          ]}
        />
        <PageSection
          title="Göz ekle"
          description="Bir bloğa sıradaki numaralarla göz ekler (A-01, A-02 …)."
          headingLevel="h3"
          spacing="sm"
        >
          <div className="hd-service-row">
            <Field label="Blok">
              {(props) => (
                <Input
                  {...props}
                  value={block}
                  onChange={(event) => setBlock(event.target.value)}
                />
              )}
            </Field>
            <Field label="Göz sayısı">
              {(props) => (
                <Input
                  {...props}
                  inputMode="numeric"
                  value={count}
                  onChange={(event) => setCount(event.target.value)}
                />
              )}
            </Field>
            <WriteButton
              variant={UIVariant.PRIMARY}
              size={UISize.SMALL}
              onClick={add}
            >
              Gözleri ekle
            </WriteButton>
          </div>
          <NoticeAlert notice={notice} testId="bins-notice" />
        </PageSection>
        {zones.length === 0 ? (
          <Alert tone="info">
            Henüz raf gözü yok. Bir blok adı ve göz sayısı yazıp gözleri
            ekleyin.
          </Alert>
        ) : (
          zones.map((zone) => (
            <PageSection
              key={zone}
              title={zone === "" ? "Bloksuz gözler" : `Blok ${zone}`}
              headingLevel="h3"
              spacing="sm"
            >
              <ul className="hd-service-bins" aria-label={`Blok ${zone}`}>
                {(grid as Grid).cells
                  .filter((cell) => cell.zone === zone)
                  .map((cell) => (
                    <Card key={cell.id} as="li">
                      <CardBody>
                        <Text variant="code">{cell.code}</Text>
                        {cell.item === null ? (
                          <Badge tone="neutral">Boş</Badge>
                        ) : (
                          <Badge tone="info">{cell.item.label}</Badge>
                        )}
                      </CardBody>
                    </Card>
                  ))}
              </ul>
            </PageSection>
          ))
        )}
      </PatternState>
    </Page>
  );
};

/**
 * Emanet ve raf (`safekeeping`, section 6.1; the sector's "Lastik oteli"): app-kit's list and
 * detail of the items, each item's shelf and hand-back in its detail's tab, and the occupancy
 * grid with the bins' set-up as the screen's second view.
 */
const Safekeeping = ({
  bridge,
  invoke: recordInvoke,
}: {
  readonly bridge: ServiceBridge;
  readonly invoke: RecordInvoke;
}): ReactElement => {
  const [view, setView] = useState<"items" | "grid">("items");
  const rows = useRowsChanged();
  return view === "grid" ? (
    <BinGrid bridge={bridge} onBack={() => setView("items")} />
  ) : (
    <section aria-label="Emanet ve raf" className="hd-service-screen">
      <ServiceRecordScreen
        screen="safekeeping"
        invoke={recordInvoke}
        subscribe={rows.subscribe}
        actions={
          <Button
            variant={UIVariant.SECONDARY}
            size={UISize.SMALL}
            onClick={() => setView("grid")}
          >
            Raf doluluğu
          </Button>
        }
        detailTabs={[
          {
            id: "shelf",
            label: "Raf ve teslim",
            render: (row) => (
              <ItemShelf
                key={`${String(row.id)}:${String(row.version)}`}
                bridge={bridge}
                row={row}
                onChanged={rows.changed}
              />
            ),
          },
        ]}
      />
    </section>
  );
};

/**
 * Teslim alınmayanlar (`uncollected`, section 6.1, audit N08): the goods ready and not taken, the
 * longest waiting first, with their owner, phone and notices, on app-kit's page; a call to the
 * owner is kept in the notice log.
 */
const Uncollected = ({
  bridge,
}: {
  readonly bridge: ServiceBridge;
}): ReactElement => {
  const term = useTerm();
  const invoke = operationInvoke(bridge);
  const [rows, setRows] = useState<Waiting[] | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const load = useCallback(() => {
    void valueOf<Waiting[]>(
      operationInvoke(bridge)("safekeeping.uncollected.list", {})
    ).then(setRows, (error: unknown) =>
      setNotice({ text: messageOf(error), tone: "danger" })
    );
  }, [bridge]);
  useEffect(load, [load]);
  return (
    <Page title="Teslim alınmayanlar" testId="uncollected">
      <NoticeAlert notice={notice} testId="uncollected-notice" />
      {rows === null ? null : rows.length === 0 ? (
        <EmptyState
          title={`Teslim alınmayan ${lower(term("custody"))} yok.`}
          description="Hazır olup süresi geçen ve sahibi gelmeyenler burada en uzun bekleyen önde listelenir."
        />
      ) : (
        <Table density="compact" aria-label="Teslim alınmayanlar">
          <thead>
            <tr>
              <th scope="col">Etiket</th>
              <th scope="col">{term("account")}</th>
              <th scope="col">Telefon</th>
              <th scope="col" className="num">
                Bekleme (gün)
              </th>
              <th scope="col" className="num">
                Bildirim
              </th>
              <th scope="col">
                <span className="ui-visually-hidden">Eylem</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.item.id}>
                <td className="hd-mono">{row.item.label}</td>
                <td>{row.owner}</td>
                <td>{row.phone ?? "–"}</td>
                <td className="num">{row.waitingDays}</td>
                <td className="num">{row.notices}</td>
                <td>
                  <WriteButton
                    size={UISize.SMALL}
                    variant={UIVariant.SECONDARY}
                    onClick={() =>
                      reporter(setNotice)(
                        valueOf(
                          invoke("safekeeping.notice.record", {
                            items: [row.item.id],
                            channel: "phone",
                            body: "Teslim alınmadı araması yapıldı.",
                          })
                        ).then(() => {
                          load();
                          return `${row.item.label}: arama bildirim defterine yazıldı.`;
                        })
                      )
                    }
                  >
                    Arandı
                  </WriteButton>
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </Page>
  );
};

export { Safekeeping, Uncollected };
