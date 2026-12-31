import { vatText } from "@handijitcom/domain-product";
import type { ProductVat } from "@handijitcom/domain-product";
import {
  RecordPage,
  TableCard,
  WriteButton,
  useLanding,
  useNavigation,
  WriteFormDialog,
  useTabState,
} from "@handijitcom/app-kit/react";
import {
  Button,
  Combobox,
  ConfirmDialog,
  DataTable,
  Field,
  FormGrid,
  FormGridItem,
  formatDate,
  formatMoney,
  Input,
  MoneyInput,
  ReadOnlyValue,
  Textarea,
  toast,
  UIVariant,
} from "@handijitcom/ui";
import type { DataTableColumn } from "@handijitcom/ui";
import { moneyCell, numberCell } from "@handijitcom/ui/table-cells";
import type { ReactElement } from "react";
import { useEffect, useState } from "react";

import {
  Reference,
  saveCell,
  sayError,
  useLoad,
  useOpen,
  useService,
} from "../kit";
import { useSearch } from "../use-search";
import type { Page } from "../kit";
import { filledColumns } from "./job-columns";
import { rateOf, rateText, VAT_PROBLEM, VatField } from "./vat-field";
import type { ServiceRoute } from "../routes";

/** A ready work (a service card) as `catalog.service.get` and its list answer it. */
type Service = {
  readonly id: string;
  readonly version: number;
  readonly code: string;
  readonly name: string;
  readonly workType: string | null;
  readonly workTypeName: string | null;
  /** With VAT (`Price4`). */
  readonly price: number;
  /** Its own rate; null takes the company's (`vat`). */
  readonly vatRate: number | null;
  /** Why its own rate is 0 % (GİB's code). */
  readonly exemption: string | null;
  readonly vat: ProductVat;
  readonly description: string;
  readonly workHours: number | null;
  /** A montaj paketi: its price includes its parts up to their quantities. */
  readonly isPackage: boolean;
  readonly parts: readonly {
    readonly product: string;
    readonly code: string;
    readonly name: string;
    readonly quantity: number;
    /** The part's unit ("adet", "m"). */
    readonly unit: string;
    readonly isGone: boolean;
  }[];
};

/** A part of the stock list (`catalog.product:list`). */
type Part = {
  readonly id: string;
  readonly code: string;
  readonly name: string;
};

/** `Price4` (kuruş × 100) to kuruş and back: the money field keeps two decimals. */
const toKurus = (price4: number): number => Math.round(price4 / 100);
const toPrice4 = (kurus: number): number => kurus * 100;
/** `Qty4` as a whole piece count and back. */
const pieces = (qty4: number): string =>
  (qty4 / 10_000).toLocaleString("tr-TR");

/** How often a ready work was done this month, what it came to and when it was done last. */
type Figures = {
  readonly id: string;
  /** `Qty4`. */
  readonly quantity: number;
  readonly net: number;
  readonly lastOn: string | null;
};

/** What a ready work's cell writes: its own value, the rest of the card as it is. */
const useServiceSave = (reload: () => void) => {
  const { call } = useService();
  return (
    { id }: Service,
    fields: Readonly<Record<string, unknown>>
  ): Promise<string | null> =>
    saveCell(async () => {
      await call("catalog.service.save", { id, ...fields });
      reload();
    });
};

/** A ready work's price in its table, typed in place. */
const priceColumn = <Row extends Service>(
  save: ReturnType<typeof useServiceSave>
): DataTableColumn<Row> => ({
  key: "price",
  label: "Fiyat",
  isMoney: true,
  isAlwaysVisible: true,
  render: (row) => formatMoney(toKurus(row.price)),
  edit: moneyCell<Row>({
    minorDigits: 2,
    min: 0,
    value: (row) => toKurus(row.price),
    onSave: (row, kurus) =>
      kurus === null ? "Fiyatı yazın." : save(row, { price: toPrice4(kurus) }),
  }),
});

/** The list is searched once it is longer than a look. */
const MANY = 10;

/**
 * İş emirleri › İş türleri's Hazır işler (ux/oto-servis.md 1.11): the works the shop does often,
 * each with its price and the parts it brings; İşçilik adı offers them on a job. None is made for
 * the user.
 */
