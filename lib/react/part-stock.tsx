import { formatQuantity, parseQuantity, messageOf } from "@handijitcom/app-kit";
import type { RecordInvoke } from "@handijitcom/app-kit/records";
import {
  Alert,
  Button,
  Combobox,
  EmptyState,
  Field,
  Input,
  Modal,
  Panel,
  PanelForm,
  toast,
  TotalsList,
  UIVariant,
} from "@handijitcom/ui";
import type { FormEvent, ReactElement } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";

import type { ServiceBridge } from "./bridge";
import { FieldSelect } from "./field-select";
import { operationInvoke, valueOf } from "./bridge";
import { OutputActions } from "./output-actions";
import { createRefLookups } from "./record-client";
import { ServiceRecordScreen } from "./screens";

/** What `parts.line.stockOptions` answers for a stocked part line. */
type StockOptions = {
  readonly tracking: "none" | "serial" | "lot";
  readonly warehouse: string;
  readonly serialNo: string | null;
  readonly warehouses: readonly {
    id: string;
    name: string;
    /** `Qty4` it can still give (the line's own hold counted in its warehouse). */
    available: number;
  }[];
  readonly serials: readonly { serialNo: string; location: string | null }[];
  readonly sources: readonly {
    lot: string | null;
    expiresOn: string | null;
    location: string | null;
    quantity: number;
  }[];
  /** `Qty4` the warehouse cannot give. */
  readonly missing: number;
};

/** A part line as the panel changes it. */
type PartLine = {
  readonly id: string;
  readonly version: number;
  readonly description: string;
};

const amount = (quantity: number): string =>
  formatQuantity(quantity as never, 2);

/**
 * A stocked part line's stock (section 6.1 `work-order`, parts; section 4.2 Kalem: depo, seri):
 * the warehouse it comes out of, chosen among those that hold it; a serial-tracked part's serial
 * picked among those in stock there (the line holds one unit, domain-work-order's `serial_id`), a
 * serial chosen before a warehouse change let go first; otherwise where its quantity would come
 * from, lot (expiry) and location, as the stock allocates it, and what is missing: a lot-tracked
 * part short on completion is refused by the work order (`BLOCKED`), which the editor shows.
 */
const PartStockPanel = ({
  invoke,
  line,
  write,
}: {
  readonly invoke: RecordInvoke;
  readonly line: PartLine;
  /** The editor's write: its sentence shown, its refusal the editor's problem, then read again. */
  readonly write: (work: () => Promise<string>) => Promise<void>;
}): ReactElement => {
  const [options, setOptions] = useState<StockOptions | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    valueOf<StockOptions>(
      invoke("parts.line.stockOptions", { line: line.id })
    ).then(setOptions, (cause: unknown) => setProblem(messageOf(cause)));
  }, [invoke, line.id, line.version]);

  if (options === null)
    return problem === null ? <p>Stok okunuyor…</p> : <Alert>{problem}</Alert>;

  const assign = (version: number, serialNo: string | null) =>
    valueOf<number>(
      invoke("parts.serial.assign", { line: line.id, version, serialNo })
    );
  const chooseWarehouse = (warehouse: string): void =>
    void write(async () => {
      // A serial belongs to its warehouse: let go of it before the line moves.
      const version =
        options.serialNo === null
          ? line.version
          : await assign(line.version, null);
      await valueOf(
        invoke("workorder.line.update", { id: line.id, version, warehouse })
      );
      return "Depo değişti.";
    });
  const chooseSerial = (serialNo: string | null): void =>
    void write(async () => {
      await assign(line.version, serialNo);
      return serialNo === null ? "Seri no kaldırıldı." : "Seri no atandı.";
    });

  return (
    <section
      aria-label={`${line.description} stoğu`}
      data-testid="part-stock-panel"
    >
      <FieldSelect
        label="Depo"
        placeholder="Depo seçin"
        options={options.warehouses.map((warehouse) => ({
          value: warehouse.id,
          label: `${warehouse.name} (${amount(warehouse.available)} kullanılabilir)`,
        }))}
        value={options.warehouse}
        onChange={chooseWarehouse}
      />
      {options.tracking === "serial" ? (
        <>
          <FieldSelect
            label="Seri no"
            placeholder={
              options.serials.length === 0
                ? "Bu depoda stokta seri yok"
                : "Seri seçin"
            }
            options={options.serials.map((serial) => ({
              value: serial.serialNo,
              label: [serial.serialNo, serial.location]
                .filter((part) => part !== null)
                .join(" · "),
            }))}
            value={options.serialNo}
            onChange={chooseSerial}
          />
          {options.serialNo === null ? null : (
            <Button
              variant={UIVariant.SECONDARY}
              onClick={() => chooseSerial(null)}
            >
              Seriyi kaldır
            </Button>
          )}
        </>
      ) : (
        <>
          <ul aria-label="Stoktan çıkacak yer">
            {options.sources.map((source, index) => (
              <li key={index}>
                {[
                  source.lot === null ? null : `Lot ${source.lot}`,
                  source.expiresOn === null ? null : `SKT ${source.expiresOn}`,
                  source.location === null ? null : `Göz ${source.location}`,
                  amount(source.quantity),
                ]
                  .filter((part) => part !== null)
                  .join(" · ")}
              </li>
            ))}
          </ul>
          {options.missing === 0 ? null : (
            <Alert>
              {`Bu depoda ${amount(options.missing)} eksik. ${
                options.tracking === "lot"
                  ? "Lot takipli parçada eksik stokla iş emri tamamlanmaz."
                  : "Tamamlamada stok eksiye düşer."
              }`}
            </Alert>
          )}
        </>
      )}
    </section>
  );
};

