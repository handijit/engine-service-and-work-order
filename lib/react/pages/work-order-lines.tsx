import {
  LeaveQuestion,
  TableCard,
  useUnreadableCheck,
  WriteButton,
} from "@handijitcom/app-kit/react";
import { formatPct, formatQuantity } from "@handijitcom/app-kit";
import { withoutVat } from "@handijitcom/engine-service-and-work-order";
import {
  Button,
  ConfirmDialog,
  DataTable,
  Field,
  formatMoney,
  Input,
  Modal,
  MoneyInput,
  ReadOnlyValue,
  Select,
  Textarea,
  toast,
  TotalsList,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type {
  ComboboxOption,
  DataTableCellEdit,
  DataTableColumn,
} from "@handijitcom/ui";
import {
  checkCell,
  moneyCell,
  numberCell,
  searchCell,
  selectCell,
  textCell,
  useDraftRows,
} from "@handijitcom/ui/table-cells";
import type { ComponentProps, ReactElement, RefObject } from "react";
import { useCallback, useEffect, useId, useRef, useState } from "react";

import { Reference, sayError, useOpen, useService } from "../kit";
import type { Page } from "../kit";
import { classLabel, useQualityClasses } from "../quality";
import { useSearch } from "../use-search";
import { useTyped } from "./use-typed";

/**
 * The work of a job (ux/oto-servis.md 1.6): its parts, each typed in the table itself, the services
 * picked from the list in a table of their own, then the one labour typed for work of no list, who
 * did the job and what was done, and the one total.
 */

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
  readonly unitCode?: string | null;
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
};

/** The customer's money of the job (kuruş), as `workorder.money` answers it too. */
type JobMoney = {
  /** What the job comes to for its customer; less than the whole when another pays a part. */
  readonly total: number;
  readonly received: number;
  readonly remaining: number;
  /** Taken over what the job comes to. */
  readonly toReturn: number;
  /** What the customer owes in all, this job among it. */
  readonly balance: number;
};

/** `workorder.line.list`: the parts, the services and the labour, and what they come to as they are typed. */
type JobLines = {
  readonly lines: readonly Line[];
  /** Whether the job's prices are typed with their VAT in them ("KDV dahil"). */
  readonly isVatIncluded: boolean;
  /** An earlier version's job: a card's price comes to it without its VAT. */
  readonly isPricedNet: boolean;
  /** What the job comes to (kuruş): its lines as typed, what is let off, its VAT, the whole. */
  readonly amount: {
    readonly before: number;
    readonly discount: number;
    readonly vat: number;
    readonly gross: number;
  };
  readonly money: JobMoney;
  readonly warehouses: readonly {
    readonly id: string;
    readonly name: string;
  }[];
};

/** The lines of a job and the way they are written. */
type JobWork = {
  readonly data: JobLines | null;
  readonly parts: readonly Line[];
  readonly services: readonly Line[];
  readonly labour: Line | undefined;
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
  /**
   * The open new rows, while their tables are on the screen: `settled` saves them first. Null, or
   * why nothing goes on yet.
   */
  readonly draftsRef: RefObject<(() => Promise<string | null>) | null>;
};

/** Why nothing goes on while a new row is incomplete: the row itself says what. */
const UNFINISHED = "Yarım kalan satırı tamamlayın ya da silin.";

const ignore = (): void => undefined;
const NO_LINES: readonly Line[] = [];