const ReadyWorks = (): ReactElement => {
  const { call, lower, term } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const open = useOpen();
  const land = useLanding<ServiceRoute>();
  const [search, setSearch] = useTabState("ready-search", "");
  const [round, setRound] = useState(0);
  const [isAdding, setAdding] = useState(false);
  const list = useLoad(
    () =>
      call<Page<Service>>("catalog.service.list", {
        ...(search === "" ? {} : { search }),
        packages: false,
      }),
    [search, round]
  );
  const rows = list.data?.rows ?? [];
  const done = useLoad(
    () => call<readonly Figures[]>("catalog.service.figures", {}),
    [round]
  );
  const figures = new Map((done.data ?? []).map((each) => [each.id, each]));
  const save = useServiceSave(list.reload);
  return (
    <>
      <TableCard
        title="Hazır işler"
        testId="ready-works"
        toolbar={
          <>
            {rows.length > MANY || search !== "" ? (
              <Input
                aria-label="Hazır iş ara"
                placeholder="Ad ya da kodla arayın"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            ) : null}
            <WriteButton
              type="button"
              variant={UIVariant.SECONDARY}
              onClick={() => setAdding(true)}
            >
              Hazır iş ekle
            </WriteButton>
          </>
        }
        footer={`İşçilik adı yazılırken çıkar; seçilince fiyatı işçiliğe, ${lower("part.plural")} işe eklenir.`}
      >
        <DataTable<Service>
          label="Hazır işler"
          rows={rows}
          emptyMessage={
            search === ""
              ? `Henüz hazır iş yok. Sık yaptığınız işleri fiyatıyla ekleyin; kullandığı ${lower("part.plural")} da yazılabilir.`
              : "Bulunamadı."
          }
          getRowKey={(row) => row.id}
          onRowActivate={(row) =>
            navigation.navigate({ view: "service", id: row.id })
          }
          columns={filledColumns<Service>(rows, [
            {
              key: "name",
              label: "Ad",
              className: "hd-service-name",
              isAlwaysVisible: true,
              render: (row) => (
                <Reference text={row.name} onOpen={open("service", row.id)} />
              ),
            },
            priceColumn(save),
            {
              key: "parts",
              label: term("part.plural"),
              isFilled: (row) => row.parts.length > 0,
              render: (row) =>
                row.parts.length === 0
                  ? "–"
                  : `${String(row.parts.length)} ${lower("part")}`,
            },
            {
              key: "times",
              label: "Bu ay",
              isNumeric: true,
              isFilled: (row) => (figures.get(row.id)?.quantity ?? 0) !== 0,
              render: (row) => {
                const times = figures.get(row.id)?.quantity ?? 0;
                return times === 0 ? "–" : `${pieces(times)} kez`;
              },
            },
            {
              key: "net",
              label: "Bu ay tutarı (KDV hariç)",
              isNumeric: true,
              isFilled: (row) => (figures.get(row.id)?.net ?? 0) !== 0,
              render: (row) => {
                const net = figures.get(row.id)?.net ?? 0;
                return net === 0 ? "–" : formatMoney(net);
              },
            },
            {
              key: "last",
              label: "Son yapıldığı gün",
              className: "hd-service-nowrap",
              isFilled: (row) => (figures.get(row.id)?.lastOn ?? null) !== null,
              render: (row) => {
                const last = figures.get(row.id)?.lastOn ?? null;
                return last === null ? "–" : formatDate(last);
              },
            },
          ])}
        />
      </TableCard>
      {isAdding ? (
        <ServiceDialog
          onClose={() => setAdding(false)}
          onSaved={(saved) => {
            setAdding(false);
            setRound((value) => value + 1);
            land({ view: "service", id: saved });
          }}
        />
      ) : null}
    </>
  );
};

/**
 * A ready work's page: its price, what is done and its parts; a montaj
 * paketi's (`route` "package") with the parts its price includes.
 */