/** "Sipariş edilecek" as `parts.toOrder.list` answers it: the waiting lines by supplier. */
type ToOrder = {
  readonly supplier: string | null;
  readonly lines: readonly {
    readonly line: string;
    readonly workOrderCode: string;
    readonly description: string;
    readonly quantity: number;
  }[];
}[];

/**
 * Sipariş taslağı (S07, `parts.purchaseOrder.draft`): the lines waiting for their parts, each
 * with its supplier (the wait's or the card's, else chosen here), drafted as one purchase order
 * per supplier; their waits become ordered.
 */
const OrderDraftDialog = ({
  invoke,
  onClose,
  onDrafted,
}: {
  readonly invoke: RecordInvoke;
  readonly onClose: () => void;
  readonly onDrafted: (text: string) => void;
}): ReactElement => {
  const lookups = useMemo(() => createRefLookups(invoke), [invoke]);
  const [groups, setGroups] = useState<ToOrder | null>(null);
  // Only the accounts of the supplier kind, searched by name (audit N04).
  const [suppliers, setSuppliers] = useState<
    { value: string; label: string }[]
  >([]);
  // The names of the suppliers chosen, kept while another search lists others.
  const [named, setNamed] = useState<ReadonlyMap<string, string>>(new Map());
  const [chosen, setChosen] = useState<Record<string, string | null>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const searchSuppliers = useCallback(
    (text: string) => {
      void lookups
        .options("account", text, { kind: ["supplier"] })
        .then(setSuppliers, (cause: unknown) => setProblem(messageOf(cause)));
    },
    [lookups]
  );
  useEffect(() => searchSuppliers(""), [searchSuppliers]);
  useEffect(() => {
    void valueOf<ToOrder>(invoke("parts.toOrder.list", {}))
      .then(async (found) => {
        const known = found.flatMap((group) =>
          group.supplier === null ? [] : [group.supplier]
        );
        // A name that cannot be read leaves the choice without its label, not the dialog empty.
        setNamed(
          await lookups
            .refLabels("account", known)
            .catch(() => new Map<string, string>())
        );
        setGroups(found);
        setChosen(
          Object.fromEntries(
            found.flatMap((group) =>
              group.lines.map((line) => [line.line, group.supplier])
            )
          )
        );
      })
      .catch((cause: unknown) => setProblem(messageOf(cause)));
  }, [invoke, lookups]);
  const supplierOptions = [
    ...suppliers,
    ...[...named]
      .filter(([value]) => !suppliers.some((option) => option.value === value))
      .map(([value, label]) => ({ value, label })),
  ];
  const lines = (groups ?? []).flatMap((group) => group.lines);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const items = lines
      .filter((line) => chosen[line.line] !== null)
      .map((line) => ({
        supplier: chosen[line.line] as string,
        line: line.line,
      }));
    if (items.length === 0) {
      setProblem("Sipariş için kalemlere tedarikçi seçin.");
      return;
    }
    void valueOf<string[]>(invoke("parts.purchaseOrder.draft", { items })).then(
      (drafts) =>
        onDrafted(
          `${String(drafts.length)} tedarikçi için sipariş taslağı hazırlandı; Tedarikçi siparişlerinden verin.`
        ),
      (cause: unknown) => setProblem(messageOf(cause))
    );
  };
  return (
    <Modal
      isOpen
      size="lg"
      title="Sipariş taslağı"
      closeLabel="Kapat"
      onClose={onClose}
      footer={
        <>
          <Button variant={UIVariant.SECONDARY} onClick={onClose}>
            Vazgeç
          </Button>
          <Button
            type="submit"
            form="order-draft"
            disabled={lines.length === 0}
          >
            Taslakları hazırla
          </Button>
        </>
      }
    >
      {groups !== null && lines.length === 0 ? (
        <EmptyState
          title="Sipariş edilecek parça yok"
          description="Stokta olmayan parça kalemleri burada tedarikçisiyle listelenir."
        />
      ) : (
        <form
          id="order-draft"
          aria-label="Sipariş edilecekler"
          onSubmit={submit}
        >
          <PanelForm>
            {lines.map((line) => (
              <Field
                key={line.line}
                label={`${line.workOrderCode} · ${line.description} · ${amount(line.quantity)}`}
                hint="Tedarikçisi seçilmeyen kalem siparişe girmez."
              >
                {(props) => (
                  <Combobox
                    id={props.id}
                    options={supplierOptions}
                    value={chosen[line.line] ?? null}
                    onChange={(supplier) => {
                      setChosen({ ...chosen, [line.line]: supplier });
                      // The listed suppliers' names stay known when the next search lists others.
                      setNamed(
                        new Map([
                          ...named,
                          ...supplierOptions.map(
                            (each) => [each.value, each.label] as const
                          ),
                        ])
                      );
                    }}
                    onSearch={searchSuppliers}
                    isClearable
                    labels={{
                      placeholder: "Tedarikçi seçin",
                      searchPlaceholder: "Tedarikçi ara",
                      emptyMessage: "Bu adla tedarikçi yok.",
                      clearLabel: "Tedarikçiyi kaldır",
                    }}
                  />
                )}
              </Field>
            ))}
          </PanelForm>
        </form>
      )}
      {problem === null ? null : <Alert tone="danger">{problem}</Alert>}
    </Modal>
  );
};

