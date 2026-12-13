import {
  formatDateTime,
  formatPct,
  formatPrice,
  formatQuantity,
  parsePct,
  parsePrice,
  parseQuantity,
} from "@handijitcom/app-kit";
import { DocumentEditor, PatternState } from "@handijitcom/app-kit/react";
import type {
  DocumentAction,
  GridChange,
  GridColumn,
} from "@handijitcom/app-kit/react";
import {
  COVERAGE_TYPE_OPTIONS,
  LINE_APPROVAL_OPTIONS,
  LINE_KIND_OPTIONS,
  WORK_ORDER_STATUS_OPTIONS,
  workOrderTransitions,
} from "@handijitcom/engine-service-and-work-order";
import type { WorkOrderTransitionButton } from "@handijitcom/engine-service-and-work-order";
import {
  Button,
  Combobox,
  Field,
  Input,
  PromptDialog,
  Select,
  Timeline,
} from "@handijitcom/ui";
import type { FormEvent, ReactElement } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { WorkOrderInvoices } from "./billing";
import type { ServiceBridge } from "./bridge";
import { operationInvoke, recordOf, valueOf } from "./bridge";
import { money } from "./format";
import { PartStockPanel } from "./part-stock";
import { createRefLookups } from "./record-client";
import { lower, useTerm } from "./terms";

/** The work order as its record answers it (`workorder.work-order`). */
type Order = {
  readonly id: string;
  readonly version: number;
  readonly code: string;
  readonly status: string;
  readonly type: string;
  readonly account: string;
  readonly object: string | null;
  readonly complaint: string | null;
  readonly coverage_type: string;
  readonly opened_on: string;
};

/** A line as `workorder.line.list` answers it (domain-work-order's line, its net in kuruş). */
type Line = {
  readonly id: string;
  readonly version: number;
  readonly kind: string;
  readonly description: string;
  readonly itemId: string | null;
  readonly quantity: number;
  readonly unitPrice: number;
  readonly vatRate: number;
  readonly approvalStatus: string;
  readonly net: number;
};

type Lines = {
  readonly lines: readonly Line[];
  readonly total: { net: number; vat: number; gross: number };
};

type Step = {
  /** Null for the opening and a stage move. */
  readonly transition: string | null;
  readonly from: string | null;
  readonly to: string;
  readonly at: string;
  readonly reason: string | null;
};

/** What the editor shows of the work order, read together. */
type Loaded = {
  readonly order: Order;
  readonly names: Readonly<Record<string, string>>;
  readonly transitions: readonly WorkOrderTransitionButton[];
  readonly lines: Lines;
  readonly history: readonly Step[];
};

/** The states in which a work order's lines no longer change (domain-work-order's). */
const LOCKED = new Set(["completed", "delivered", "closed", "cancelled"]);

/** The states in which a work order is invoiced (the owner's decision of 13 Dec 2026). */
const INVOICED = new Set(["completed", "delivered", "closed"]);

/** An option's label; a value no option has as it is. */
const labelOf = (
  options: readonly { value: string; label: string }[],
  value: string
): string => options.find((option) => option.value === value)?.label ?? value;

/** A record's name read by id (`refLabels`); "–" for none or one not read. */
const nameOf = (
  names: ReadonlyMap<string, string>,
  id: string | null
): string => names.get(id ?? "") ?? "–";

/** A typed approval, by the start of its label ("red" → "Reddedildi"; the first match wins). */
const approvalOf = (text: string): { value: unknown } | { error: string } => {
  const typed = lower(text.trim());
  const found = LINE_APPROVAL_OPTIONS.find((option) =>
    lower(option.label).startsWith(typed)
  );
  return found === undefined
    ? {
        error: `Şunlardan birini yazın: ${LINE_APPROVAL_OPTIONS.map((option) => option.label).join(", ")}.`,
      }
    : { value: found.value };
};

/** A cell's parse: the value, or why it is refused. */
const parsed = (
  value: number | null,
  error: string
): { value: unknown } | { error: string } =>
  value === null ? { error } : { value };

/** An optional number of the add form: absent when empty (the card's), null when unreadable. */
const optional = (
  text: string,
  parse: (text: string) => number | null
): number | null | undefined => (text.trim() === "" ? undefined : parse(text));

/** What the add form holds before `workorder.line.add`. */
type Draft = {
  kind: string;
  product: string | null;
  description: string;
  quantity: string;
  unitPrice: string;
  vatRate: string;
  approval: string;
};

const EMPTY_DRAFT: Draft = {
  kind: "labour",
  product: null,
  description: "",
  quantity: "1",
  unitPrice: "",
  vatRate: "",
  approval: "not_required",
};