const ServicePage = ({
  id,
  route = "service",
}: {
  readonly id: string;
  readonly route?: "service" | "package";
}): ReactElement => {
  const { call, lower, term, profile } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const land = useLanding<ServiceRoute>();
  const [round, setRound] = useState(0);
  const [dialog, setDialog] = useState<"edit" | "remove" | null>(null);
  const load = useLoad(
    () => call<Service>("catalog.service.get", { id }),
    [id, round]
  );
  const service = load.data;
  const save = useServiceSave(load.reload);
  // A montaj paketi's page belongs to Parça ve stok › Montaj paketleri and a model's price's to
  // Model fiyatları, in its words; a ready work's to İş türleri.
  const isPackage = service?.isPackage ?? route === "package";
  const isModelPriced = profile.qualityClasses === true;
  const list: ServiceRoute = isModelPriced
    ? { view: "parts", tab: "model-prices" }
    : isPackage
      ? { view: "parts", tab: "packages" }
      : { view: "work-orders", tab: "types" };
  const words = isModelPriced
    ? { one: "Model fiyatı", many: "Model fiyatları", remove: "Fiyatı sil" }
    : isPackage
      ? { one: "Montaj paketi", many: "Montaj paketleri", remove: "Paketi sil" }
      : { one: "Hazır iş", many: "İş türleri", remove: "Hazır işi sil" };
  const remove = async (): Promise<void> => {
    if (service === null) return;
    try {
      await call("catalog.service.remove", {
        id: service.id,
        version: service.version,
      });
      toast.success(`${service.name} silindi.`);
      land(list, "replace");
    } catch (cause) {
      toast.error(sayError(cause));
      setDialog(null);
    }
  };
  return (
    <>
      <RecordPage
        title={service?.name ?? words.one}
        {...(service === null
          ? {}
          : {
              meta: formatMoney(toKurus(service.price)),
              nextStep: {
                label: "Düzenle",
                onClick: () => setDialog("edit"),
              },
            })}
        back={{
          label: words.many,
          onClick: () => navigation.navigate(list),
        }}
        actions={[
          {
            id: "remove",
            label: words.remove,
            isDanger: true,
            onSelect: () => setDialog("remove"),
          },
        ]}
        isLoading={load.isLoading && load.data === null}
        error={load.error}
        onRetry={load.reload}
        testId="service"
        tabs={[
          {
            id: "summary",
            label: "Özet",
            content:
              service === null ? null : (
                <FormGrid>
                  <FormGridItem span={4}>
                    <ReadOnlyValue label="Kod" value={service.code} />
                  </FormGridItem>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label="Fiyat"
                      value={formatMoney(toKurus(service.price))}
                    />
                  </FormGridItem>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label="KDV oranı"
                      value={vatText(service.vat)}
                    />
                  </FormGridItem>
                  <FormGridItem span={12}>
                    <ReadOnlyValue
                      label="Yapılan işler"
                      value={
                        service.description === "" ? "–" : service.description
                      }
                    />
                  </FormGridItem>
                  <FormGridItem span={12}>
                    <DataTable<Service["parts"][number]>
                      label={
                        isPackage
                          ? `Pakete dahil ${lower("part.plural")}`
                          : term("part.plural")
                      }
                      rows={service.parts}
                      getRowKey={(row) => row.product}
                      emptyMessage={
                        isPackage
                          ? `Pakete ${lower("part")} dahil değil.`
                          : `Bu işle ${lower("part")} gelmez.`
                      }
                      onRowActivate={(row) =>
                        navigation.navigate({ view: "part", id: row.product })
                      }
                      columns={[
                        {
                          key: "name",
                          label: term("part"),
                          isAlwaysVisible: true,
                          render: (row) =>
                            row.isGone ? `${row.name} (artık yok)` : row.name,
                        },
                        {
                          key: "code",
                          label: "Stok kodu",
                          render: (row) => row.code,
                        },
                        {
                          key: "quantity",
                          label: isPackage ? "Dahil miktar" : "Adet",
                          isNumeric: true,
                          render: (row) =>
                            `${pieces(row.quantity)} ${row.unit}`,
                          edit: numberCell({
                            scaleDigits: 4,
                            min: 1,
                            value: (row) => row.quantity,
                            onSave: (row, quantity) =>
                              quantity === null || quantity <= 0
                                ? "Miktarı yazın."
                                : save(service, {
                                    parts: service.parts.map((part) => ({
                                      product: part.product,
                                      quantity:
                                        part.product === row.product
                                          ? quantity
                                          : part.quantity,
                                    })),
                                  }),
                          }),
                        },
                      ]}
                    />
                  </FormGridItem>
                </FormGrid>
              ),
          },
        ]}
      />
      {dialog === "edit" && service !== null ? (
        <ServiceDialog
          isPackage={isPackage}
          service={service}

          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            setRound((value) => value + 1);
          }}
        />
      ) : null}
      <ConfirmDialog
        isOpen={dialog === "remove"}
        title={`${service?.name ?? words.one} silinsin mi?`}
        description={`Listeden çıkar; eklendiği ${lower("workOrder.plural")} değişmez.`}
        confirmLabel={words.remove}
        variant="destructive"
        onClose={() => setDialog(null)}
        onConfirm={remove}
      />
    </>
  );
};

