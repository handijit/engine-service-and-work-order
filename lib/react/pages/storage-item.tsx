import {
  RecordPage,
  useNavigation,
  WriteFormDialog,
} from "@handijitcom/app-kit/react";
import { safekeepingStatus } from "@handijitcom/engine-service-and-work-order";
import {
  Alert,
  Checkbox,
  DataTable,
  Field,
  FormGrid,
  FormGridItem,
  formatDate,
  formatDateTime,
  Input,
  ReadOnlyValue,
  ScaledInput,
  toast,
  Select,
} from "@handijitcom/ui";
import type { RecordAction } from "@handijitcom/app-kit/react";
import type {} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import {
  fieldError,
  Reference,
  sayError,
  useLoad,
  useOpen,
  useService,
  WholeNumberInput,
} from "../kit";
import type { ServiceRoute } from "../routes";
import type { IntakeCell } from "./intake-cells";
import { PlaceDialog, ReleaseDialog } from "./storage-dialogs";
import {
  adviceText,
  SEASONS,
  seasonLabel,
  setText,
  splitMarking,
  treadText,
} from "./storage-kit";
import type { StoredItem } from "./storage-kit";
import { PhotosTab } from "./work-order";

/** A line of the set's ledger (`safekeeping.view.get`). */
type Event = {
  readonly id: string;
  readonly kind: string;
  readonly at: string;
  readonly bin: string | null;
  readonly verification: string;
  readonly handedTo: string;
  readonly reason: string;
};
type Notice = {
  readonly id: string;
  readonly at: string;
  readonly channel: string;
  readonly recipient: string;
  readonly body: string;
};

/** What each ledger line says. */
const EVENT_TEXT: Readonly<Record<string, string>> = {
  intake: "Teslim alındı",
  place: "Rafa kondu",
  take_out: "Raftan alındı",
  ready: "Teslime hazırlandı",
  release: "Teslim edildi",
  cancel: "İptal edildi",
};
const CHANNEL_TEXT: Readonly<Record<string, string>> = {
  phone: "Telefon",
  sms: "SMS",
  whatsapp: "WhatsApp",
  email: "E-posta",
  letter: "Mektup",
  in_person: "Yüz yüze",
  other: "Diğer",
};

/** The kept item's tyre entity, as its photos are filed. */
const ITEM_ENTITY = "safekeeping.item";

/**
 * A tyre set (RecordPage, ux/service-and-work-order.md 2): its label and size, its state, the
 * vehicle, the owner and the bin as links; the next step its state decides (Rafa koy → Teslim
 * et), its label and slip in sight; Özet (the set, its tread and age with the replacement advice),
 * Fotoğraflar and Geçmiş (the custody ledger and the notices).
 */