/** The lines' columns: the kind and the amount read only, the rest edited in place. */
const COLUMNS: readonly GridColumn<Line>[] = [
  {
    key: "kind",
    label: "Tür",
    width: "120px",
    render: (line) => labelOf(LINE_KIND_OPTIONS, line.kind),
  },
  {
    key: "description",
    label: "Açıklama",
    width: "minmax(200px, 1fr)",
    render: (line) => line.description,
    edit: {
      text: (line) => line.description,
      parse: (text) =>
        text.trim() === ""
          ? { error: "Açıklama yazın." }
          : { value: text.trim() },
    },
  },
  {
    key: "quantity",
    label: "Miktar",
    width: "100px",
    align: "end",
    render: (line) => formatQuantity(line.quantity as never, 2),
    edit: {
      text: (line) => formatQuantity(line.quantity as never, 4),
      parse: (text) => parsed(parseQuantity(text), "Miktarı sayı yazın."),
    },
  },
  {
    key: "unitPrice",
    label: "Birim fiyat",
    width: "120px",
    align: "end",
    render: (line) => formatPrice(line.unitPrice as never),
    edit: {
      text: (line) => formatPrice(line.unitPrice as never),
      parse: (text) => parsed(parsePrice(text), "Fiyatı sayı yazın."),
    },
  },
  {
    key: "vatRate",
    label: "KDV",
    width: "80px",
    align: "end",
    render: (line) => formatPct(line.vatRate as never),
    edit: {
      text: (line) => formatPct(line.vatRate as never),
      parse: (text) => parsed(parsePct(text), "KDV oranını yazın."),
    },
  },
  {
    key: "approvalStatus",
    label: "Onay",
    width: "140px",
    render: (line) => labelOf(LINE_APPROVAL_OPTIONS, line.approvalStatus),
    edit: {
      text: (line) => labelOf(LINE_APPROVAL_OPTIONS, line.approvalStatus),
      parse: approvalOf,
    },
  },
  {
    key: "net",
    label: "Tutar",
    width: "120px",
    align: "end",
    render: (line) => money(line.net),
  },
];

/** The answer of a printout: its sentence. */
const printedText = (done: unknown): string => {
  const result = done as { printed: boolean; error: string | null };
  return result.printed ? "Yazıcıya gönderildi." : String(result.error);
};

/**
 * İş emri (`work-order`, section 6.1, `belge-duzenleyici`): the work order's head (the account,
 * the object, the type, the complaint, the coverage), its lines as a keyboard-filled sheet
 * (labour, a part with or without its card, a service; quantity, price, VAT and the approval
 * state edited in place), the line added from the form under it (Enter adds and goes back to its
 * first field; Enter under the last line comes to the form), the totals the engine computes, the
 * flow's transitions in its state (complete among them; a reopening or a cancellation asks why),
 * the print (Mod+P), the timeline and, once completed, its invoices (one draft per payer).
 *
 * Every write carries the version it read: the line's for a line, the work order's for a
 * transition; after each write both are read again, so a change made elsewhere is refused
 * (`VERSION_CONFLICT`) and shown, never overwritten.
 */