/**
 * Parça bekleyenler (`parts-waiting`, section 6.1): the waits' records (opened by the lines
 * themselves when a part has no stock) and the purchase order drafted from them.
 */
const PartsWaitingScreen = ({
  invoke,
}: {
  readonly invoke: RecordInvoke;
}): ReactElement => {
  const [isDrafting, setDrafting] = useState(false);
  const [round, setRound] = useState(0);
  return (
    <>
      <ServiceRecordScreen
        revision={round}
        screen="parts-waiting"
        invoke={invoke}
        canCreate={false}
        actions={
          <Button onClick={() => setDrafting(true)}>
            Sipariş taslağı hazırla
          </Button>
        }
      />
      {isDrafting ? (
        <OrderDraftDialog
          invoke={invoke}
          onClose={() => setDrafting(false)}
          onDrafted={(text) => {
            setDrafting(false);
            // Said in a notice of the shell, never in the header (audit N14).
            toast.success(text);
            setRound(round + 1);
          }}
        />
      ) : null}
    </>
  );
};

/** A purchase order's lines as `parts.purchaseOrder.lines` answers them. */
type OrderLines = {
  readonly id: string;
  readonly version: number;
  readonly number: string | null;
  readonly status: string;
  readonly lines: readonly {
    readonly id: string;
    readonly position: number;
    readonly code: string | null;
    readonly description: string;
    readonly quantity: number;
    readonly received: number;
    readonly tracking: string;
  }[];
};