/** Reads a job's lines, again at each `round`. */
const useJobWork = (
  workOrder: string,
  round: number,
  onWritten: () => void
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
  const write = useCallback<JobWork["write"]>(
    (save) => {
      const turn = last.current.then(async () => {
        try {
          await save(
            (id) => newest.current?.lines.find((line) => line.id === id) as Line
          );
          await read();
          written.current();
          return null;
        } catch (cause) {
          await read().catch(() => undefined);
          return sayError(cause);
        }
      });
      last.current = turn;
      return turn;
    },
    [read]
  );
  const draftsRef = useRef<(() => Promise<string | null>) | null>(null);
  const lines = data?.lines ?? NO_LINES;
  return {
    draftsRef,
    data,
    parts: lines.filter((line) => line.kind === "part"),
    services: lines.filter((line) => line.kind === "service"),
    labour: lines.find((line) => line.kind === "labour"),
    write,
    settled: useCallback(async () => {
      const unfinished = (await draftsRef.current?.()) ?? null;
      if (unfinished !== null) return unfinished;
      const problem = await last.current;
      last.current = Promise.resolve(null);
      return problem;
    }, []),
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
  unitPrice: null,
  net: 0,
  stock: null,
  included: null,
};

/** What a row's change comes to at once, before it is saved. */
const counted = <Row extends PartRow>(row: Row): Row => ({
  ...row,
  net: netOf(row.quantity, row.unitPrice ?? 0),
});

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
  const { call } = useService();
  const open = useOpen();
  const { options, search, isLoading } = usePartSearch();
  const { write, data } = work;
  const warehouses = data?.warehouses ?? [];
  const hasWarehouses = warehouses.length > 1;
  /** The card's price as the job's prices are typed. */
  const priceOf = (option: PartOption | null): number | null =>
    option?.price != null && data?.isPricedNet === true
      ? withoutVat(option.price, option.vatRate)
      : (option?.price ?? null);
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
        ? "Parçayı seçin."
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
      label: "Parça",
      isAlwaysVisible: true,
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
            placeholder: "Parça seçin",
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

/** A service as Hizmetler lists it (`catalog.service.list`). */
type ServiceCard = {
  readonly id: string;
  readonly name: string;
  readonly workTypeName: string | null;
  /** `Price4`. */
  readonly price: number;
  readonly isPackage: boolean;
  /** A model price's device model and its part's quality class (Model fiyatları). */
  readonly model?: string | null;
  readonly qualityClass?: string | null;
};
type ServiceOption = ComboboxOption & { readonly price: number };

/** A saved service, or one still being typed: `cardPrice` is what its card asks for it. */
type ServiceRow = PartRow & { readonly cardPrice?: number };

const EMPTY_SERVICE: ServiceRow = { ...EMPTY_ROW, kind: "service" };

/** The services found by what is typed, a job's own model first. */
const useServiceSearch = (device: string) => {
  const { call, profile } = useService();
  // A phone repair's model prices (Model fiyatları): each one a repair of one model and class.
  const isModelPriced = profile.qualityClasses === true;
  const classes = useQualityClasses();
  const [found, setFound] = useState<readonly ServiceCard[]>([]);
  const { run, isLoading } = useSearch<Page<ServiceCard>>();
  const search = useCallback(
    (text: string): void =>
      run(
        call<Page<ServiceCard>>("catalog.service.list", {
          ...(text === "" ? {} : { search: text }),
          ...(device === "" ? {} : { device }),
        }),
        (page) => setFound(page?.rows ?? [])
      ),
    [call, device, run]
  );
  const options = found.map((each): ServiceOption => ({
    value: each.id,
    label:
      isModelPriced && (each.model ?? null) !== null
        ? `${each.name} · ${each.model as string}`
        : each.name,
    description: [
      isModelPriced && (each.qualityClass ?? null) !== null
        ? classLabel(classes, each.qualityClass)
        : each.isPackage
          ? "Montaj paketi"
          : each.workTypeName,
      formatMoney(toKurus(each.price)),
    ]
      .filter(Boolean)
      .join(" · "),
    price: each.price,
  }));
  return { options, search, isLoading, isModelPriced };
};

/**
 * The services' columns and their new rows, as the parts': one of the list comes by its name and
 * price with its parts, one of no list as it is written.
 */
const useServiceRows = ({
  workOrder,
  device,
  work,
  isLocked,
  onRemove,
}: PartsProps & {
  readonly device: string;
  readonly onRemove: (row: ServiceRow) => void;
}) => {
  const { call } = useService();
  const { options, search, isLoading, isModelPriced } =
    useServiceSearch(device);
  const { write } = work;
  const drafts = useDraftRows<ServiceRow>({
    blank: () => EMPTY_SERVICE,
    missing: (row) =>
      row.description === ""
        ? "Hizmeti seçin ya da yazın."
        : row.unitPrice === null
          ? "Fiyatı yazın."
          : null,
    onSave: (row) =>
      write(async () => {
        if (row.productId === null) {
          await call("workorder.line.add", {
            workOrder,
            kind: "service",
            description: row.description,
            quantity: row.quantity,
            unitPrice: row.unitPrice,
          });
          return;
        }
        const { skipped } = await call<{ skipped: readonly string[] }>(
          "workorder.line.addService",
          {
            workOrder,
            service: row.productId,
            quantity: row.quantity,
            // The card's own price comes to the job as the job's prices are.
            ...(row.unitPrice === row.cardPrice
              ? {}
              : { price: row.unitPrice }),
          }
        );
        if (skipped.length > 0)
          toast.info(
            `Artık listede olmayan parça eklenmedi: ${skipped.join(", ")}.`
          );
      }),
  });
  const change = (
    row: ServiceRow,
    fields: Readonly<Record<string, unknown>>
  ): Promise<string | null> =>
    write((line) =>
      call("workorder.line.update", {
        id: row.id,
        version: line(row.id).version,
        ...fields,
      })
    );
  const edited = <Edit,>(edit: Edit) =>
    isLocked ? { readOnly: "final" as const } : { edit };
  const picked = searchCell<ServiceRow, ServiceOption>({
    value: (row) => row.productId ?? (row.description || null),
    valueLabel: (row) => row.description,
    options,
    onSearch: search,
    isLoading,
    labels: {
      placeholder: "Hizmet seçin ya da yazın",
      searchPlaceholder: isModelPriced
        ? "Model ya da onarımla arayın"
        : "Hizmet adıyla arayın",
      emptyMessage: "Listede yok; yazarak ekleyin.",
    },
    freeLabel: "Yazdığınız gibi eklenir",
    onSave: () => null,
    set: (row, value, option) =>
      counted({
        ...row,
        productId: option?.value ?? null,
        description: option?.label ?? value ?? "",
        unitPrice: option?.price ?? row.unitPrice,
        ...(option === null ? {} : { cardPrice: option.price }),
      }),
  });
  // A saved row keeps its card and its parts: only its words are changed.
  const renamed = textCell<ServiceRow>({
    value: (row) => row.description,
    onSave: (row, description) =>
      description === ""
        ? "Hizmetin adını yazın."
        : change(row, { description }),
  });
  const columns: DataTableColumn<ServiceRow>[] = [
    {
      key: "service",
      label: "Hizmet",
      isAlwaysVisible: true,
      render: wordsOf,
      ...edited<DataTableCellEdit<ServiceRow>>({
        draw: (slot) =>
          (slot.onDraftChange === undefined ? renamed : picked).draw(slot),
      }),
    },
    {
      key: "quantity",
      label: "Miktar",
      isNumeric: true,
      render: (row) =>
        `${formatQuantity(row.quantity as never, 2)}${row.unitCode === "HUR" ? " saat" : ""}`,
      ...edited(quantityCell<ServiceRow>(change)),
    },
    {
      key: "price",
      label: "Fiyat",
      isMoney: true,
      render: (row) =>
        row.unitPrice === null ? "" : formatMoney(toKurus(row.unitPrice)),
      ...edited(priceCell<ServiceRow>(change)),
    },
    {
      key: "amount",
      label: "Tutar",
      isMoney: true,
      isAlwaysVisible: true,
      readOnly: "computed",
      render: (row) => (row.unitPrice === null ? "" : formatMoney(row.net)),
    },
    ...(isLocked ? [] : [removeColumn<ServiceRow>(onRemove)]),
  ];
  return { columns, drafts };
};

/** What a labour without a name is called. */
const PLAIN_LABOUR = "İşçilik";
/** The labour is nobody's yet. */
const NOBODY = "";
/** An earlier version's job: its rows are several staff members', each paid for their own. */
const SEVERAL = "several";

/** İşçilik with its name, Usta and Yapılan işler: one of each for the job, saved as they are left. */
const LabourFields = ({
  workOrder,
  workDone,
  work,
  isLocked,
  rootRef,
}: {
  readonly workOrder: string;
  readonly workDone: string;
  readonly work: JobWork;
  readonly isLocked: boolean;
  readonly rootRef: RefObject<HTMLDivElement | null>;
}): ReactElement => {
  const { call, term } = useService();
  const { labour, services, write } = work;
  const save = (fields: Readonly<Record<string, unknown>>) =>
    write(() => call("workorder.labour.save", { workOrder, ...fields }));
  const [staff, setStaff] = useState<
    readonly {
      readonly value: string;
      readonly label: string;
      readonly isActive: boolean;
    }[]
  >([]);
  useEffect(() => {
    void call<Page<{ id: string; name: string; active: boolean }>>(
      "staff.employee:list",
      { limit: 200 }
    ).then(
      (page) =>
        setStaff(
          page.rows.map((row) => ({
            value: row.id,
            label: row.name,
            isActive: row.active,
          }))
        ),
      () => setStaff([])
    );
  }, [call]);
  const discount = useTyped<number | null>(
    work.data?.amount.discount || null,
    (kurus) =>
      write(() =>
        call("workorder.change", { workOrder, discount: kurus ?? 0 })
      ),
    "İndirim"
  );
  const amount = useTyped<number | null>(
    labour === undefined || labour.unitPrice === 0
      ? null
      : toKurus(labour.unitPrice),
    (kurus) => save({ unitPrice: toPrice(kurus ?? 0) }),
    "İşçilik"
  );
  const workers = [
    ...new Set(
      [...services, ...(labour === undefined ? [] : [labour])].flatMap(
        (line) => line.employeeId ?? []
      )
    ),
  ];
  const nameOf = (id: string | null): string =>
    staff.find((each) => each.value === id)?.label ?? "–";
  const workerNames = workers.map(nameOf).join(", ");
  const employee = useTyped<string | null>(
    workers.length > 1 ? SEVERAL : (workers[0] ?? null),
    (id) => save({ employee: id })
  );
  /** Who takes every row of a job of several; null while nobody is asked about. */
  const [asked, setAsked] = useState<{ readonly id: string | null } | null>(
    null
  );
  const name = useTyped<string>(
    labour === undefined || labour.description === PLAIN_LABOUR
      ? ""
      : labour.description,
    (text) => save({ name: text })
  );
  const [names, setNames] = useState<readonly string[]>([]);
  useEffect(() => {
    if (!isLocked)
      void call<readonly string[]>("workorder.labour.names", {}).then(
        setNames,
        () => setNames([])
      );
  }, [call, isLocked]);
  const namesId = useId();
  const done = useTyped<string>(workDone, (text) => save({ workDone: text }));
  if (isLocked)
    return (
      <div className="hd-service-labour">
        <ReadOnlyValue
          label={name.value || PLAIN_LABOUR}
          value={formatMoney(amount.value ?? 0)}
        />
        <ReadOnlyValue
          label={term("resource")}
          value={workers.length === 0 ? "–" : workerNames}
        />
        <div className="hd-service-labour__done">
          <ReadOnlyValue label="Yapılan işler" value={workDone || "–"} />
        </div>
      </div>
    );
  return (
    <div className="hd-service-labour" ref={rootRef}>
      <Field label="İşçilik adı" {...name.field}>
        {(props) => (
          <>
            <Input
              {...props}
              list={namesId}
              autoComplete="off"
              placeholder="Örn. motor indirme"
              value={name.value}
              onChange={(event) => name.change(event.target.value)}
              onBlur={name.leave}
              data-testid="labour-name"
            />
            <datalist id={namesId}>
              {names.map((each) => (
                <option key={each} value={each} />
              ))}
            </datalist>
          </>
        )}
      </Field>
      <Field label="İşçilik" {...amount.field}>
        {(props) => (
          <MoneyInput
            {...props}
            minorDigits={2}
            currency="TL"
            min={0}
            placeholder="0,00"
            value={amount.value}
            onChange={amount.change}
            onBlur={amount.leave}
            data-testid="labour-amount"
          />
        )}
      </Field>
      <Field label={term("resource")} {...employee.field}>
        {(props) => (
          <Select<string>
            id={props.id}
            label={term("resource")}
            // "Seçilmedi" takes the choice back; who left stays only where they are written.
            options={[
              { value: NOBODY, label: "Seçilmedi" },
              ...(workers.length > 1
                ? [{ value: SEVERAL, label: workerNames }]
                : []),
              ...staff
                .filter(
                  (each) => each.isActive || each.value === employee.value
                )
                .map(({ value, label }) => ({ value, label })),
            ]}
            value={employee.value ?? NOBODY}
            onChange={(id) => {
              const picked = id === NOBODY ? null : id;
              if (workers.length < 2) employee.pick(picked);
              else if (id !== SEVERAL) setAsked({ id: picked });
            }}
          />
        )}
      </Field>
      <ConfirmDialog
        isOpen={asked !== null}
        title="Bütün satırlar tek kişiye geçsin mi?"
        description={`Bu işin satırları ayrı kişilerde: ${workerNames}. Devam ederseniz bütün hizmet ve işçilik satırları ${
          asked?.id == null
            ? "kimsenin olmaz ve bu işten prim yazılmaz"
            : `${nameOf(asked.id)} adına geçer ve primi yalnız ona yazılır`
        }.`}
        confirmLabel="Satırları geçir"
        onConfirm={() => {
          if (asked !== null) employee.pick(asked.id);
          setAsked(null);
        }}
        onClose={() => setAsked(null)}
      />
      <Field label="İndirim" {...discount.field}>
        {(props) => (
          <MoneyInput
            {...props}
            minorDigits={2}
            currency="TL"
            min={0}
            placeholder="0,00"
            value={discount.value}
            onChange={discount.change}
            onBlur={discount.leave}
            data-testid="job-discount"
          />
        )}
      </Field>
      <div className="hd-service-labour__done">
        <Field label="Yapılan işler" {...done.field}>
          {(props) => (
            <Textarea
              {...props}
              rows={2}
              value={done.value}
              onChange={(event) => done.change(event.target.value)}
              onBlur={done.leave}
            />
          )}
        </Field>
      </div>
      <LeaveQuestion
        isDirty={
          amount.isDirty || discount.isDirty || employee.isDirty || done.isDirty
        }
      />
    </div>
  );
};

/** Under the job's work: what is let off and its VAT; the whole is on the job's bar. */
const totalsOf = (
  data: JobLines | null,
  isCancelled: boolean
): ComponentProps<typeof TotalsList>["items"] => {
  if (data === null) return [];
  const { amount, money, isVatIncluded } = data;
  const row = (term: string, kurus: number) => ({
    term,
    description: formatMoney(kurus),
  });
  // A cancelled job is owed by nobody.
  const others = isCancelled ? 0 : amount.gross - money.total;
  return [
    ...(amount.discount === 0 ? [] : [row("İndirim", -amount.discount)]),
    ...(isVatIncluded
      ? []
      : [
          row("KDV hariç tutar", amount.gross - amount.vat),
          row("KDV", amount.vat),
        ]),
    ...(others === 0 ? [] : [row("Diğer ödeyenin payı", others)]),
  ];
};

/** Parçalar, Hizmetler and İşçilik with the Toplam: the job's whole work. */
const WorkOrderLines = ({
  workOrder,
  workDone,
  device,
  work,
  isLocked,
  isCancelled,
}: PartsProps & {
  readonly isCancelled: boolean;
  /** Yapılan işler, as the job keeps it. */
  readonly workDone: string;
  /** The work order's object as named ("Apple iPhone 13"): its model's prices come first. */
  readonly device: string;
}): ReactElement => {
  const { call, lower } = useService();
  const [removed, setRemoved] = useState<Pick<
    Line,
    "id" | "kind" | "description"
  > | null>(null);
  const { columns, drafts } = usePartRows({
    workOrder,
    work,
    isLocked,
    onRemove: setRemoved,
  });
  const services = useServiceRows({
    workOrder,
    device,
    work,
    isLocked,
    onRemove: setRemoved,
  });
  const { parts, write } = work;
  const isService = removed?.kind === "service";
  const settleParts = drafts.settle;
  const settleServices = services.drafts.settle;
  const { draftsRef } = work;
  const unreadable = useUnreadableCheck();
  const labourRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    draftsRef.current = async () => {
      const done = [await settleParts(), await settleServices()];
      return done.every(Boolean) ? unreadable(labourRef.current) : UNFINISHED;
    };
    return () => {
      draftsRef.current = null;
    };
  }, [draftsRef, settleParts, settleServices, unreadable]);
  // What the total is made of; a kind with nothing in it has no row.
  const subtotals = [
    { term: "Parçalar", lines: parts },
    { term: "Hizmetler", lines: work.services },
    { term: "İşçilik", lines: work.labour === undefined ? [] : [work.labour] },
  ]
    .map(({ term, lines }) => ({
      term,
      amount: lines.reduce((sum, line) => sum + line.net, 0),
    }))
    .filter(({ amount }) => amount !== 0)
    .map(({ term, amount }) => ({ term, description: formatMoney(amount) }));
  const totals = [...subtotals, ...totalsOf(work.data, isCancelled)];
  const short = isLocked
    ? []
    : parts.filter((line) => line.stock?.toOrder === true);
  return (
    <>
      <TableCard
        title="Parçalar"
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
                  Parça ekle
                </WriteButton>
              ),
            })}
      >
        <DataTable<PartRow>
          label="Parçalar"
          columns={columns}
          rows={parts}
          getRowKey={(row) => row.id}
          draftRows={drafts}
          emptyMessage={isLocked ? "Parça kullanılmadı." : "Henüz parça yok."}
        />
        {short.length === 0 ? null : (
          <p className="hd-service-line__note hd-service-parts-note">
            {`Stokta olmayan: ${short.map((line) => line.description).join(", ")}. Sipariş edilecekler listesinde.`}
          </p>
        )}
        {!isLocked && parts.some((line) => line.included !== null) ? (
          <p className="hd-service-line__note hd-service-parts-note">
            Pakete dahil miktarın fazlası Hizmetler’e ayrı satır olarak eklenir.
          </p>
        ) : null}
      </TableCard>
      <TableCard
        title="Hizmetler"
        testId="job-services"
        {...(isLocked
          ? {}
          : {
              toolbar: (
                <WriteButton
                  type="button"
                  variant={UIVariant.SECONDARY}
                  onClick={services.drafts.add}
                  data-testid="add-service"
                >
                  Hizmet ekle
                </WriteButton>
              ),
            })}
      >
        <DataTable<ServiceRow>
          label="Hizmetler"
          columns={services.columns}
          rows={work.services}
          getRowKey={(row) => row.id}
          draftRows={services.drafts}
          emptyMessage={isLocked ? "Hizmet eklenmedi." : "Henüz hizmet yok."}
        />
      </TableCard>
      <TableCard
        title="İşçilik"
        {...(totals.length === 0
          ? {}
          : { totals: <TotalsList items={totals} /> })}
      >
        <LabourFields
          workOrder={workOrder}
          workDone={workDone}
          work={work}
          isLocked={isLocked}
          rootRef={labourRef}
        />
      </TableCard>
      <LeaveQuestion
        isDirty={drafts.hasUnsaved || services.drafts.hasUnsaved}
      />
      <ConfirmDialog
        isOpen={removed !== null}
        title={isService ? "Hizmet silinsin mi?" : "Parça silinsin mi?"}
        description={`${removed?.description ?? ""} ${lower("workOrder.abl")} çıkarılır.${isService && parts.length > 0 ? " Onunla gelen parçalar Parçalar’da kalır." : ""}`}
        confirmLabel={isService ? "Hizmeti sil" : "Parçayı sil"}
        variant="destructive"
        onClose={() => setRemoved(null)}
        onConfirm={async () => {
          if (removed === null) return;
          const { id } = removed;
          const problem = await write((line) =>
            call("workorder.line.remove", { id, version: line(id).version })
          );
          if (problem !== null) toast.error(problem);
          setRemoved(null);
        }}
      />
    </>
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
  const { call } = useService();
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
      title="Parçalar"
      size="lg"
      footer={
        <>
          <WriteButton
            type="button"
            variant={UIVariant.SECONDARY}
            onClick={drafts.add}
          >
            Parça ekle
          </WriteButton>
          <Button type="button" onClick={onClose}>
            Kapat
          </Button>
        </>
      }
    >
      <DataTable<PartRow>
        label="Parçalar"
        columns={columns}
        rows={work.parts}
        getRowKey={(row) => row.id}
        draftRows={drafts}
        emptyMessage="Henüz parça yok."
      />
      <LeaveQuestion isDirty={drafts.hasUnsaved} />
    </Modal>
  );
};

export type { JobLines, JobMoney, JobWork, Line };
export { JobPartsDialog, useJobWork, WorkOrderLines };