/** A part row of the form. */
type PartRow = { readonly product: string | null; readonly quantity: string };

/**
 * Hazır iş ekle / Düzenle (FormDialog 640): ad, fiyat, yapılan işler, the VAT rate under Diğer bilgiler and the parts it brings along (a part from the stock list and its
 * quantity; no price is kept for them). Paket ekle (`isPackage`): a montaj paketi, whose
 * price includes those quantities of its parts.
 */
const ServiceDialog = ({
  service,
  isPackage = false,
  onClose,
  onSaved,
}: {
  readonly service?: Service;
  readonly isPackage?: boolean;
  readonly onClose: () => void;
  readonly onSaved: (id: string) => void;
}): ReactElement => {
  const { call, lower, term } = useService();
  const [name, setName] = useState(service?.name ?? "");
  const [price, setPrice] = useState<number | null>(
    service === undefined ? null : toKurus(service.price)
  );
  const [vat, setVat] = useState(rateText(service?.vatRate));
  const [exemption, setExemption] = useState(service?.exemption ?? null);
  const [description, setDescription] = useState(service?.description ?? "");
  const [parts, setParts] = useState<readonly PartRow[]>(
    (service?.parts ?? []).map((part) => ({
      product: part.product,
      quantity: pieces(part.quantity),
    }))
  );
  // The parts the last search found, and every part met so far (a row's pick keeps its name).
  const [results, setResults] = useState<readonly Part[]>([]);
  const [known, setKnown] = useState<ReadonlyMap<string, Part>>(
    new Map(
      (service?.parts ?? []).map((part) => [
        part.product,
        { id: part.product, code: part.code, name: part.name },
      ])
    )
  );
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const partSearch = useSearch<Page<Part>>();
  const searchParts = (text: string): void => {
    partSearch.run(
      call<Page<Part>>("catalog.product:list", {
        ...(text === "" ? {} : { search: text }),
        filters: { kind: ["stock"] },
        limit: 30,
      }),
      (page) => {
        if (page === null) return;
        setResults(page.rows);
        setKnown(
          (current) =>
            new Map([
              ...current,
              ...page.rows.map((row) => [row.id, row] as const),
            ])
        );
      }
    );
  };
  const isCounted = (row: PartRow): boolean => {
    const count = Number(row.quantity.replace(",", "."));
    return Number.isFinite(count) && count > 0;
  };
  useEffect(() => searchParts(""), []); // eslint-disable-line react-hooks/exhaustive-deps -- once
  const submit = async (): Promise<void> => {
    const vatRate = rateOf(vat);
    const rows = parts.filter((row) => row.product !== null);
    const found = {
      ...(name.trim() === ""
        ? { name: isPackage ? "Paketin adını yazın." : "İşin adını yazın." }
        : {}),
      ...(price === null ? { price: "Fiyatı yazın." } : {}),
      ...(vatRate === undefined ? { vat: VAT_PROBLEM } : {}),
      ...(rows.every(isCounted)
        ? {}
        : {
            parts: isPackage
              ? `Her ${lower("part.gen")} dahil miktarını sıfırdan büyük yazın.`
              : `Her ${lower("part.gen")} adedini sıfırdan büyük yazın.`,
          }),
    };
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setSaving(true);
    try {
      const saved = await call<string>("catalog.service.save", {
        ...(service === undefined
          ? {}
          : { id: service.id, version: service.version }),
        name: name.trim(),
        price: toPrice4(price as number),
        vatRate,
        exemption,
        description: description.trim(),
        parts: rows.map((row) => ({
          product: row.product as string,
          quantity: Math.round(Number(row.quantity.replace(",", ".")) * 10_000),
        })),
        ...(service === undefined && isPackage ? { isPackage: true } : {}),
      });
      toast.success(`${name.trim()} kaydedildi.`);
      onSaved(service?.id ?? saved);
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={
        service !== undefined
          ? service.name
          : isPackage
            ? "Paket ekle"
            : "Hazır iş ekle"
      }
      submitLabel="Kaydet"
      onSubmit={submit}
      isSubmitting={isSaving}
      isDirty={name !== (service?.name ?? "") || price !== null}
      error={error}
      size="standard"
      testId="service-dialog"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field label="Ad" error={errors.name} isRequired>
            {(props) => (
              <Input
                {...props}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={6}>
          <Field label="Fiyat" error={errors.price} isRequired>
            {(props) => (
              <MoneyInput
                {...props}
                minorDigits={2}
                currency="TL"
                value={price}
                onChange={setPrice}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field
            label="Yapılan işler"
            hint="İşin Yapılan işler alanına yazılır."
          >
            {(props) => (
              <Textarea
                {...props}
                rows={3}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field
            label={
              isPackage
                ? `Pakete dahil ${lower("part.plural")}`
                : term("part.plural")
            }
            error={errors.parts}
            hint={
              isPackage
                ? `Fiyat bu miktarları kapsar. Fazlası kullanılırsa ${lower("part.gen")} fiyatıyla ayrı satır olarak eklenir.`
                : `İş seçilince ${lower("workOrder.dat")} bunlar da eklenir.`
            }
          >
            {() => (
              <div className="hd-service-parts">
                {parts.map((row, index) => (
                  <div
                    className="hd-service-part"
                    key={`${String(index)}:${row.product ?? ""}`}
                  >
                    <Combobox<string>
                      label={`${term("part")} ${String(index + 1)}`}
                      options={[
                        ...(row.product === null ||
                        results.some((each) => each.id === row.product)
                          ? []
                          : [known.get(row.product)].filter(
                              (each): each is Part => each !== undefined
                            )),
                        ...results,
                      ].map((each) => ({
                        value: each.id,
                        label: each.name,
                        description: each.code,
                      }))}
                      value={row.product}
                      onChange={(value) =>
                        setParts(
                          parts.map((each, at) =>
                            at === index ? { ...each, product: value } : each
                          )
                        )
                      }
                      onSearch={searchParts}
                      isLoading={partSearch.isLoading}
                      labels={{
                        placeholder: `${term("part")} seçin`,
                        searchPlaceholder: "Ad ya da kodla arayın",
                        emptyMessage: "Bulunamadı.",
                        clearLabel: "Seçimi kaldır",
                      }}
                    />
                    <Input
                      aria-label={`${term("part")} ${String(index + 1)} ${isPackage ? "dahil miktarı" : "adedi"}`}

                      aria-invalid={
                        errors.parts !== undefined &&
                        row.product !== null &&
                        !isCounted(row)
                      }
                      inputMode="decimal"
                      value={row.quantity}
                      onChange={(event) =>
                        setParts(
                          parts.map((each, at) =>
                            at === index
                              ? { ...each, quantity: event.target.value }
                              : each
                          )
                        )
                      }
                    />
                    <Button
                      type="button"
                      variant={UIVariant.SECONDARY}
                      onClick={() =>
                        setParts(parts.filter((_, at) => at !== index))
                      }
                    >
                      Çıkar
                    </Button>
                  </div>
                ))}
                <Button
                  type="button"
                  variant={UIVariant.SECONDARY}
                  onClick={() =>
                    setParts([...parts, { product: null, quantity: "1" }])
                  }
                >
                  {`${term("part")} ekle`}
                </Button>
              </div>
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <VatField
            value={vat}
            onChange={setVat}
            exemption={exemption}
            onExemption={setExemption}
            taken={service?.vat}
            error={errors.vat}
          />
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

/**
 * Parça ve stok › Montaj paketleri (kombi servis): each package with the parts its price includes
 * and its price; a row opens its page.
 */
const PackageTable = ({
  rows,
  reload,
}: {
  readonly rows: readonly Service[];
  readonly reload: () => void;
}): ReactElement => {
  const { lower } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const open = useOpen();
  const save = useServiceSave(reload);
  return (
    <DataTable<Service>
      label="Montaj paketleri"
      rows={[...rows]}
      getRowKey={(row) => row.id}
      onRowActivate={(row) =>
        navigation.navigate({ view: "package", id: row.id })
      }
      columns={[
        {
          key: "name",
          label: "Paket",
          isAlwaysVisible: true,
          render: (row) => (
            <Reference text={row.name} onOpen={open("package", row.id)} />
          ),
        },
        // Before the parts, however many they are: it is read whole at 1280 pixels.
        priceColumn(save),
        {
          key: "parts",
          label: `Dahil ${lower("part.plural")}`,
          // On as many lines as they need: all of them are the package's price.
          className: "hd-service-wrap",
          render: (row) =>
            row.parts.length === 0
              ? "–"
              : row.parts
                  .map((part) => `${part.name} × ${pieces(part.quantity)}`)
                  .join(", "),
        },
      ]}
    />
  );
};

export type { Part, Service };
export {
  PackageTable,
  priceColumn,
  ServiceDialog,
  ServicePage,
  ReadyWorks,
  toKurus,
  toPrice4,
  useServiceSave,
};