/**
 * A purchase order's flow (S07): a draft is issued (`parts.purchaseOrder.issue`), printed or
 * saved as Excel; an issued one is received line by line (`parts.receive`: the quantity that
 * came, a serial-tracked part's serials, a lot's number), the waiting lines reserving in their
 * order and a work order whose last part came resuming.
 */
const PurchaseOrderPanel = ({
  bridge,
  id,
  onChanged,
}: {
  readonly bridge: ServiceBridge;
  readonly id: string;
  /** A step was taken: its sentence, and the list reads the order's new state. */
  readonly onChanged: (text: string) => void;
}): ReactElement => {
  const invoke = useMemo(() => operationInvoke(bridge), [bridge]);
  const [order, setOrder] = useState<OrderLines | null>(null);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [extra, setExtra] = useState<Record<string, string>>({});
  const [supplierDocument, setSupplierDocument] = useState("");
  const [notice, setNotice] = useState<{
    tone: "success" | "danger";
    text: string;
  } | null>(null);
  const load = useCallback(() => {
    void valueOf<OrderLines>(
      operationInvoke(bridge)("parts.purchaseOrder.lines", { id })
    ).then(
      (read) => {
        setOrder(read);
        setExtra(Object.fromEntries(read.lines.map((line) => [line.id, ""])));
        setQuantities(
          Object.fromEntries(
            read.lines.map((line) => [
              line.id,
              formatQuantity(
                Math.max(0, line.quantity - line.received) as never,
                2
              ),
            ])
          )
        );
      },
      (cause: unknown) => setNotice({ tone: "danger", text: messageOf(cause) })
    );
  }, [bridge, id]);
  useEffect(load, [load]);
  if (order === null)
    return notice === null ? <></> : <Alert tone="danger">{notice.text}</Alert>;
  const tell = (work: Promise<string>): void => {
    work.then(
      // The panel reads its order again (the screen keeps it open: `revision`).
      (text) => {
        load();
        onChanged(text);
      },
      (cause: unknown) => setNotice({ tone: "danger", text: messageOf(cause) })
    );
  };
  const receive = (event: FormEvent): void => {
    event.preventDefault();
    const lines = order.lines.flatMap((line) => {
      const quantity = parseQuantity(quantities[line.id] as string);
      if (quantity === null || quantity <= 0) return [];
      const more = (extra[line.id] as string).trim();
      return [
        {
          line: line.id,
          quantity,
          ...(line.tracking === "serial"
            ? {
                serials: more.split(/[\s,]+/).filter((serial) => serial !== ""),
              }
            : {}),
          ...(line.tracking === "lot" && more !== "" ? { lot: more } : {}),
        },
      ];
    });
    if (lines.length === 0) {
      setNotice({ tone: "danger", text: "Gelen miktarı yazın." });
      return;
    }
    tell(
      valueOf<{ reserved: number; resumed: string[] }>(
        invoke("parts.receive", {
          order: order.id,
          lines,
          ...(supplierDocument.trim() === ""
            ? {}
            : { supplierDocument: supplierDocument.trim() }),
        })
      ).then(
        (done) =>
          `Mal kabul edildi: ${String(done.reserved)} bekleyen kalem parçasını aldı${
            done.resumed.length === 0
              ? ""
              : `, ${String(done.resumed.length)} iş emri işleme döndü`
          }.`
      )
    );
  };
  const isDraft = order.status === "draft";
  const isOpen = order.lines.some((line) => line.received < line.quantity);
  return (
    <Panel
      title={order.number ?? "Sipariş taslağı"}
      testId="purchase-order-panel"
      footer={
        <>
          {isDraft ? (
            <Button
              onClick={() =>
                tell(
                  valueOf<{ number: string }>(
                    invoke("parts.purchaseOrder.issue", {
                      id: order.id,
                      version: order.version,
                    })
                  ).then((done) => `Sipariş verildi: ${done.number}.`)
                )
              }
            >
              Siparişi ver
            </Button>
          ) : isOpen ? (
            <Button type="submit" form={`receive-${order.id}`}>
              Mal kabul
            </Button>
          ) : null}
          <OutputActions
            bridge={bridge}
            item={{ output: "purchase-order", record: order.id }}
            label="Sipariş formu çıktısı"
            hasExcel
            onNotice={setNotice}
          />
        </>
      }
    >
      <TotalsList
        items={order.lines.map((line) => ({
          term: `${String(line.position)}. ${[line.code, line.description]
            .filter((part) => part !== null && part !== "")
            .join(" · ")}`,
          description: `${amount(line.received)} / ${amount(line.quantity)} geldi`,
        }))}
      />
      {!isDraft && isOpen ? (
        <form
          id={`receive-${order.id}`}
          aria-label="Mal kabul"
          onSubmit={receive}
        >
          <PanelForm columns={2}>
            {order.lines
              .filter((line) => line.received < line.quantity)
              .map((line) => (
                <Field key={line.id} label={`${line.description}: gelen`}>
                  {(props) => (
                    <Input
                      {...props}
                      inputMode="decimal"
                      value={quantities[line.id]}
                      onChange={(event) =>
                        setQuantities({
                          ...quantities,
                          [line.id]: event.target.value,
                        })
                      }
                    />
                  )}
                </Field>
              ))}
            {order.lines
              .filter(
                (line) =>
                  line.received < line.quantity && line.tracking !== "none"
              )
              .map((line) => (
                <Field
                  key={`${line.id}:more`}
                  label={`${line.description}: ${
                    line.tracking === "serial" ? "seri numaraları" : "lot no"
                  }`}
                >
                  {(props) => (
                    <Input
                      {...props}
                      value={extra[line.id]}
                      onChange={(event) =>
                        setExtra({ ...extra, [line.id]: event.target.value })
                      }
                    />
                  )}
                </Field>
              ))}
            <Field label="Tedarikçi irsaliye no">
              {(props) => (
                <Input
                  {...props}
                  value={supplierDocument}
                  onChange={(event) => setSupplierDocument(event.target.value)}
                />
              )}
            </Field>
          </PanelForm>
        </form>
      ) : null}
      {notice === null ? null : (
        <Alert tone={notice.tone} variant="inline">
          {notice.text}
        </Alert>
      )}
    </Panel>
  );
};

/** Tedarikçi siparişleri (`purchase-orders`, section 6.1): the records and each one's flow. */
const PurchaseOrdersScreen = ({
  bridge,
}: {
  readonly bridge: ServiceBridge;
}): ReactElement => {
  const invoke = useMemo(() => operationInvoke(bridge), [bridge]);
  const [round, setRound] = useState(0);
  return (
    <ServiceRecordScreen
      revision={round}
      screen="purchase-orders"
      invoke={invoke}
      detailTabs={[
        {
          id: "flow",
          label: "Sipariş ve mal kabul",
          render: (row) => (
            <PurchaseOrderPanel
              bridge={bridge}
              id={String(row.id)}
              onChanged={(text) => {
                // Said in a notice of the shell, never in the header (audit N14).
                toast.success(text);
                setRound(round + 1);
              }}
            />
          ),
        },
      ]}
    />
  );
};

export type { PartLine };
export { PartStockPanel, PartsWaitingScreen, PurchaseOrdersScreen };