const StorageItemPage = ({
  id,
  tab: initialTab,
}: {
  readonly id: string;
  readonly tab?: string;
}): ReactElement => {
  const { call, bridge, term, profile, print } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const open = useOpen();
  const [tab, setTab] = useState(initialTab ?? "summary");
  const [round, setRound] = useState(0);
  const [dialog, setDialog] = useState<"place" | "release" | "edit" | null>(
    null
  );
  const load = useLoad(
    () =>
      call<{
        item: StoredItem;
        enteredOn: string | null;
        history: readonly Event[];
        notices: readonly Notice[];
      }>("safekeeping.view.get", { id }),
    [id, round]
  );
  const reload = (): void => {
    setDialog(null);
    setRound((value) => value + 1);
  };
  const item = load.data?.item ?? null;
  const enteredOn = load.data?.enteredOn ?? null;
  const isOpen =
    item !== null && ["received", "stored", "out"].includes(item.status);
  const advice = item === null ? null : adviceText(item);
  const status = item === null ? null : safekeepingStatus(item.status);
  const printLabel = (): Promise<void> =>
    print({ output: "label", record: id, params: { kind: "item" } });
  const printSlip = (): Promise<void> =>
    print({
      output: "safekeeping-receipt",
      record: id,
      layout: item?.status === "released" ? "A5:release" : "A5",
    });
  const ready = async (): Promise<void> => {
    try {
      await call("safekeeping.ready", { item: id });
      toast.success("Takım teslime hazır olarak işaretlendi.");
    } catch (cause) {
      toast.error(sayError(cause));
    }
    reload();
  };
  const actions: RecordAction[] =
    item === null
      ? []
      : [
          ...(item.status === "stored"
            ? [
                {
                  id: "move",
                  label: "Gözü değiştir",
                  onSelect: () => setDialog("place"),
                },
              ]
            : []),
          ...(isOpen && item.waitingDays === null
            ? [
                {
                  id: "ready",
                  label: "Teslime hazırla",
                  onSelect: () => ready(),
                },
              ]
            : []),
          ...(item.objectId !== null && profile.workOrderIntake !== undefined
            ? [
                {
                  id: "work-order",
                  label: `${profile.workOrderIntake.title} (${term("workOrder").toLocaleLowerCase("tr-TR")} aç)`,
                  onSelect: () =>
                    navigation.navigate({
                      view: "work-order-intake",
                      code: item.objectCode,
                    }),
                },
              ]
            : []),
          ...(isOpen
            ? [
                {
                  id: "edit",
                  label: "Düzenle",
                  onSelect: () => setDialog("edit"),
                },
              ]
            : []),
        ];
  return (
    <>
      <RecordPage
        title={
          item === null ? term("custody") : `${item.label} · ${setText(item)}`
        }
        {...(status === null ? {} : { status })}
        {...(item === null
          ? {}
          : {
              // The vehicle and the owner open their pages (TASARIM §6); the bin is the set's own.
              meta: (
                <span>
                  {item.objectCode === "" ? null : (
                    <>
                      <Reference
                        text={item.objectCode}
                        onOpen={open("object", item.objectId)}
                      />
                      {" · "}
                    </>
                  )}
                  <Reference
                    text={item.account}
                    onOpen={open("customer", item.accountId)}
                  />
                  {item.bin === null ? " · Rafta değil" : ` · Göz ${item.bin}`}
                </span>
              ),
            })}
        back={{
          label: profile.labels?.storage ?? term("custody.plural"),
          onClick: () => navigation.navigate({ view: "storage" }),
        }}
        {...(item === null
          ? {}
          : item.status === "received"
            ? {
                nextStep: {
                  label: "Rafa koy",
                  onClick: () => setDialog("place"),
                },
              }
            : isOpen
              ? {
                  nextStep: {
                    label: "Teslim et",
                    onClick: () => setDialog("release"),
                  },
                }
              : {})}
        secondaryActions={[
          { id: "label", label: "Etiketi yazdır", onSelect: printLabel },
          { id: "slip", label: "Fişi yazdır", onSelect: printSlip },
        ]}
        actions={actions}
        activeTabId={tab}
        onTabChange={setTab}
        isLoading={load.isLoading && load.data === null}
        error={load.error}
        onRetry={load.reload}
        testId="storage-item"
        tabs={[
          {
            id: "summary",
            label: "Özet",
            content:
              item === null ? null : (
                <FormGrid>
                  {advice === null ? null : (
                    <FormGridItem span={12}>
                      <Alert tone="warning">
                        {`Değişim önerilir: ${advice}. Müşteriye yeni lastik önerin.`}
                      </Alert>
                    </FormGridItem>
                  )}
                  <FormGridItem span={4}>
                    <ReadOnlyValue label="Ebat" value={item.size ?? "–"} />
                  </FormGridItem>
                  <FormGridItem span={4}>
                    <ReadOnlyValue label="Marka" value={item.brand ?? "–"} />
                  </FormGridItem>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label="Sezon"
                      value={seasonLabel(item.season)}
                    />
                  </FormGridItem>
                  <FormGridItem span={4}>
                    <ReadOnlyValue label="Adet" value={String(item.pieces)} />
                  </FormGridItem>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label="Diş derinliği (en az)"
                      value={treadText(item.treadDepth)}
                    />
                  </FormGridItem>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label="Üretim haftası"
                      value={
                        item.weekCode === null
                          ? "–"
                          : `${item.weekCode} (${String(item.ageYears)} yaşında)`
                      }
                    />
                  </FormGridItem>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label="Yük endeksi"
                      value={item.loadIndex ?? "–"}
                    />
                  </FormGridItem>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label="Jant"
                      value={item.withRim ? "Jantlı" : "Jantsız"}
                    />
                  </FormGridItem>
                  <FormGridItem span={4}>
                    <ReadOnlyValue label="Göz" value={item.bin ?? "–"} />
                  </FormGridItem>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label="Giriş"
                      value={
                        enteredOn === null
                          ? formatDate(item.receivedOn)
                          : `${formatDate(item.receivedOn)} · ${formatDate(enteredOn)} tarihinde girildi`
                      }
                    />
                  </FormGridItem>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label="Planlanan çıkış"
                      value={
                        item.plannedOut === null
                          ? "–"
                          : formatDate(item.plannedOut)
                      }
                    />
                  </FormGridItem>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label={
                        item.closedOn === null ? "Teslim bekleme" : "Teslim"
                      }
                      value={
                        item.closedOn !== null
                          ? formatDate(item.closedOn)
                          : item.waitingDays === null
                            ? "–"
                            : `${String(item.waitingDays)} gün`
                      }
                    />
                  </FormGridItem>
                </FormGrid>
              ),
          },
          {
            id: "photos",
            label: "Fotoğraflar",
            frame: "cards",
            content: (
              <PhotosTab
                workOrder={id}
                entityType={ITEM_ENTITY}
                emptyText="Kabulde çekilen takım fotoğrafları burada durur."
                bridge={bridge}
              />
            ),
          },
          {
            id: "history",
            label: "Geçmiş",
            count:
              (load.data?.history.length ?? 0) +
              (load.data?.notices.length ?? 0),
            content: (
              <DataTable<{
                id: string;
                at: string;
                what: string;
                detail: string;
              }>
                label="Geçmiş"
                rows={[
                  ...(load.data?.history ?? []).map((event) => ({
                    id: event.id,
                    at: event.at,
                    what: EVENT_TEXT[event.kind] ?? event.kind,
                    detail: [
                      event.bin === null ? "" : `Göz ${event.bin}`,
                      event.verification === "scan" ? "etiket okutuldu" : "",
                      event.handedTo,
                      event.reason,
                    ]
                      .filter((part) => part !== "")
                      .join(" · "),
                  })),
                  ...(load.data?.notices ?? []).map((notice) => ({
                    id: notice.id,
                    at: notice.at,
                    what: `Bildirim (${CHANNEL_TEXT[notice.channel] ?? notice.channel})`,
                    detail: notice.body,
                  })),
                ].sort((a, b) => b.at.localeCompare(a.at))}
                getRowKey={(row) => row.id}
                emptyMessage="Henüz hareket yok."
                columns={[
                  {
                    key: "at",
                    label: "Zaman",
                    className: "hd-service-nowrap",
                    render: (row) => formatDateTime(row.at),
                  },
                  { key: "what", label: "İşlem", render: (row) => row.what },
                  {
                    key: "detail",
                    label: "Ayrıntı",
                    render: (row) => row.detail || "–",
                  },
                ]}
              />
            ),
          },
        ]}
      />
      {dialog === "place" && item !== null ? (
        <PlaceDialog
          item={item}
          onClose={() => setDialog(null)}
          onPlaced={reload}
        />
      ) : null}
      {dialog === "release" && item !== null ? (
        <ReleaseDialog
          item={item.id}
          label={item.label}
          onClose={() => setDialog(null)}
          onReleased={reload}
        />
      ) : null}
      {dialog === "edit" && item !== null ? (
        <EditSetDialog
          item={item}
          onClose={() => setDialog(null)}
          onSaved={reload}
        />
      ) : null}
    </>
  );
};

