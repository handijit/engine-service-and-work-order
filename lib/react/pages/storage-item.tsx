import {
  RecordPage,
  useLanding,
  useNavigation,
  WriteButton,
  WriteFormDialog,
} from "@handijitcom/app-kit/react";
import type { RecordAction } from "@handijitcom/app-kit/react";
import {
  intakeOf,
  objectIdentity,
  safekeepingStatus,
} from "@handijitcom/engine-service-and-work-order";
import {
  Alert,
  ConfirmDialog,
  DataTable,
  Field,
  FormGrid,
  FormGridItem,
  formatDate,
  formatDateTime,
  formatMoney,
  MoneyInput,
  ReadOnlyValue,
  toast,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import {
  Reference,
  sayError,
  useLoad,
  useOpen,
  usePageTab,
  useService,
} from "../kit";
import type { ServiceRoute } from "../routes";
import { useIntakeObject } from "./intake-object";
import { fieldsOf, SetCells, setProblem, tireOf } from "./set-fields";
import type { SetFields } from "./set-fields";
import { PlaceDialog, ReleaseDialog } from "./storage-dialogs";
import { adviceText, seasonLabel, setText, treadText } from "./storage-kit";
import type { StoredItem } from "./storage-kit";
import { SeasonChangeDialog } from "./storage-season";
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
  const { ask, call, bridge, term, profile, print } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const land = useLanding<ServiceRoute>();
  const open = useOpen();
  const [tab, setTab] = usePageTab(
    { view: "storage-item", id },
    initialTab,
    "summary"
  );
  const [round, setRound] = useState(0);
  const [dialog, setDialog] = useState<
    "place" | "release" | "season" | "edit" | "discard" | null
  >(null);
  const load = useLoad(
    () =>
      call<{
        item: StoredItem;
        owed: number;
        carOwner: { readonly id: string; readonly name: string } | null;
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
  /** Yanlış teslim: the set is kept again, in its old bin when that is still free. */
  const undoRelease = async (): Promise<void> => {
    try {
      const back = await call<{ bin: string | null }>(
        "safekeeping.handOver.undo",
        { item: id }
      );
      toast.success(
        back.bin === null
          ? "Teslim geri alındı. Eski gözü dolu; takımı rafa koyun."
          : `Teslim geri alındı; takım ${back.bin} gözünde.`
      );
    } catch (cause) {
      toast.error(sayError(cause));
    }
    reload();
  };
  /** The car was sold: the set goes to its owner of today, its fee and its call with it. */
  const carOwner = load.data?.carOwner ?? null;
  const giveToOwner = async (): Promise<void> => {
    const { objectId, objectCode, version } = item as StoredItem;
    const to = carOwner as { id: string; name: string };
    try {
      const done = await ask("safekeeping.item.assign", {
        item: id,
        version,
        object: objectId as string,
        card: {
          code: objectCode,
          isVehicle: objectIdentity(profile).isVehicle,
          owner: { account: to.id, name: to.name, phone: "" },
        },
      });
      if (done !== undefined) toast.success(`Takım ${to.name} adına geçti.`);
    } catch (cause) {
      toast.error(sayError(cause));
    }
    reload();
  };
  const discard = async (): Promise<void> => {
    try {
      const done = await ask("safekeeping.item.discard", {
        item: id,
        version: (item as StoredItem).version,
      });
      if (done !== undefined) {
        setDialog(null);
        toast.success("Takım silindi.");
        land({ view: "storage" }, "replace");
        return;
      }
    } catch (cause) {
      toast.error(sayError(cause));
    }
    setDialog(null);
  };
  const actions: RecordAction[] =
    item === null
      ? []
      : [
          { id: "slip", label: "Fişi yazdır", onSelect: printSlip },
          ...(item.status === "released"
            ? [
                {
                  id: "undo-release",
                  label: "Teslimi geri al",
                  onSelect: undoRelease,
                },
              ]
            : []),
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
          {
            id: "discard",
            label: "Takımı sil",
            onSelect: () => setDialog("discard"),
          },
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
                    label: "Sezon değişimi",
                    onClick: () => setDialog("season"),
                  },
                }
              : {})}
        secondaryActions={[
          ...(isOpen
            ? [
                {
                  id: "release",
                  label: "Teslim et",
                  onSelect: () => setDialog("release"),
                },
              ]
            : []),
          { id: "label", label: "Etiketi yazdır", onSelect: printLabel },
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
                  {!isOpen || carOwner === null ? null : (
                    <FormGridItem span={12}>
                      <Alert
                        tone="warning"
                        action={
                          <WriteButton
                            type="button"
                            variant={UIVariant.SECONDARY}
                            onClick={() => giveToOwner()}
                          >
                            {`${carOwner.name} adına geçir`}
                          </WriteButton>
                        }
                      >
                        {`${item.objectCode} aracının sahibi ${carOwner.name}; takım ${item.account} adına duruyor.`}
                      </Alert>
                    </FormGridItem>
                  )}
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
                      label="Saklama ücreti"
                      value={item.fee === 0 ? "–" : formatMoney(item.fee)}
                    />
                  </FormGridItem>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label="Müşterinin borcu"
                      value={formatMoney(load.data?.owed ?? 0)}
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
                    isWrapped: true,
                    className: "hd-service-words",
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
      {dialog === "season" && item !== null ? (
        <SeasonChangeDialog
          item={item}
          owed={load.data?.owed ?? 0}
          onClose={() => setDialog(null)}
          onDone={(received) => {
            if (received === null) {
              reload();
              return;
            }
            setDialog(null);
            land({ view: "storage-item", id: received }, "replace");
          }}
        />
      ) : null}
      {dialog === "discard" && item !== null ? (
        <ConfirmDialog
          isOpen
          title="Takım silinsin mi?"
          description={`${item.label} · ${setText(item)} yanlış kaydedildiyse silin${
            item.fee === 0
              ? "."
              : `; ${formatMoney(item.fee)} saklama ücreti de müşterinin borcundan düşer.`
          } Müşteri takımı aldıysa silmeyin, "Teslim et" ile çıkarın.`}
          confirmLabel="Takımı sil"
          variant="destructive"
          onClose={() => setDialog(null)}
          onConfirm={discard}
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

/**
 * Düzenle: whose the set is and of which car, its fee, and the set itself. A plate typed again
 * finds the car on record with its owner; one not on record leaves the owner as it is.
 */
const EditSetDialog = ({
  item,
  onClose,
  onSaved,
}: {
  readonly item: StoredItem;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { ask, call, profile } = useService();
  const [blank] = useState<SetFields>(() => fieldsOf(item));
  const [fields, setFields] = useState<SetFields>(blank);
  const [fee, setFee] = useState<number | null>(item.fee || null);
  const [error, setError] = useState<unknown>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const [isAsked, setAsked] = useState(false);
  const { cells, notices, reads, isTouched, resolve, refuse } = useIntakeObject(
    intakeOf(profile),
    {
      code: item.objectCode === "" ? undefined : item.objectCode,
      object: item.objectId ?? undefined,
      customer: undefined,
    },
    { isLocked: false, isCorrection: true }
  );
  const isFeeChanged = (fee ?? 0) !== item.fee;
  /** Writes what changed; false when a question was answered no. */
  const write = async (): Promise<boolean> => {
    const tire = tireOf(fields);
    if (fields !== blank)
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
    if (isFeeChanged) {
      const done = await ask("safekeeping.fee.set", {
        item: item.id,
        amount: fee ?? 0,
      });
      if (done === undefined) return false;
    }
    if (isTouched) {
      const found = await resolve();
      if (typeof found === "string") {
        setMessage(found);
        return false;
      }
      const { version } = await call<{ version: number }>(
        "safekeeping.item:get",
        item.id
      );
      const done = await ask("safekeeping.item.assign", {
        item: item.id,
        version,
        ...(found.object === undefined ? {} : { object: found.object }),
        card: found.card,
      });
      if (done === undefined) return false;
    }
    return true;
  };
  const submit = async (): Promise<void> => {
    setAsked(true);
    setMessage(null);
    const problem = setProblem(fields);
    if (problem !== null) {
      setMessage(problem.text);
      return;
    }
    setSaving(true);
    try {
      if (await write()) {
        toast.success("Kaydedildi.");
        onSaved();
        return;
      }
    } catch (cause) {
      setError(cause);
      refuse(cause);
      setMessage(sayError(cause));
    }
    setSaving(false);
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={`Düzenle · ${item.label}`}
      submitLabel="Kaydet"
      onSubmit={submit}
      isSubmitting={isSaving}
      isDirty={fields !== blank || isFeeChanged || isTouched}
      error={message}
      reads={reads}
      testId="edit-set-dialog"
    >
      <FormGrid>
        {cells.map(({ key, node }) => (
          <FormGridItem key={key} span={6}>
            {node}
          </FormGridItem>
        ))}
        {notices === null ? null : (
          <FormGridItem span={12}>{notices}</FormGridItem>
        )}
        <SetCells
          fields={fields}
          onChange={setFields}
          error={error}
          isAsked={isAsked}
        />
        <FormGridItem span={6}>
          <Field label="Saklama ücreti">
            {(props) => (
              <MoneyInput
                {...props}
                minorDigits={2}
                currency="TL"
                value={fee}
                onChange={setFee}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

export { StorageItemPage };
