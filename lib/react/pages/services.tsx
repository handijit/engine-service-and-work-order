import { vatText } from "@handijitcom/domain-product";
import type { ProductVat } from "@handijitcom/domain-product";
import {
  ListPage,
  RecordPage,
  useLanding,
  useNavigation,
  WriteFormDialog,
} from "@handijitcom/app-kit/react";
import {
  Button,
  Combobox,
  ConfirmDialog,
  DataTable,
  Field,
  FormGrid,
  FormGridItem,
  formatMoney,
  Input,
  MoneyInput,
  ReadOnlyValue,
  Select,
  Textarea,
  toast,
  UIVariant,
} from "@handijitcom/ui";
import type { DataTableColumn } from "@handijitcom/ui";
import { moneyCell, numberCell, selectCell } from "@handijitcom/ui/table-cells";
import type { ReactElement } from "react";
import { useEffect, useState } from "react";

import {
  saveCell,
  sayError,
  useLoad,
  useService,
  WholeNumberInput,
} from "../kit";
import { useSearch } from "../use-search";
import type { Load, Page } from "../kit";
import { rateOf, rateText, VAT_PROBLEM, VatField } from "./vat-field";
import type { ServiceRoute } from "../routes";

/** A service as `catalog.service.get` and its list answer it. */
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

/** The work types a service is one of, by code. */
const useWorkTypeOptions = (): {
  readonly options: { value: string; label: string }[];
  readonly load: Load<unknown>;
} => {
  const { call } = useService();
  const load = useLoad(
    () =>
      call<Page<{ code: string; name: string }>>("workorder.type:list", {
        limit: 200,
      }),
    []
  );
  return {
    options: (load.data?.rows ?? []).map((row) => ({
      value: row.code,
      label: row.name,
    })),
    load,
  };
};

/** What a service's cell writes: its own value, the rest of the card as it is. */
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

/** A service's price in its table, typed in place. */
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

/**
 * Hizmetler (ux/oto-servis.md 1.11): the shop's services, a type-to-search list with
 * "Yeni hizmet"; no service is made for the user.
 */
