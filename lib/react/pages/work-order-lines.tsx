import {
  LeaveQuestion,
  TableCard,
  WriteButton,
} from "@handijitcom/app-kit/react";
import { formatQuantity } from "@handijitcom/app-kit";
import {
  Button,
  Combobox,
  ConfirmDialog,
  DataTable,
  Field,
  formatMoney,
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
import type { ReactElement } from "react";
import { useCallback, useEffect, useRef, useState } from "react";

import { Reference, sayError, useOpen, useService } from "../kit";
import type { Page } from "../kit";
import { classLabel, useQualityClasses } from "../quality";
import { useSearch } from "../use-search";

/**
 * The work of a job (ux/oto-servis.md 1.6): its parts, each typed in the table itself, and under
 * them the one labour with who did it and what was done, then the one total.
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
  /** `Qty4`. */
  readonly quantity: number;
  /** `Price4`. */
  readonly unitPrice: number;
  /** Kuruş. */
  readonly net: number;
  readonly stock: { readonly toOrder: boolean } | null;
  /** What its montaj paketi includes of a part line (`Qty4`); null for a line of none. */
  readonly included: number | null;
};

/** `workorder.line.list`: the parts and the labour, and what they come to as they are typed. */
type JobLines = {
  readonly lines: readonly Line[];
  /** Kuruş. */
  readonly total: number;
  /** The VAT that came on top of the total at Teslim et (kuruş); 0 while it is in it. */
  readonly vatOnTop: number;
  /** What the customer still owes of the job (kuruş). */
  readonly due: number;
  readonly warehouses: readonly {
    readonly id: string;
    readonly name: string;
  }[];
};

/** The lines of a job and the way they are written. */
type JobWork = {
  readonly data: JobLines | null;
  readonly parts: readonly Line[];
  readonly labour: Line | undefined;
  /**
   * One write at a time, over the lines as the one before it left them; it ends once they are read
   * again. A refusal is answered in the user's words.
   */
  readonly write: (
    save: (line: (id: string) => Line) => Promise<unknown>
  ) => Promise<string | null>;
  /** Ends when nothing typed is on its way any more. */
  readonly settled: () => Promise<unknown>;
};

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
  const last = useRef<Promise<unknown>>(Promise.resolve());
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
  const lines = data?.lines ?? NO_LINES;
  return {
    data,
    parts: lines.filter((line) => line.kind === "part"),
    labour: lines.find((line) => line.kind === "labour"),
    write,
    settled: useCallback(() => last.current, []),
  };
};

type Product = {
  readonly id: string;
  readonly name: string;
  readonly code: string;
  /** What the shop holds (`Qty4`); null for a card that keeps no stock. */
  readonly on_hand: number | null;
  /** `Price4`. */
  readonly sale_price: number | null;
};