/** A tyre set's columns as typed (the wizard's step and Düzenle). */
type SetFields = {
  readonly marking: string;
  readonly brand: string;
  readonly season: string;
  readonly pieces: string;
  readonly weekCode: string;
  /** Millimetres as `Qty4`, null when not measured. */
  readonly tread: number | null;
  readonly withRim: boolean;
};

/** A set's fields as the wizard and Düzenle start them. */
const fieldsOf = (item?: StoredItem): SetFields => ({
  marking:
    item === undefined
      ? ""
      : [item.size ?? "", item.loadIndex ?? ""].filter(Boolean).join(" "),
  brand: item?.brand ?? "",
  season: item?.season ?? "summer",
  pieces: String(item?.pieces ?? 4),
  weekCode: item?.weekCode ?? "",
  tread: item?.treadDepth ?? null,
  withRim: item?.withRim ?? false,
});

/** Why the typed set cannot be kept and the field that says so, or null. */
const setProblem = (
  fields: SetFields
): { readonly field: string; readonly text: string } | null => {
  const { size } = splitMarking(fields.marking);
  if (size === "")
    return {
      field: "tire.size",
      text: "Lastik ebadını yazın (ör. 205/55 R16 91V).",
    };
  const pieces = Number(fields.pieces);
  if (!Number.isInteger(pieces) || pieces < 1 || pieces > 99)
    return { field: "pieces", text: "Adedi 1 ile 99 arasında yazın." };
  if (fields.weekCode !== "" && !/^\d{4}$/.test(fields.weekCode))
    return {
      field: "tire.weekCode",
      text: "Üretim haftasını DOT'taki dört rakamla yazın (ör. 2423: 2023'ün 24. haftası).",
    };
  return null;
};