const ServicesPage = (): ReactElement => {
  const { call, lower } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const land = useLanding<ServiceRoute>();
  const [search, setSearch] = useState("");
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
  const { options: types } = useWorkTypeOptions();
  const save = useServiceSave(list.reload);
  return (
    <>
      <ListPage
        title="Hizmetler"
        primaryAction={{ label: "Yeni hizmet", onClick: () => setAdding(true) }}
        search={{
          value: search,
          onChange: setSearch,
          placeholder: "Hizmet adı ya da iş türü",
        }}
        isLoading={list.isLoading && list.data === null}
        error={list.error}
        onRetry={list.reload}
        isEmpty={rows.length === 0}
        isFiltered={search !== ""}
        onClearFilter={() => setSearch("")}
        empty={{
          title: "Henüz hizmet yok.",
          description: `Sık yaptığınız işleri fiyatı, süresi ve parçalarıyla ekleyin; ${lower("workOrder.dat")} listeden seçilir; kendi satırıyla Hizmetler’e, parçaları Parçalar’a eklenir.`,
          action: { label: "Yeni hizmet", onClick: () => setAdding(true) },
        }}
        testId="services"
      >
        <DataTable<Service>
          label="Hizmetler"
          rows={rows}
          getRowKey={(row) => row.id}
          onRowActivate={(row) =>
            navigation.navigate({ view: "service", id: row.id })
          }
          columns={[
            {
              key: "name",
              label: "Ad",
              isAlwaysVisible: true,
              render: (row) => row.name,
            },
            // Drawn once a service has one; until then the form asks it.
            ...(rows.some((row) => row.workType !== null)
              ? [
                  {
                    key: "type",
                    label: "İş türü",
                    render: (row: Service) => row.workTypeName,
                    edit: selectCell<Service, string>({
                      options: types,
                      placeholder: "Seçin",
                      value: (row) => row.workType,
                      onSave: (row, workType) => save(row, { workType }),
                    }),
                  },
                ]
              : []),
            // Drawn once a service has one; until then the form asks it.
            ...(rows.some((row) => row.workHours !== null)
              ? [
                  {
                    key: "hours",
                    label: "Süre",
                    render: (row: Service) =>
                      row.workHours === null
                        ? null
                        : `${String(row.workHours)} saat`,
                    edit: numberCell<Service>({
                      min: 1,
                      max: 999,
                      suffix: "saat",
                      placeholder: "Süre yazın",
                      value: (row) => row.workHours,
                      onSave: (row, workHours) => save(row, { workHours }),
                    }),
                  },
                ]
              : []),
            {
              key: "parts",
              label: "Parça",
              render: (row) =>
                row.parts.length === 0
                  ? "–"
                  : `${String(row.parts.length)} parça`,
            },
            priceColumn(save),
          ]}
        />
      </ListPage>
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
 * A service's page: its price, kind of work, hours, what is done and its parts; a montaj
 * paketi's (`route` "package") with the parts its price includes.
 */
const ServicePage = ({
  id,
  route = "service",
}: {
  readonly id: string;
  readonly route?: "service" | "package";
}): ReactElement => {
  const { call, lower } = useService();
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
  // A montaj paketi's page belongs to Parça ve stok › Montaj paketleri, in its words.
  const isPackage = service?.isPackage ?? route === "package";
  const list: ServiceRoute = isPackage
    ? { view: "parts", tab: "packages" }
    : { view: "services" };
  const remove = async (): Promise<void> => {
    if (service === null) return;
    try {
      await call("catalog.service.remove", {
        id: service.id,
        version: service.version,
      });
      toast.success(`${service.name} silindi.`);
      land(list);
    } catch (cause) {
      toast.error(sayError(cause));
      setDialog(null);
    }
  };
  return (
    <>
      <RecordPage
        title={service?.name ?? (isPackage ? "Montaj paketi" : "Hizmet")}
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
          label: isPackage ? "Montaj paketleri" : "Hizmetler",
          onClick: () => navigation.navigate(list),
        }}
        actions={[
          {
            id: "remove",
            label: isPackage ? "Paketi sil" : "Hizmeti sil",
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
                      label="İş türü"
                      value={service.workTypeName ?? "–"}
                    />
                  </FormGridItem>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label="Süre"
                      value={
                        service.workHours === null
                          ? "–"
                          : `${String(service.workHours)} saat`
                      }
                    />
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
                      label={isPackage ? "Pakete dahil parçalar" : "Parçalar"}
                      rows={service.parts}
                      getRowKey={(row) => row.product}
                      emptyMessage={
                        isPackage
                          ? "Pakete parça dahil değil."
                          : "Bu hizmetle parça eklenmez."
                      }
                      onRowActivate={(row) =>
                        navigation.navigate({ view: "part", id: row.product })
                      }
                      columns={[
                        {
                          key: "name",
                          label: "Parça",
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
        title={isPackage ? "Paket silinsin mi?" : "Hizmet silinsin mi?"}
        description={`${service?.name ?? ""} ${isPackage ? "Montaj paketleri" : "Hizmetler"}'den çıkarılır; eklendiği ${lower("workOrder.plural")} değişmez.`}
        confirmLabel={isPackage ? "Paketi sil" : "Hizmeti sil"}
        variant="destructive"
        onClose={() => setDialog(null)}
        onConfirm={remove}
      />
    </>
  );
};

/** A part row of the service's form. */
type PartRow = { readonly product: string | null; readonly quantity: string };

/**
 * Yeni hizmet / Düzenle (FormDialog 640): ad, iş türü, fiyat, yapılan işler, süre
 * (tam saat), the VAT rate under Diğer bilgiler and the parts it brings along (a part from the stock list and its
 * quantity; no price is kept on the service). Paket ekle (`isPackage`): a montaj paketi, whose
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
  const { call, lower } = useService();
  const [name, setName] = useState(service?.name ?? "");
  const [workType, setWorkType] = useState<string | null>(
    service?.workType ?? null
  );
  const { options: types, load: typesRead } = useWorkTypeOptions();
  const [price, setPrice] = useState<number | null>(
    service === undefined ? null : toKurus(service.price)
  );
  const [vat, setVat] = useState(rateText(service?.vatRate));
  const [exemption, setExemption] = useState(service?.exemption ?? null);
  const [description, setDescription] = useState(service?.description ?? "");
  const [hours, setHours] = useState(
    service?.workHours === null || service?.workHours === undefined
      ? ""
      : String(service.workHours)
  );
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
  useEffect(() => searchParts(""), []); // eslint-disable-line react-hooks/exhaustive-deps -- once
  const submit = async (): Promise<void> => {
    const vatRate = rateOf(vat);
    const workHours = hours.trim() === "" ? null : Number(hours.trim());
    const rows = parts.filter((row) => row.product !== null);
    const found = {
      ...(name.trim() === ""
        ? { name: isPackage ? "Paketin adını yazın." : "Hizmetin adını yazın." }
        : {}),
      ...(price === null ? { price: "Fiyatı yazın." } : {}),
      ...(vatRate === undefined ? { vat: VAT_PROBLEM } : {}),
      ...(workHours === null ||
      (Number.isInteger(workHours) && workHours >= 1 && workHours <= 999)
        ? {}
        : { hours: "Süreyi tam saat olarak yazın (1, 2, 3…)." }),
      ...(rows.every((row) => {
        const count = Number(row.quantity.replace(",", "."));
        return Number.isFinite(count) && count > 0;
      })
        ? {}
        : {
            parts: isPackage
              ? "Her parçanın dahil miktarını sıfırdan büyük yazın."
              : "Her parçanın adedini sıfırdan büyük yazın.",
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
        workType,
        price: toPrice4(price as number),
        vatRate,
        exemption,
        description: description.trim(),
        workHours,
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
            : "Yeni hizmet"
      }
      submitLabel="Kaydet"
      onSubmit={submit}
      isSubmitting={isSaving}
      isDirty={name !== (service?.name ?? "") || price !== null}
      error={error}
      reads={[typesRead]}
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
          <Field label="İş türü">
            {(props) => (
              <Select<string>
                id={props.id}
                label="İş türü"
                placeholder="Seçilmedi"
                options={[...types]}
                value={workType}
                onChange={setWorkType}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={6}>
          <Field
            label="Süre (saat)"
            error={errors.hours}
            hint="Tam saat; İşi planla bunu önerir."
          >
            {(props) => (
              <WholeNumberInput {...props} value={hours} onChange={setHours} />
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
            label={isPackage ? "Pakete dahil parçalar" : "Parçalar"}
            error={errors.parts}
            hint={
              isPackage
                ? "Fiyat bu miktarları kapsar. Fazlası kullanılırsa parçanın fiyatıyla Hizmetler’e ayrı satır olarak eklenir."
                : `Hizmet seçilince bu parçalar ${lower("workOrder.dat")} eklenir.`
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
                      label={`Parça ${String(index + 1)}`}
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
                        placeholder: "Parça seçin",
                        searchPlaceholder: "Ad ya da kodla arayın",
                        emptyMessage: "Bulunamadı.",
                        clearLabel: "Seçimi kaldır",
                      }}
                    />
                    <Input
                      aria-label={`Parça ${String(index + 1)} ${isPackage ? "dahil miktarı" : "adedi"}`}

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
                  Parça ekle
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
  const navigation = useNavigation<ServiceRoute>();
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
          render: (row) => row.name,
        },
        {
          key: "parts",
          label: "Dahil parçalar",
          render: (row) =>
            row.parts.length === 0
              ? "–"
              : row.parts
                  .map((part) => `${part.name} × ${pieces(part.quantity)}`)
                  .join(", "),
        },
        priceColumn(save),
      ]}
    />
  );
};

export type { Service };
export {
  PackageTable,
  priceColumn,
  ServiceDialog,
  ServicePage,
  ServicesPage,
  toKurus,
  toPrice4,
  useServiceSave,
};
