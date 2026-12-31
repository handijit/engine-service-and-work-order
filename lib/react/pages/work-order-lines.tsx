import {
  LeaveQuestion,
  TableCard,
  useUnreadableCheck,
  WriteButton,
} from "@handijitcom/app-kit/react";
import { formatPct, formatQuantity } from "@handijitcom/app-kit";
import type { Discount } from "@handijitcom/app-kit";
import {
  jobLabour,
  withoutVat,
} from "@handijitcom/engine-service-and-work-order";
import type { JobLabour } from "@handijitcom/engine-service-and-work-order";
import {
  Button,
  ConfirmDialog,
  DataTable,
  formatMoney,
  Modal,
  toast,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { ComboboxOption, DataTableColumn } from "@handijitcom/ui";
import {
  checkCell,
  moneyCell,
  numberCell,
  searchCell,
  selectCell,
  textCell,
  useDraftRows,
} from "@handijitcom/ui/table-cells";
import type { ReactElement, RefObject } from "react";
import { useCallback, useEffect, useRef, useState } from "react";

import { Reference, sayError, useOpen, useService } from "../kit";
import { savedWork } from "../saved-work";
import type { Page } from "../kit";
import { useSearch } from "../use-search";

/**
 * The work of a job (ux/oto-servis.md 1.6): its lines as they are read and written, and its parts,
 * each typed in the table itself. Its labour is `job-labour.tsx`'s, what it comes to `job-sum.tsx`'s.
 */

/** What a labour without a name is called. */
const PLAIN_LABOUR = "İşçilik";

/** A work order line as `workorder.line.list` answers it. */
type Line = {
  readonly id: string;
  readonly version: number;
  readonly kind: string;
  readonly description: string;
  readonly itemId: string | null;
  /** The part's card (its page); null for a part as it was written. */
  readonly productId: string | null;
  /** The card is followed by its serial numbers. */
  readonly isSerial: boolean;
  readonly serialNo: string | null;
  /** Set on a part line of a card that keeps stock. */
  readonly warehouseId: string | null;
  readonly deductStock: boolean;
  readonly employeeId: string | null;
  /** `Qty4`; hours on an earlier version's labour row (`HUR`). */
  readonly quantity: number;
  readonly unitCode: string;
  /** The quality class its card had (Model fiyatları). */
  readonly partClass?: string | null;
  /** `Pct2`: an earlier version's row alone has one. */
  readonly discountRate?: number;
  /** The customer pays this row of a job another pays for (an earlier version's). */
  readonly isCustomerPaid?: boolean;
  /** `Price4`. */
  readonly unitPrice: number;
  /** Kuruş. */
  readonly net: number;
  readonly stock: { readonly toOrder: boolean } | null;
  /** What its montaj paketi includes of a part line (`Qty4`); null for a line of none. */
  readonly included: number | null;
  /** The part lines that came with a work picked from a card. */
  readonly brought: readonly string[];
  /** A new row's own rate (`Pct2`), its card's. */
  readonly vatRate?: number;
};

/** The customer's money of the job (kuruş), as `workorder.money` answers it too. */
type JobMoney = {
  /** What the job comes to for its customer; less than the whole when another pays a part. */
  readonly total: number;
  readonly received: number;
  readonly remaining: number;
  /** Taken over what the job comes to. */
  readonly toReturn: number;
  /** What was taken for the job and closed another debt of the customer. */
  readonly elsewhere: number;
  /** What the customer owes in all, this job among it. */
  readonly balance: number;
};

/** `workorder.line.list`: the parts and the labour's rows, and what they come to as they are typed. */
type JobLines = {
  readonly lines: readonly Line[];
  /** Whether the job's prices are typed with their VAT in them ("KDV dahil"). */
  readonly isVatIncluded: boolean;
  /** The business's rate (`Pct2`), a row of no card's. */
  readonly vatRate: number;
  /** What the job comes to (kuruş): its lines as typed, what is let off, its VAT, the whole. */
  readonly amount: {
    readonly before: number;
    readonly discount: number;
    /** "İskonto (%10)", "İskonto". */
    readonly discountName: string;
    readonly vat: number;
    readonly gross: number;
  };
  /** The discount as it was typed: a percent, or what it comes to. */
  readonly discount: Discount | null;
  readonly money: JobMoney;
  readonly warehouses: readonly {
    readonly id: string;
    readonly name: string;
  }[];
};

/** What the rows still being typed come to (kuruş), and the VAT that comes on top of them. */
type Typed = {
  readonly parts: number;
  /** What the labour being typed is over the saved one. */
  readonly labour: number;
  readonly vat: number;
};
const NOTHING_TYPED: Typed = { parts: 0, labour: 0, vat: 0 };

/** The job with the rows being typed in its sums, as it will be once they are saved. */
const withTyped = (data: JobLines, typed: Typed): JobLines => {
  const net = typed.parts + typed.labour;
  if (net === 0) return data;
  const { amount, discount, money } = data;
  const before = amount.before + net;
  // A percent is taken of the new rows too; an amount stays as it is.
  const off =
    discount !== null && "rate" in discount
      ? Math.round((net * discount.rate) / 10_000)
      : 0;
  const kept = (net - off) / net;
  const vat = Math.round(
    (typed.vat + (typed.labour * data.vatRate) / 10_000) * kept
  );
  const gross = amount.gross + net - off + (data.isVatIncluded ? 0 : vat);
  const more = gross - amount.gross;
  // Another payer's part is not worked out here: the job's own total alone moves.
  const isCustomers = money.total === amount.gross;
  const owed = money.remaining - money.toReturn + (isCustomers ? more : 0);
  return {
    ...data,
    amount: {
      ...amount,
      before,
      discount: amount.discount + off,
      vat: amount.vat + vat,
      gross,
    },
    money: {
      ...money,
      total: money.total + (isCustomers ? more : 0),
      remaining: Math.max(0, owed),
      toReturn: Math.max(0, -owed),
    },
  };
};

/** The lines of a job and the way they are written. */
type JobWork = {
  /** As it is saved, with the rows being typed in its sums. */
  readonly data: JobLines | null;
  readonly typed: Typed;
  readonly setTyped: (typed: Partial<Typed>) => void;
  readonly parts: readonly Line[];
  /** The labour's rows of cards and of earlier versions, under its one amount. */
  readonly services: readonly Line[];
  /** The labour's own line: its name, and its amount beyond the rows. */
  readonly labourLine: Line | undefined;
  /** The whole labour, as it is shown. */
  readonly labour: JobLabour;
  /**
   * One write at a time, over the lines as the one before it left them; it ends once they are read
   * again. A refusal is answered in the user's words.
   */
  readonly write: (
    save: (line: (id: string) => Line) => Promise<unknown>
  ) => Promise<string | null>;
  /**
   * Ends when nothing typed is on its way any more: null, or why the last of it was not saved
   * (said once).
   */
  readonly settled: () => Promise<string | null>;
  /** Says why nothing goes on, in place of what was said before; null takes that away. */
  readonly say: (problem: string | null) => void;
  /**
   * The open new rows, while their table is on the screen: `settled` saves them first; false while
   * one is not complete.
   */
  readonly draftsRef: RefObject<(() => Promise<boolean>) | null>;
};

/** Why nothing goes on while a new row is incomplete: the row itself says what. */
const UNFINISHED = "Yarım kalan satırı tamamlayın ya da silin.";

const ignore = (): void => undefined;
const NO_LINES: readonly Line[] = [];

/** Reads a job's lines, again at each `round`. */
const useJobWork = (
  workOrder: string,
  round: number,
  onWritten: () => void,
  /** Where amounts are typed on the page: one that cannot be read holds what is asked next. */
  fieldsRef?: RefObject<HTMLDivElement | null>
): JobWork => {
  const { call } = useService();
  const [data, setData] = useState<JobLines | null>(null);
  const newest = useRef<JobLines | null>(null);
  const asked = useRef(0);
  const last = useRef<Promise<string | null>>(Promise.resolve(null));
  const written = useRef(onWritten);
  useEffect(() => {
    written.current = onWritten;
  });
  const read = useCallback(async (): Promise<void> => {
    asked.current += 1;
    const turn = asked.current;
    const found = await call<JobLines>("workorder.line.list", { workOrder });
    if (turn !== asked.current) return;
    newest.current = found;
    setData(found);
  }, [call, workOrder]);
  useEffect(() => {
    // The page says a job that cannot be read.
    read().catch(() => undefined);
  }, [read, round]);
  const said = useRef<number | null>(null);
  const say = useCallback((problem: string | null): void => {
    if (said.current !== null) toast.dismiss(said.current);
    said.current = problem === null ? null : toast.error(problem);
  }, []);
  // It does not outlive the page it is of.
  useEffect(() => () => say(null), [say]);
  const write = useCallback<JobWork["write"]>(
    (save) => {
      const turn = last.current.then(async () => {
        try {
          await save(
            (id) => newest.current?.lines.find((line) => line.id === id) as Line
          );
          await read();
          written.current();
          say(null);
          return null;
        } catch (cause) {
          await read().catch(() => undefined);
          return sayError(cause);
        }
      });
      last.current = turn;
      return turn;
    },
    [read, say]
  );
  const draftsRef = useRef<(() => Promise<boolean>) | null>(null);
  const unreadable = useUnreadableCheck();
  const [typed, setTypedRows] = useState(NOTHING_TYPED);
  const setTyped = useCallback(
    (rows: Partial<Typed>): void =>
      setTypedRows((current) => ({ ...current, ...rows })),
    []
  );
  const lines = data?.lines ?? NO_LINES;
  return {
    draftsRef,
    data: data === null ? null : withTyped(data, typed),
    typed,
    setTyped,
    parts: lines.filter((line) => line.kind === "part"),
    services: lines.filter((line) => line.kind === "service"),
    labourLine: lines.find((line) => line.kind === "labour"),
    labour: jobLabour(lines, PLAIN_LABOUR),
    write,
    say,
    settled: useCallback(async () => {
      if ((await draftsRef.current?.()) === false) return UNFINISHED;
      const unread = unreadable(fieldsRef?.current ?? null);
      if (unread !== null) return unread;
      const problem = await last.current;
      last.current = Promise.resolve(null);
      return problem;
    }, [fieldsRef, unreadable]),
  };
};

type Product = {
  readonly id: string;
  readonly name: string;
  readonly code: string;
  /** What the shop holds (`Qty4`); null for a card that keeps no stock. */
  readonly on_hand: number | null;
  /** `Price4`, its VAT in it. */
  readonly sale_price: number | null;
  readonly vat: { readonly sale: { readonly rate: number } };
};

/** A part as the table's list offers it. */
type PartOption = ComboboxOption & {
  readonly price: number | null;
  readonly vatRate: number;
  readonly isStocked: boolean;
};

/** The parts found by what is typed (`catalog.product:list`). */
const usePartSearch = () => {
  const { call } = useService();
  const [options, setOptions] = useState<readonly PartOption[]>([]);
  const { run, isLoading } = useSearch<Page<Product>>();
  const search = useCallback(
    (text: string): void => {
      run(
        call<Page<Product>>("catalog.product:list", {
          ...(text === "" ? {} : { search: text }),
          filters: { kind: ["stock"] },
          limit: 30,
        }),
        (page) =>
          setOptions(
            (page?.rows ?? []).map((row) => ({
              value: row.id,
              label: row.name,
              description: [
                row.on_hand === null
                  ? ""
                  : `Stokta ${formatQuantity(row.on_hand as never, 2)}`,
                row.code,
              ]
                .filter(Boolean)
                .join(" · "),
              price: row.sale_price,
              vatRate: row.vat.sale.rate,
              isStocked: row.on_hand !== null,
            }))
          )
      );
    },
    [call, run]
  );
  return { options, search, isLoading };
};

/** Kuruş of a `Price4`, and back. */
const toKurus = (price: number): number => Math.round(price / 100);
const toPrice = (kurus: number): number => kurus * 100;

/** A row's words with what an earlier version's row has beside its price. */
const wordsOf = (
  row: Pick<Line, "description" | "discountRate" | "isCustomerPaid">
): string =>
  [
    row.description,
    (row.discountRate ?? 0) > 0
      ? `${formatPct(row.discountRate as never)} iskontolu`
      : "",
    row.isCustomerPaid === true ? "müşteri öder" : "",
  ]
    .filter(Boolean)
    .join(" · ");

/** What a new row comes to so far: its quantity at its price. */
const netOf = (quantity: number, price: number): number =>
  Math.round((quantity * price) / 1_000_000);

/** A row of the table: a saved part, or one still being typed (no `id`, maybe no price yet). */
type PartRow = Omit<Line, "unitPrice"> & { readonly unitPrice: number | null };

const EMPTY_ROW: PartRow = {
  id: "",
  version: 0,
  kind: "part",
  description: "",
  itemId: null,
  productId: null,
  isSerial: false,
  serialNo: null,
  warehouseId: null,
  deductStock: true,
  employeeId: null,
  quantity: 10_000,
  unitCode: "",
  unitPrice: null,
  net: 0,
  stock: null,
  included: null,
  brought: [],
};

/** What a row's change comes to at once, before it is saved. */
const counted = <Row extends PartRow>(row: Row): Row => ({
  ...row,
  net: netOf(row.quantity, row.unitPrice ?? 0),
});

/** The rows of a table still being typed: one nobody typed in is not saved. */
const typedRows = (
  items: readonly { readonly row: PartRow; readonly isTouched: boolean }[]
): readonly PartRow[] =>
  items.filter(({ isTouched }) => isTouched).map(({ row }) => row);
const netOfRows = (rows: readonly PartRow[]): number =>
  rows.reduce((sum, { net }) => sum + net, 0);

type Change<Row> = (
  row: Row,
  fields: Readonly<Record<string, unknown>>
) => Promise<string | null>;

const quantityCell = <Row extends PartRow>(change: Change<Row>) =>
  numberCell<Row>({
    scaleDigits: 4,
    min: 1,
    value: (row) => row.quantity,
    onSave: (row, quantity) =>
      quantity === null || quantity <= 0
        ? "Miktarı yazın."
        : change(row, { quantity }),
    set: (row, quantity) =>
      counted({ ...row, quantity: quantity ?? row.quantity }),
  });

const priceCell = <Row extends PartRow>(change: Change<Row>) =>
  moneyCell<Row>({
    minorDigits: 2,
    min: 0,
    placeholder: "–",
    value: (row) => (row.unitPrice === null ? null : toKurus(row.unitPrice)),
    onSave: (row, kurus) =>
      kurus === null
        ? "Fiyatı yazın."
        : change(row, { unitPrice: toPrice(kurus) }),
    set: (row, kurus) =>
      counted({ ...row, unitPrice: kurus === null ? null : toPrice(kurus) }),
  });

const removeColumn = <Row extends PartRow>(
  onRemove: (row: Row) => void | Promise<void>
): DataTableColumn<Row> => ({
  key: "remove",
  srLabel: "İşlem",
  isAlwaysVisible: true,
  render: (row) => (
    <div className="hd-service-actions hd-service-nowrap">
      <WriteButton
        type="button"
        size={UISize.SMALL}
        variant={UIVariant.GHOST}
        aria-label={`Sil: ${row.description}`}
        onClick={() => onRemove(row)}
      >
        Sil
      </WriteButton>
    </div>
  ),
});

/**
 * A card's price as the job's prices are typed: without its VAT on a job whose VAT comes on top, so
 * the customer pays what the card says either way.
 */
const cardPriceOf = <Price extends number | null>(
  { price, vatRate }: { readonly price: Price; readonly vatRate: number },
  job: JobLines | null
): number | Price =>
  price !== null && job?.isVatIncluded === false
    ? withoutVat(price, vatRate)
    : price;

type PartsProps = {
  readonly workOrder: string;
  readonly work: JobWork;
  /** The job is over: its parts are only read. */
  readonly isLocked: boolean;
};

/** The parts' columns and their new rows. */
const usePartRows = ({
  workOrder,
  work,
  isLocked,
  onRemove,
}: PartsProps & {
  readonly onRemove: (row: PartRow) => void | Promise<void>;
}) => {
  const { call, head, term } = useService();
  const open = useOpen();
  const { options, search, isLoading } = usePartSearch();
  const { write, data } = work;
  const warehouses = data?.warehouses ?? [];
  const hasWarehouses = warehouses.length > 1;
  const priceOf = (option: PartOption | null): number | null =>
    option === null ? null : cardPriceOf(option, data);
  const change = (
    row: PartRow,
    fields: Readonly<Record<string, unknown>>
  ): Promise<string | null> =>
    write((line) =>
      call("workorder.line.update", {
        id: row.id,
        version: line(row.id).version,
        ...fields,
      })
    );
  const setSerial = (id: string, version: number, serialNo: string | null) =>
    call("parts.serial.assign", { line: id, version, serialNo });
  const edited = <Edit,>(edit: Edit) =>
    isLocked ? { readOnly: "final" as const } : { edit };
  const drafts = useDraftRows<PartRow>({
    blank: () => EMPTY_ROW,
    missing: (row) =>
      row.description === ""
        ? `${head("part.acc")} seçin.`
        : row.unitPrice === null
          ? "Fiyatı yazın."
          : null,
    onSave: (row) =>
      write(() =>
        call("workorder.line.add", {
          workOrder,
          quantity: row.quantity,
          unitPrice: row.unitPrice,
          ...(row.productId === null
            ? { description: row.description }
            : { product: row.productId }),
          ...(row.warehouseId === null ? {} : { deductStock: row.deductStock }),
        })
      ),
  });
  // A job without a part that keeps stock has nothing to ask of the shelf.
  const isStockAsked =
    !isLocked &&
    [...work.parts, ...drafts.items.map(({ row }) => row)].some(
      ({ warehouseId }) => warehouseId !== null
    );

  const columns: DataTableColumn<PartRow>[] = [
    {
      key: "part",
      label: term("part"),
      isAlwaysVisible: true,
      // A long name takes a second line: the amounts stay in sight beside Tutar.
      isWrapped: true,
      render: (row) =>
        isLocked ? (
          <Reference text={wordsOf(row)} onOpen={open("part", row.productId)} />
        ) : (
          wordsOf(row)
        ),
      ...edited(
        searchCell<PartRow, PartOption>({
          value: (row) => row.productId ?? (row.description || null),
          valueLabel: (row) => row.description,
          options,
          onSearch: search,
          isLoading,
          labels: {
            placeholder: `${term("part")} seçin`,
            searchPlaceholder: "Ad ya da kodla arayın",
            emptyMessage: "Listede yok; yazarak ekleyin.",
          },
          freeLabel: "Yazdığınız gibi eklenir",
          onSave: (row, value, option) =>
            change(
              row,
              option === null
                ? { product: null, description: value ?? "" }
                : { product: option.value }
            ),
          set: (row, value, option) =>
            counted({
              ...row,
              productId: option?.value ?? null,
              description: option?.label ?? value ?? "",
              warehouseId: option?.isStocked === true ? "" : null,
              ...(option === null ? {} : { vatRate: option.vatRate }),
              unitPrice: priceOf(option) ?? row.unitPrice,
            }),
        })
      ),
    },
    // Only a part followed by its serial numbers asks for one.
    ...((data?.lines ?? []).some((line) => line.isSerial)
      ? [
          {
            key: "serial",
            label: "Seri no",
            render: (row: PartRow) => row.serialNo ?? "",
            ...edited(
              textCell<PartRow>({
                placeholder: "Seri no",
                value: (row) => row.serialNo ?? "",
                canEdit: (row) => row.isSerial && row.deductStock,
                onSave: (row, value) =>
                  write((line) =>
                    setSerial(row.id, line(row.id).version, value || null)
                  ),
              })
            ),
          },
        ]
      : []),
    ...(hasWarehouses
      ? [
          {
            key: "warehouse",
            label: "Depo",
            render: (row: PartRow) =>
              warehouses.find((each) => each.id === row.warehouseId)?.name ??
              "",
            ...edited(
              selectCell<PartRow, string>({
                options: warehouses.map((each) => ({
                  value: each.id,
                  label: each.name,
                })),
                placeholder: "Depo seçin",
                value: (row) => row.warehouseId,
                canEdit: (row) => row.warehouseId !== null && row.deductStock,
                onSave: (row, warehouse) =>
                  write(async (line) => {
                    const { version, serialNo } = line(row.id);
                    // A serial belongs to its warehouse: it is let go before the part moves.
                    const seen =
                      serialNo === null
                        ? version
                        : await setSerial(row.id, version, null);
                    await call("workorder.line.update", {
                      id: row.id,
                      version: seen,
                      warehouse,
                    });
                  }),
              })
            ),
          },
        ]
      : []),
    {
      key: "quantity",
      label: "Miktar",
      isNumeric: true,
      render: (row) => formatQuantity(row.quantity as never, 2),
      ...edited(quantityCell<PartRow>(change)),
    },
    {
      key: "price",
      label: "Fiyat",
      isMoney: true,
      render: (row) =>
        row.unitPrice === null ? "" : formatMoney(toKurus(row.unitPrice)),
      ...edited(priceCell<PartRow>(change)),
    },
    ...(!isStockAsked
      ? []
      : [
          {
            key: "stock",
            label: "Stoktan düş",
            // A written part and a card that keeps no stock have nothing to take from it.
            render: () => "–",
            edit: checkCell<PartRow>({
              value: (row) => row.deductStock,
              canEdit: (row) => row.warehouseId !== null,
              onSave: (row, deductStock) => change(row, { deductStock }),
              set: (row, deductStock) => ({ ...row, deductStock }),
            }),
          },
        ]),
    {
      key: "amount",
      label: "Tutar",
      isMoney: true,
      isAlwaysVisible: true,
      readOnly: "computed",
      render: (row) => (row.unitPrice === null ? "" : formatMoney(row.net)),
    },
    ...(isLocked ? [] : [removeColumn<PartRow>(onRemove)]),
  ];

  return { columns, drafts };
};

/** Parçalar of a job, each typed in the table itself. */
const JobPartsCard = ({
  workOrder,
  work,
  isLocked,
}: PartsProps): ReactElement => {
  const { call, lower, head, term } = useService();
  const [removed, setRemoved] = useState<PartRow | null>(null);
  const { columns, drafts } = usePartRows({
    workOrder,
    work,
    isLocked,
    onRemove: setRemoved,
  });
  const { parts, write } = work;
  const remove = async (): Promise<void> => {
    if (removed === null) return;
    const { id } = removed;
    const problem = await write((line) =>
      call("workorder.line.remove", { id, version: line(id).version })
    );
    if (problem !== null) toast.error(problem);
    setRemoved(null);
  };
  // What is typed is in the sums at once.
  const { setTyped, data } = work;
  const defaultRate = data?.vatRate ?? 0;
  const typedParts = typedRows(drafts.items);
  const partsNet = netOfRows(typedParts);
  const typedVat = typedParts.reduce(
    (sum, { net, vatRate = defaultRate }) =>
      sum + Math.round((net * vatRate) / 10_000),
    0
  );
  useEffect(() => {
    setTyped({ parts: partsNet, vat: typedVat });
  }, [setTyped, partsNet, typedVat]);
  // A row completed or removed is no longer asked for.
  const { say } = work;
  const isTyping = typedParts.length > 0;
  useEffect(() => {
    if (!isTyping) say(null);
  }, [say, isTyping]);
  const settleParts = drafts.settle;
  const { draftsRef } = work;
  useEffect(() => {
    draftsRef.current = settleParts;
    return () => {
      draftsRef.current = null;
    };
  }, [draftsRef, settleParts]);
  const short = isLocked
    ? []
    : parts.filter((line) => line.stock?.toOrder === true);
  return (
    <TableCard
      title={term("part.plural")}
      {...(isLocked
        ? {}
        : {
            toolbar: (
              <WriteButton
                type="button"
                variant={UIVariant.SECONDARY}
                onClick={drafts.add}
                data-testid="add-part"
              >
                {`${term("part")} ekle`}
              </WriteButton>
            ),
          })}
    >
      <DataTable<PartRow>
        label={term("part.plural")}
        columns={columns}
        rows={parts}
        getRowKey={(row) => row.id}
        // An empty row left open is nothing: a job handed over shows what was written.
        {...(isLocked ? {} : { draftRows: drafts })}
        emptyMessage={
          isLocked
            ? `${term("part")} kullanılmadı.`
            : `Henüz ${lower("part")} yok.`
        }
      />
      {short.length === 0 ? null : (
        <p className="hd-service-line__note hd-service-parts-note">
          {`Stokta olmayan: ${short.map((line) => line.description).join(", ")}. Sipariş edilecekler listesinde.`}
        </p>
      )}
      {!isLocked && parts.some((line) => line.included !== null) ? (
        <p className="hd-service-line__note hd-service-parts-note">
          Pakete dahil miktarın fazlası burada ayrı satır olarak ücretlenir.
        </p>
      ) : null}
      <LeaveQuestion isDirty={drafts.hasUnsaved} save={() => savedWork(work)} />
      <ConfirmDialog
        isOpen={removed !== null}
        title={`${term("part")} silinsin mi?`}
        description={`${removed?.description ?? ""} ${lower("workOrder.abl")} çıkarılır.`}
        confirmLabel={`${head("part.acc")} sil`}
        variant="destructive"
        onClose={() => setRemoved(null)}
        onConfirm={remove}
      />
    </TableCard>
  );
};

/** A job's parts alone in a window, on a page that is not the work order's (Saha dönüşü). */
const JobPartsDialog = ({
  workOrder,
  onClose,
}: {
  readonly workOrder: string;
  readonly onClose: () => void;
}): ReactElement => {
  const { call, lower, term } = useService();
  const work = useJobWork(workOrder, 0, ignore);
  const { columns, drafts } = usePartRows({
    workOrder,
    work,
    isLocked: false,
    onRemove: ({ id }) =>
      work
        .write((line) =>
          call("workorder.line.remove", { id, version: line(id).version })
        )
        .then((problem) => {
          if (problem !== null) toast.error(problem);
        }),
  });
  return (
    <Modal
      isOpen
      onClose={onClose}
      title={term("part.plural")}
      size="lg"
      footer={
        <>
          <WriteButton
            type="button"
            variant={UIVariant.SECONDARY}
            onClick={drafts.add}
          >
            {`${term("part")} ekle`}
          </WriteButton>
          <Button type="button" onClick={onClose}>
            Kapat
          </Button>
        </>
      }
    >
      <DataTable<PartRow>
        label={term("part.plural")}
        columns={columns}
        rows={work.parts}
        getRowKey={(row) => row.id}
        draftRows={drafts}
        emptyMessage={`Henüz ${lower("part")} yok.`}
      />
      <LeaveQuestion isDirty={drafts.hasUnsaved} />
    </Modal>
  );
};

export type { JobLines, JobMoney, JobWork, Line };
export { JobPartsCard, JobPartsDialog, PLAIN_LABOUR, useJobWork, wordsOf };