/** The set's columns as the operations take them. */
const tireOf = (
  fields: SetFields
): {
  readonly size: string;
  readonly brand: string;
  readonly season: string;
  readonly weekCode: string;
  readonly treadDepth: number | null;
  readonly withRim: boolean;
  readonly loadIndex: string;
} => {
  const { size, loadIndex } = splitMarking(fields.marking);
  return {
    size,
    brand: fields.brand.trim(),
    season: fields.season,
    weekCode: fields.weekCode.trim(),
    treadDepth: fields.tread,
    withRim: fields.withRim,
    loadIndex,
  };
};

type SetFieldsProps = {
  readonly fields: SetFields;
  readonly onChange: (fields: SetFields) => void;
  readonly error: unknown;
  /** Save was pressed: what is still wrong is said on its field too. */
  readonly isAsked?: boolean;
  readonly isReadOnly?: boolean;
  /** The size is where the typing starts (a dialog of the set's own). */
  readonly isFirst?: boolean;
};

/**
 * The set's seven fields (the intake and Düzenle): the size with its load index as the sidewall
 * writes it, the brand, the season, the count, the DOT week, the tread, the rims.
 */
const setCells = ({
  fields,
  onChange,
  error,
  isAsked = false,
  isReadOnly = false,
  isFirst = false,
}: SetFieldsProps): readonly IntakeCell[] => {
  const problem = isAsked ? setProblem(fields) : null;
  const errorOf = (field: string): string | undefined =>
    problem?.field === field ? problem.text : fieldError(error, field);
  return [
    {
      key: "marking",
      node: (
        <Field
          label="Ebat ve yük endeksi"
          isRequired
          error={errorOf("tire.size")}
        >
          {(props) => (
            <Input
              {...props}
              autoFocus={isFirst}
              autoComplete="off"
              placeholder="205/55 R16 91V"
              value={fields.marking}
              readOnly={isReadOnly}
              onChange={(event) =>
                onChange({ ...fields, marking: event.target.value })
              }
            />
          )}
        </Field>
      ),
    },
    {
      key: "brand",
      node: (
        <Field label="Lastik markası" error={errorOf("tire.brand")}>
          {(props) => (
            <Input
              {...props}
              value={fields.brand}
              readOnly={isReadOnly}
              onChange={(event) =>
                onChange({ ...fields, brand: event.target.value })
              }
            />
          )}
        </Field>
      ),
    },
    {
      key: "season",
      node: (
        <Field label="Sezon">
          {(props) => (
            <Select<string>
              id={props.id}
              label="Sezon"
              options={SEASONS.map((each) => ({
                value: each.value,
                label: each.label,
              }))}
              value={fields.season}
              isDisabled={isReadOnly}
              onChange={(value) =>
                onChange({ ...fields, season: value ?? "summer" })
              }
            />
          )}
        </Field>
      ),
    },
    {
      key: "pieces",
      node: (
        <Field label="Adet" error={errorOf("pieces")}>
          {(props) => (
            <WholeNumberInput
              {...props}
              value={fields.pieces}
              readOnly={isReadOnly}
              onChange={(value) => onChange({ ...fields, pieces: value })}
            />
          )}
        </Field>
      ),
    },
    {
      key: "week",
      node: (
        <Field
          label="Üretim haftası ve yılı (DOT)"
          error={errorOf("tire.weekCode")}
        >
          {(props) => (
            <Input
              {...props}
              // A code (week and year), written as it is: never grouped.
              data-qa-code=""
              autoComplete="off"
              inputMode="numeric"
              maxLength={4}
              placeholder="2423"
              value={fields.weekCode}
              readOnly={isReadOnly}
              onChange={(event) =>
                onChange({ ...fields, weekCode: event.target.value.trim() })
              }
            />
          )}
        </Field>
      ),
    },
    {
      key: "tread",
      node: (
        <Field label="Diş derinliği (en az)" error={errorOf("tire.treadDepth")}>
          {(props) => (
            <ScaledInput
              {...props}
              scaleDigits={4}
              maxFractionDigits={1}
              min={0}
              max={300_000}
              suffix="mm"
              value={fields.tread}
              readOnly={isReadOnly}
              onChange={(value) => onChange({ ...fields, tread: value })}
            />
          )}
        </Field>
      ),
    },
    {
      key: "rim",
      node: (
        <div className="hd-service-tick">
          <Checkbox
            label="Jantlı"
            checked={fields.withRim}
            disabled={isReadOnly}
            onChange={(event) =>
              onChange({ ...fields, withRim: event.target.checked })
            }
          />
        </div>
      ),
    },
  ];
};