/** A part as the table's list offers it. */
type PartOption = ComboboxOption & {
  readonly price: number | null;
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
const counted = (row: PartRow): PartRow => ({
  ...row,
  net: netOf(row.quantity, row.unitPrice ?? 0),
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
}: PartsProps & { readonly onRemove: (row: PartRow) => void }) => {
  const { call } = useService();
  const open = useOpen();
  const { options, search, isLoading } = usePartSearch();
  const { write, data } = work;
  const warehouses = data?.warehouses ?? [];
  const hasWarehouses = warehouses.length > 1;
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

  const columns: DataTableColumn<PartRow>[] = [
    {
      key: "part",
      label: "Parça",
      isAlwaysVisible: true,
      render: (row) =>
        isLocked ? (
          <Reference
            text={row.description}
            onOpen={open("part", row.productId)}
          />
        ) : (
          row.description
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
              unitPrice: option?.price ?? row.unitPrice,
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
      ...edited(
        numberCell<PartRow>({
          scaleDigits: 4,
          min: 1,
          value: (row) => row.quantity,
          onSave: (row, quantity) =>
            quantity === null || quantity <= 0
              ? "Miktarı yazın."
              : change(row, { quantity }),
          set: (row, quantity) =>
            counted({ ...row, quantity: quantity ?? row.quantity }),
        })
      ),
    },
    {
      key: "price",
      label: "Fiyat",
      isMoney: true,
      render: (row) =>
        row.unitPrice === null ? "" : formatMoney(toKurus(row.unitPrice)),
      ...edited(
        moneyCell<PartRow>({
          minorDigits: 2,
          min: 0,
          placeholder: "–",
          value: (row) =>
            row.unitPrice === null ? null : toKurus(row.unitPrice),
          onSave: (row, kurus) =>
            kurus === null
              ? "Fiyatı yazın."
              : change(row, { unitPrice: toPrice(kurus) }),
          set: (row, kurus) =>
            counted({
              ...row,
              unitPrice: kurus === null ? null : toPrice(kurus),
            }),
        })
      ),
    },
    ...(isLocked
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
    ...(isLocked
      ? []
      : [
          {
            key: "remove",
            srLabel: "İşlem",
            isAlwaysVisible: true,
            render: (row: PartRow) => (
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
          },
        ]),
  ];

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
  return { columns, drafts };
};

/** A field that saves itself when it is left: what is typed, until the job says it. */
const useTyped = <Value,>(
  saved: Value,
  save: (value: Value) => Promise<string | null>
) => {
  const [typed, setTyped] = useState<{ readonly value: Value } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const commit = async (value: Value): Promise<void> => {
    if (Object.is(value, saved)) {
      setTyped(null);
      return;
    }
    const problem = await save(value);
    setError(problem);
    // What was typed since stays.
    if (problem === null)
      setTyped((now) => (now !== null && now.value !== value ? now : null));
  };
  return {
    value: typed === null ? saved : typed.value,
    isDirty: typed !== null,
    change: (value: Value): void => {
      setTyped({ value });
      setError(null);
    },
    leave: (): void => {
      if (typed !== null) void commit(typed.value);
    },
    pick: (value: Value): void => {
      setTyped({ value });
      void commit(value);
    },
    field: error === null ? {} : { error },
  };
};

/** A service as Hizmetler lists it (`catalog.service.list`). */
type ServiceOption = {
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

/** Hizmet seç: a service's price joins the labour, its work what was done, its parts the table. */
const ServicePicker = ({
  workOrder,
  device,
  work,
}: {
  readonly workOrder: string;
  readonly device: string;
  readonly work: JobWork;
}): ReactElement => {
  const { call, profile } = useService();
  // A phone repair's model prices (Model fiyatları): each one a repair of one model and class.
  const isModelPriced = profile.qualityClasses === true;
  const classes = useQualityClasses();
  const [services, setServices] = useState<readonly ServiceOption[]>([]);
  const { run, isLoading } = useSearch<Page<ServiceOption>>();
  const search = useCallback(
    (text: string): void =>
      run(
        call<Page<ServiceOption>>("catalog.service.list", {
          ...(text === "" ? {} : { search: text }),
          ...(device === "" ? {} : { device }),
        }),
        (page) => setServices(page?.rows ?? [])
      ),
    [call, device, run]
  );
  useEffect(() => {
    search("");
  }, [search]);
  const add = async (service: string): Promise<void> => {
    const problem = await work.write(async () => {
      const added = await call<{
        skipped: readonly string[];
        short: readonly string[];
      }>("workorder.line.addService", { workOrder, service });
      if (added.skipped.length > 0)
        toast.info(
          `Artık listede olmayan parça eklenmedi: ${added.skipped.join(", ")}.`
        );
    });
    if (problem !== null) toast.error(problem);
  };
  const label = isModelPriced ? "Model fiyatı ya da onarım" : "Hizmet";
  return (
    <Field label={label}>
      {(props) => (
        <Combobox<string>
          {...props}
          label={label}
          options={services.map((each) => ({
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
          }))}
          // A pick is added at once: the field is empty for the next.
          value={null}
          onChange={(service) => {
            if (service !== null) void add(service);
          }}
          onSearch={search}
          isLoading={isLoading}
          labels={{
            placeholder: "Listeden ekleyin",
            searchPlaceholder: isModelPriced
              ? "Model ya da onarımla arayın"
              : "Hizmet adıyla arayın",
            emptyMessage: "Listede kayıt yok.",
          }}
        />
      )}
    </Field>
  );
};

/** The labour is nobody's yet. */
const NOBODY = "";

/** İşçilik, Usta and Yapılan işler: one of each for the job, saved as they are left. */
const LabourFields = ({
  workOrder,
  workDone,
  device,
  work,
  isLocked,
}: {
  readonly workOrder: string;
  readonly workDone: string;
  readonly device: string;
  readonly work: JobWork;
  readonly isLocked: boolean;
}): ReactElement => {
  const { call, term } = useService();
  const { labour, write } = work;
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
  const amount = useTyped<number | null>(
    labour === undefined || labour.unitPrice === 0
      ? null
      : toKurus(labour.unitPrice),
    (kurus) => save({ unitPrice: toPrice(kurus ?? 0) })
  );
  const employee = useTyped<string | null>(labour?.employeeId ?? null, (id) =>
    save({ employee: id })
  );
  const done = useTyped<string>(workDone, (text) => save({ workDone: text }));
  if (isLocked)
    return (
      <div className="hd-service-labour">
        <ReadOnlyValue label="İşçilik" value={formatMoney(amount.value ?? 0)} />
        <ReadOnlyValue
          label={term("resource")}
          value={
            staff.find((each) => each.value === employee.value)?.label ?? "–"
          }
        />
        <div className="hd-service-labour__done">
          <ReadOnlyValue label="Yapılan işler" value={workDone || "–"} />
        </div>
      </div>
    );
  return (
    <div className="hd-service-labour">
      <div className="hd-service-labour__service">
        <ServicePicker workOrder={workOrder} device={device} work={work} />
      </div>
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
              ...staff
                .filter(
                  (each) => each.isActive || each.value === employee.value
                )
                .map(({ value, label }) => ({ value, label })),
            ]}
            value={employee.value ?? NOBODY}
            onChange={(id) => employee.pick(id === NOBODY ? null : id)}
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
        isDirty={amount.isDirty || employee.isDirty || done.isDirty}
      />
    </div>
  );
};

/** Parçalar, İşçilik and Toplam: the job's whole work on one card. */
const WorkOrderLines = ({
  workOrder,
  workDone,
  device,
  work,
  isLocked,
  isWaiting,
  onWaiting,
}: PartsProps & {
  /** Yapılan işler, as the job keeps it. */
  readonly workDone: string;
  /** The work order's object as named ("Apple iPhone 13"): its model's prices come first. */
  readonly device: string;
  /** "Parça bekliyor": a mark on the job; undefined where it cannot be put (the device is out). */
  readonly isWaiting: boolean;
  readonly onWaiting?: ((isWaiting: boolean) => void) | undefined;
}): ReactElement => {
  const { call, lower } = useService();
  const [removed, setRemoved] = useState<PartRow | null>(null);
  const { columns, drafts } = usePartRows({
    workOrder,
    work,
    isLocked,
    onRemove: setRemoved,
  });
  const { parts, write } = work;
  const { total = 0, vatOnTop = 0 } = work.data ?? {};
  const short = isLocked
    ? []
    : parts.filter((line) => line.stock?.toOrder === true);
  return (
    <TableCard
      title="Parçalar"
      {...(isLocked
        ? {}
        : {
            toolbar: (
              <>
                {onWaiting === undefined ? null : (
                  <WriteButton
                    type="button"
                    variant={UIVariant.SECONDARY}
                    aria-pressed={isWaiting}
                    onClick={() => onWaiting(!isWaiting)}
                  >
                    {isWaiting ? "Parça geldi" : "Parça bekliyor"}
                  </WriteButton>
                )}
                <WriteButton
                  type="button"
                  variant={UIVariant.SECONDARY}
                  onClick={drafts.add}
                  data-testid="add-part"
                >
                  Parça ekle
                </WriteButton>
              </>
            ),
          })}
      totals={
        <TotalsList
          items={
            vatOnTop === 0
              ? [
                  {
                    term: "Toplam",
                    description: formatMoney(total),
                    isTotal: true,
                  },
                ]
              : [
                  { term: "KDV hariç tutar", description: formatMoney(total) },
                  { term: "KDV", description: formatMoney(vatOnTop) },
                  {
                    term: "Toplam",
                    description: formatMoney(total + vatOnTop),
                    isTotal: true,
                  },
                ]
          }
        />
      }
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
          Pakete dahil miktarın fazlası İşçilik tutarına eklenir.
        </p>
      ) : null}
      <LabourFields
        workOrder={workOrder}
        workDone={workDone}
        device={device}
        work={work}
        isLocked={isLocked}
      />
      <LeaveQuestion isDirty={drafts.hasUnsaved} />
      <ConfirmDialog
        isOpen={removed !== null}
        title="Parça silinsin mi?"
        description={`${removed?.description ?? ""} ${lower("workOrder.abl")} çıkarılır.`}
        confirmLabel="Parçayı sil"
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
  const { call } = useService();
  const work = useJobWork(workOrder, 0, ignore);
  const { columns, drafts } = usePartRows({
    workOrder,
    work,
    isLocked: false,
    onRemove: ({ id }) =>
      void work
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

export type { JobWork, Line };
export { JobPartsDialog, useJobWork, WorkOrderLines };