const WorkOrderEditor = ({
  bridge,
  id,
}: {
  readonly bridge: ServiceBridge;
  readonly id: string;
}): ReactElement => {
  const term = useTerm();
  const invoke = useMemo(() => operationInvoke(bridge), [bridge]);
  const lookups = useMemo(() => createRefLookups(invoke), [invoke]);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [asking, setAsking] = useState<WorkOrderTransitionButton | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [cards, setCards] = useState<{ value: string; label: string }[]>([]);
  const [stockLine, setStockLine] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);

  const read = useCallback(async (): Promise<Loaded> => {
    const order = await recordOf<Order>(invoke("workorder.work-order:get", id));
    const [type, accounts, objects, types, lines, timeline] = await Promise.all(
      [
        recordOf<{ flow: string }>(invoke("workorder.type:get", order.type)),
        lookups.refLabels("account", [order.account]),
        lookups.refLabels(
          "asset_object",
          order.object === null ? [] : [order.object]
        ),
        lookups.refLabels("work_order_type", [order.type]),
        valueOf<Lines>(invoke("workorder.line.list", { workOrder: id })),
        valueOf<{ history: Step[] }>(invoke("workorder.timeline", { id })),
      ]
    );
    return {
      order,
      names: {
        account: nameOf(accounts, order.account),
        object: nameOf(objects, order.object),
        type: nameOf(types, order.type),
      },
      transitions: workOrderTransitions(type.flow),
      lines,
      history: timeline.history,
    };
  }, [id, invoke, lookups]);

  const reload = useCallback(() => {
    void read().then(
      (value) => {
        setLoaded(value);
        setError(null);
      },
      (cause: Error) => setError(cause.message)
    );
  }, [read]);
  useEffect(reload, [reload]);
  const searchCards = useCallback(
    (text: string) => {
      void lookups
        .options("product", text)
        .then(setCards, (cause: Error) => setProblem(cause.message));
    },
    [lookups]
  );
  useEffect(() => searchCards(""), [searchCards]);

  /** Reads the work order again after a write, awaited. */
  const load = async (): Promise<void> => {
    try {
      setLoaded(await read());
      setError(null);
    } catch (cause) {
      setError((cause as Error).message);
    }
  };

  /** A write: its refusal is the editor's problem; the work order is read again either way. */
  const write = async (work: () => Promise<string>): Promise<void> => {
    try {
      setNotice(await work());
      setProblem(null);
    } catch (cause) {
      setProblem((cause as Error).message);
    }
    await load();
  };

  if (loaded === null)
    return (
      <PatternState isLoading error={error} onRetry={reload}>
        {null}
      </PatternState>
    );
  const { order, names, lines, history, transitions } = loaded;

  const transit = (
    transition: WorkOrderTransitionButton,
    reason?: string
  ): void => {
    void write(async () => {
      await valueOf(
        invoke("workorder.transition", {
          id: order.id,
          version: order.version,
          transition: transition.key,
          reason,
        })
      );
      return `${transition.label}: tamam.`;
    });
  };

  const onLinesChange = async (
    changes: readonly GridChange<Line>[]
  ): Promise<void> => {
    const refused: string[] = [];
    for (const { row: line, columnKey, value } of changes) {
      await valueOf(
        columnKey === "approvalStatus"
          ? invoke("workorder.line.setApproval", {
              lines: [{ id: line.id, version: line.version }],
              status: value,
            })
          : invoke("workorder.line.update", {
              id: line.id,
              version: line.version,
              [columnKey]: value,
            })
      ).catch((cause: Error) => refused.push(cause.message));
    }
    await load();
    // The grid shows a refused edit's sentence on its cell.
    if (refused.length > 0) throw new Error(refused.join(" "));
  };

  const add = (event: FormEvent): void => {
    event.preventDefault();
    const quantity = parseQuantity(draft.quantity);
    const unitPrice = optional(draft.unitPrice, parsePrice);
    const vatRate = optional(draft.vatRate, parsePct);
    if (quantity === null || unitPrice === null || vatRate === null) {
      setProblem("Miktarı, fiyatı ve KDV'yi sayı olarak yazın.");
      return;
    }
    const description = draft.description.trim();
    void write(async () => {
      await valueOf(
        invoke("workorder.line.add", {
          workOrder: id,
          kind: draft.kind,
          quantity,
          approvalStatus: draft.approval,
          product: draft.product ?? undefined,
          description: description === "" ? undefined : description,
          unitPrice,
          vatRate,
        })
      );
      setDraft({ ...EMPTY_DRAFT, kind: draft.kind });
      (first.current as HTMLInputElement).focus();
      return "Kalem eklendi.";
    });
  };

  const isLocked = LOCKED.has(order.status);
  // A part line of a card: its warehouse, its serial or where it comes from (`PartStockPanel`).
  const partLines = lines.lines.filter(
    (line) => line.kind === "part" && line.itemId !== null
  );
  const chosenPart = partLines.find((line) => line.id === stockLine);
  const actions: DocumentAction[] = [
    ...transitions
      .filter((transition) => transition.from.includes(order.status))
      .map((transition) => ({
        id: transition.key,
        label: transition.label,
        isPrimary: transition.key === "complete",
        run: () =>
          transition.needsReason ? setAsking(transition) : transit(transition),
      })),
    {
      id: "print",
      label: "Yazdır",
      shortcut: "Mod+P",
      isWrite: false,
      run: () =>
        void bridge
          .invoke("outputs:print", { output: "work-order", record: id })
          .then((done) => setNotice(printedText(done))),
    },
  ];
  const states = WORK_ORDER_STATUS_OPTIONS;
  return (
    <>
      <DocumentEditor<Line>
        testId="work-order-editor"
        title={`${term("workOrder")} ${order.code}`}
        status={{ label: labelOf(states, order.status) }}
        isFinal={isLocked}
        error={error}
        onRetry={reload}
        problem={problem}
        header={
          <dl>
            <dt>{term("account")}</dt>
            <dd>{names.account}</dd>
            <dt>{term("object")}</dt>
            <dd>{names.object}</dd>
            <dt>{term("workOrderType")}</dt>
            <dd>{names.type}</dd>
            <dt>Şikâyet</dt>
            <dd>{order.complaint}</dd>
            <dt>Kapsam tipi</dt>
            <dd>{labelOf(COVERAGE_TYPE_OPTIONS, order.coverage_type)}</dd>
          </dl>
        }
        columns={COLUMNS}
        lines={lines.lines}
        lineKey={(line) => line.id}
        onLinesChange={onLinesChange}
        // Enter under the last line comes to the add form.
        onAddLine={() => first.current?.focus()}
        onRemoveLine={(line) =>
          void write(async () => {
            await valueOf(
              invoke("workorder.line.remove", {
                id: line.id,
                version: line.version,
              })
            );
            return "Kalem silindi.";
          })
        }
        totals={[
          { label: "Ara toplam", value: money(lines.total.net) },
          { label: "KDV", value: money(lines.total.vat) },
          {
            label: "Genel toplam",
            value: money(lines.total.gross),
            isGrand: true,
          },
        ]}
        actions={actions}
        footer={
          <>
            {isLocked ? null : (
              <form aria-label="Kalem ekle" onSubmit={add}>
                <Input
                  ref={first}
                  aria-label="Kalem açıklaması"
                  value={draft.description}
                  onChange={(event) =>
                    setDraft({ ...draft, description: event.target.value })
                  }
                />
                <Select
                  label="Kalem türü"
                  options={[...LINE_KIND_OPTIONS]}
                  value={draft.kind}
                  onChange={(kind) => setDraft({ ...draft, kind })}
                />
                <Field label={`Kart (${lower(term("product"))})`}>
                  {(props) => (
                    <Combobox
                      id={props.id}
                      options={cards}
                      value={draft.product}
                      onChange={(product) => setDraft({ ...draft, product })}
                      onSearch={searchCards}
                      isClearable
                      labels={{
                        placeholder: "Kartsız",
                        searchPlaceholder: "Kart ara",
                        emptyMessage: "Kart bulunamadı.",
                        clearLabel: "Kartı kaldır",
                      }}
                    />
                  )}
                </Field>
                <Input
                  aria-label="Kalem miktarı"
                  inputMode="decimal"
                  value={draft.quantity}
                  onChange={(event) =>
                    setDraft({ ...draft, quantity: event.target.value })
                  }
                />
                <Input
                  aria-label="Kalem birim fiyatı"
                  inputMode="decimal"
                  placeholder="Karttan"
                  value={draft.unitPrice}
                  onChange={(event) =>
                    setDraft({ ...draft, unitPrice: event.target.value })
                  }
                />
                <Input
                  aria-label="Kalem KDV oranı"
                  inputMode="decimal"
                  placeholder="Karttan"
                  value={draft.vatRate}
                  onChange={(event) =>
                    setDraft({ ...draft, vatRate: event.target.value })
                  }
                />
                <Select
                  label="Onay durumu"
                  options={[...LINE_APPROVAL_OPTIONS]}
                  value={draft.approval}
                  onChange={(approval) => setDraft({ ...draft, approval })}
                />
                <Button type="submit">Kalem ekle</Button>
              </form>
            )}
            {isLocked || partLines.length === 0 ? null : (
              <Select
                label="Parça stoğu"
                placeholder="Parça kalemi seçin"
                options={partLines.map((line) => ({
                  value: line.id,
                  label: line.description,
                }))}
                value={chosenPart === undefined ? null : chosenPart.id}
                onChange={setStockLine}
              />
            )}
            {isLocked || chosenPart === undefined ? null : (
              <PartStockPanel invoke={invoke} line={chosenPart} write={write} />
            )}
            {notice === null ? null : (
              <p role="status" data-testid="work-order-notice">
                {notice}
              </p>
            )}
            <Timeline
              label="Geçmiş"
              events={history.map((step, index) => ({
                id: `${String(index)}:${step.at}`,
                title: labelOf(states, step.to),
                time: formatDateTime(step.at),
                description: [
                  step.transition === null
                    ? null
                    : labelOf(
                        transitions.map(({ key, label }) => ({
                          value: key,
                          label,
                        })),
                        step.transition
                      ),
                  step.reason,
                ]
                  .filter(Boolean)
                  .join(" · "),
                status: "done",
              }))}
            />
            {INVOICED.has(order.status) ? (
              <WorkOrderInvoices bridge={bridge} workOrder={id} />
            ) : null}
          </>
        }
      />
      <PromptDialog
        isOpen={asking !== null}
        title={String(asking?.label)}
        label="Gerekçe"
        submitLabel="Tamam"
        cancelLabel="Vazgeç"
        closeLabel="Kapat"
        requiredLabel="(zorunlu)"
        isRequired
        inputMode="multiline"
        onClose={() => setAsking(null)}
        onSubmit={(reason) => {
          setAsking(null);
          transit(asking as WorkOrderTransitionButton, reason);
        }}
      />
    </>
  );
};

export { WorkOrderEditor };