/** The set's fields in a dialog: two a row. */
const SetFieldsGrid = (props: SetFieldsProps): ReactElement => (
  <FormGrid>
    {setCells({ ...props, isFirst: true }).map(({ key, node }) => (
      <FormGridItem key={key} span={key === "rim" ? 12 : 6}>
        {node}
      </FormGridItem>
    ))}
  </FormGrid>
);

/** Düzenle (FormDialog 640): the set's seven fields. */
const EditSetDialog = ({
  item,
  onClose,
  onSaved,
}: {
  readonly item: StoredItem;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call } = useService();
  const [fields, setFields] = useState<SetFields>(fieldsOf(item));
  const [error, setError] = useState<unknown>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const [isAsked, setAsked] = useState(false);
  const submit = async (): Promise<void> => {
    setAsked(true);
    const problem = setProblem(fields);
    if (problem !== null) {
      setMessage(problem.text);
      return;
    }
    setSaving(true);
    const tire = tireOf(fields);
    try {
      await call("safekeeping.item:save", {
        id: item.id,
        version: item.version,
        pieces: Number(fields.pieces),
        size: tire.size,
        brand: tire.brand,
        season: tire.season,
        week_code: tire.weekCode,
        tread_depth: tire.treadDepth,
        with_rim: tire.withRim,
        load_index: tire.loadIndex,
      });
      toast.success("Kaydedildi.");
      onSaved();
    } catch (cause) {
      setError(cause);
      setMessage(sayError(cause));
      setSaving(false);
    }
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={`Düzenle · ${item.label}`}
      submitLabel="Kaydet"
      onSubmit={submit}
      isSubmitting={isSaving}
      isDirty
      error={message}
      testId="edit-set-dialog"
    >
      <SetFieldsGrid
        fields={fields}
        onChange={setFields}
        error={error}
        isAsked={isAsked}
      />
    </WriteFormDialog>
  );
};

export type { SetFields };
export { fieldsOf, setCells, setProblem, StorageItemPage, tireOf };
