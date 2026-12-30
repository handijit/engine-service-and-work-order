import { WriteFormDialog } from "@handijitcom/app-kit/react";
import { WhatsAppDialog } from "@handijitcom/app-kit/program-react";
import { fillMessage } from "@handijitcom/engine-service-and-work-order";
import {
  ChipGroup,
  Combobox,
  Field,
  FormGrid,
  FormGridItem,
  formatPhone,
  Input,
  Textarea,
  toast,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useEffect, useState } from "react";

import { readSetting, sayError, useLoad, useService } from "../kit";
import { seasonLabel } from "./storage-kit";
import type { StoredItem } from "./storage-kit";
import { useMoneyNow } from "./storage-money";

/** The company as a ready text names it. */
type Company = { readonly name?: string; readonly phone?: string | null };

/** How a notice reached the owner (domain-safekeeping's channels, in the counter's words). */
const NOTICE_CHANNELS = [
  { value: "phone", label: "Telefon" },
  { value: "sms", label: "SMS" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "email", label: "E-posta" },
  { value: "letter", label: "Mektup" },
  { value: "in_person", label: "Yüz yüze" },
] as const;

/**
 * Teslim et: what the owner owes with the set's fee, whether it is paid, then the set goes. Its
 * label may be scanned; another set's is refused and nothing is written.
 */
const ReleaseDialog = ({
  item,
  label,
  onClose,
  onReleased,
}: {
  readonly item: string;
  readonly label: string;
  readonly onClose: () => void;
  readonly onReleased: () => void;
}): ReactElement => {
  const { call } = useService();
  const load = useLoad(
    () =>
      call<{ item: StoredItem; owed: number }>("safekeeping.view.get", {
        id: item,
      }),
    [item]
  );
  return load.data === null ? (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="Teslim et"
      submitLabel="Teslim et"
      onSubmit={() => undefined}
      reads={[load]}
      size="compact"
      testId="release-dialog"
    >
      {null}
    </WriteFormDialog>
  ) : (
    <ReleaseForm
      item={load.data.item}
      owed={load.data.owed}
      label={label}
      onClose={onClose}
      onReleased={onReleased}
    />
  );
};

const ReleaseForm = ({
  item,
  owed,
  label,
  onClose,
  onReleased,
}: {
  readonly item: StoredItem;
  readonly owed: number;
  readonly label: string;
  readonly onClose: () => void;
  readonly onReleased: () => void;
}): ReactElement => {
  const { ask, term } = useService();
  const [scan, setScan] = useState("");
  const [handedTo, setHandedTo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const money = useMoneyNow({
    label: "Saklama ücreti",
    owed,
    // A fee paid already is no part of what is left.
    written: Math.min(item.fee, owed),
    isWritten: item.fee > 0,
  });
  const submit = async (): Promise<void> => {
    if (!money.check()) return;
    setSaving(true);
    try {
      const done = await ask("safekeeping.handOver", {
        item: item.id,
        ...(scan.trim() === "" ? {} : { labelScan: scan.trim() }),
        ...(handedTo.trim() === "" ? {} : { handedTo: handedTo.trim() }),
        ...(money.fee === 0 ? {} : { fee: money.fee }),
        ...(money.payment === null ? {} : { payment: money.payment }),
        // "Almadım" was chosen: the debt was seen.
        accept: ["in_debt"],
      });
      if (done !== undefined) {
        toast.success(`${term("custody")} teslim edildi.`);
        onReleased();
        return;
      }
    } catch (cause) {
      setError(sayError(cause));
    }
    setSaving(false);
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={`${term("custody")} teslim et`}
      description={`${label} · ${[item.objectCode, item.account]
        .filter((text) => text !== "")
        .join(" · ")}${item.bin === null ? "" : ` · Göz ${item.bin}`}`}
      submitLabel="Teslim et"
      onSubmit={submit}
      isSubmitting={isSaving}
      isDirty={money.isTouched || scan !== "" || handedTo !== ""}
      error={error}
      size="compact"
      testId="release-dialog"
    >
      <FormGrid>
        {money.fields}
        <FormGridItem span={6}>
          <Field
            label="Etiket"
            hint="Doğru takım mı diye okutabilir ya da yazabilirsiniz."
          >
            {(props) => (
              <Input
                {...props}
                autoComplete="off"
                value={scan}
                onChange={(event) => setScan(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={6}>
          <Field label="Teslim alan">
            {(props) => (
              <Input
                {...props}
                value={handedTo}
                onChange={(event) => setHandedTo(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

/**
 * Rafa koy / Gözü değiştir (FormDialog 480): a free bin, the set's suggestion first; the set's
 * label is printed after a first placement.
 */
const PlaceDialog = ({
  item,
  onClose,
  onPlaced,
}: {
  readonly item: StoredItem;
  readonly onClose: () => void;
  readonly onPlaced: () => void;
}): ReactElement => {
  const { call, print } = useService();
  const [picked, setPicked] = useState<{ readonly bin: string | null }>();
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const isMove = item.bin !== null;
  const free = useLoad(
    () =>
      call<{ id: string; code: string }[]>("safekeeping.bins.free", {
        item: item.id,
      }),
    [item.id]
  );
  // Another set's bin is offered too: the two change places.
  const taken = useLoad(
    () =>
      isMove
        ? call<{
            cells: readonly {
              id: string;
              code: string;
              item: { id: string; label: string } | null;
            }[];
          }>("safekeeping.occupancy", { weeks: 1 })
        : Promise.resolve({ cells: [] }),
    [isMove]
  );
  const others = (taken.data?.cells ?? []).flatMap((cell) =>
    cell.item === null || cell.item.id === item.id
      ? []
      : [{ id: cell.id, code: cell.code, item: cell.item }]
  );
  const bins = free.data ?? [];
  // The bin suggested first, until another is chosen.
  const bin = picked === undefined ? (bins[0]?.id ?? null) : picked.bin;
  const submit = async (): Promise<void> => {
    if (bin === null) {
      setError(
        bins.length === 0
          ? isMove
            ? "Boş göz yok. Yer değiştireceği takımın gözünü seçin."
            : "Boş göz yok. Raf ve kurallar sekmesinden yeni blok ekleyin."
          : "Bir göz seçin."
      );
      return;
    }
    setSaving(true);
    try {
      const other = others.find((each) => each.id === bin)?.item;
      const placed =
        other === undefined
          ? await call<{ bin: string }>("safekeeping.move", {
              item: item.id,
              bin,
            })
          : await call<{ bin: string }>("safekeeping.swap", {
              item: item.id,
              other: other.id,
            });
      toast.success(
        other === undefined
          ? `${item.label} ${placed.bin} gözüne kondu.`
          : `${item.label} ${placed.bin} gözüne, ${other.label} onun yerine kondu.`
      );
      if (!isMove)
        await print({
          output: "label",
          record: item.id,
          params: { kind: "item" },
        });
      onPlaced();
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={isMove ? "Gözü değiştir" : "Rafa koy"}
      description={
        isMove ? `Şimdiki göz: ${item.bin as string}` : `Etiket: ${item.label}`
      }
      submitLabel={isMove ? "Taşı" : "Rafa koy"}
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      reads={[free, taken]}
      size="compact"
      testId="place-dialog"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field
            label="Göz"
            isRequired
            hint="İlk sıradaki, programın önerdiği boş gözdür."
          >
            {(props) => (
              <Combobox<string>
                id={props.id}
                label="Göz"
                options={[
                  ...bins.map((each) => ({
                    value: each.id,
                    label: each.code,
                  })),
                  ...others.map((each) => ({
                    value: each.id,
                    label: `${each.code} · ${each.item.label} ile yer değiştir`,
                  })),
                ]}
                value={bin}
                onChange={(id) => setPicked({ bin: id })}
                labels={{
                  placeholder: bins.length === 0 ? "Boş göz yok" : "Seçin",
                  searchPlaceholder: "Göz kodunu yazın ya da okutun",
                  emptyMessage: "Bu kodla boş göz yok.",
                  clearLabel: "Seçimi kaldır",
                }}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

/**
 * Davet metni (WhatsApp'ı metinle aç, ORTAK §13): the season's ready text for this customer
 * (Ayarlar > Mesaj metinleri), changed there if wanted, in app-kit's WhatsAppDialog: WhatsApp
 * opens with it at the customer's mobile phone, or Metni kopyala puts it on the clipboard for the
 * user's own messaging; either marks the row invited. No message is sent.
 */
const InviteTextDialog = ({
  row,
  onClose,
  onDone,
}: {
  readonly row: {
    readonly id: string;
    readonly version: number;
    readonly status: string;
    readonly source: string;
    readonly customer: string;
    readonly plate: string;
    readonly phone: string | null;
  };
  readonly onClose: () => void;
  readonly onDone: () => void;
}): ReactElement | null => {
  const { call } = useService();
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    void Promise.all([
      call<Company | null>("shell.company.get", {}),
      readSetting<string>(call, "recall.seasonText"),
      call<{ item: StoredItem }>("safekeeping.view.get", { id: row.source }),
    ]).then(
      ([company, template, found]) =>
        setText(
          fillMessage(template ?? "", {
            müşteri: row.customer,
            plaka: row.plate,
            sezon: seasonLabel(found.item.season).toLocaleLowerCase("tr-TR"),
            firma: company?.name ?? "",
            telefon:
              company?.phone === null || company?.phone === undefined
                ? ""
                : formatPhone(company.phone),
          })
        ),
      (cause: unknown) => {
        toast.error(sayError(cause));
        onClose();
      }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per row
  }, [call, row]);
  /** The row is invited once the text went out by WhatsApp or by the user's copy. */
  const invited = async (): Promise<void> => {
    try {
      if (row.status === "listed")
        await call("recall.markInvited", { id: row.id, version: row.version });
      onDone();
    } catch (cause) {
      toast.error(sayError(cause));
    }
  };
  if (text === null) return null;
  return (
    <WhatsAppDialog
      isOpen
      onClose={onClose}
      title={`Davet metni · ${row.customer}`}
      recipient={{ name: row.customer, phone: row.phone }}
      texts={[{ id: "season", label: "Sezon daveti", text }]}
      onOpened={invited}
      onCopied={invited}
      testId="invite-dialog"
    />
  );
};

/**
 * Bildirim kaydı (FormDialog 480): how the owners of the chosen sets were told and what; one
 * notice each in the set's unchangeable log (domain-safekeeping), its text filled for each owner.
 */
const NoticeDialog = ({
  items,
  onClose,
  onDone,
}: {
  readonly items: readonly {
    readonly id: string;
    readonly label: string;
    readonly owner: string;
    readonly phone: string | null;
    readonly waitingDays: number;
  }[];
  readonly onClose: () => void;
  readonly onDone: () => void;
}): ReactElement => {
  const { call } = useService();
  const [channel, setChannel] = useState<string>("phone");
  const [typed, setTyped] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const one = items.length === 1 ? items[0] : undefined;
  const read = useLoad(
    () =>
      Promise.all([
        call<Company | null>("shell.company.get", {}),
        readSetting<string>(call, "safekeeping.noticeText"),
      ]),
    []
  );
  const [company, ready] = read.data ?? [null, null];
  const valuesOf = (item: (typeof items)[number]) => ({
    müşteri: item.owner,
    etiket: item.label,
    gün: String(item.waitingDays),
    firma: company?.name ?? "",
    telefon: company?.phone ?? "",
  });
  const template =
    typed ??
    (one === undefined
      ? (ready ?? "")
      : fillMessage(ready ?? "", valuesOf(one)));
  const submit = async (): Promise<void> => {
    if (template.trim() === "") {
      setError("Bildirimin metnini yazın.");
      return;
    }
    setSaving(true);
    try {
      for (const item of items)
        await call("safekeeping.notice.record", {
          items: [item.id],
          channel,
          body: fillMessage(template, valuesOf(item)),
          ...(item.phone === null ? {} : { recipient: item.phone }),
        });
      toast.success(
        items.length === 1
          ? "Bildirim kaydedildi."
          : `${String(items.length)} takım için bildirim kaydedildi.`
      );
      onDone();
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
        one === undefined
          ? `Bildirim kaydı · ${String(items.length)} takım`
          : `Bildirim kaydı · ${one.label}`
      }
      submitLabel="Kaydet"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      reads={[read]}
      size="compact"
      testId="notice-dialog"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field label="Nasıl bildirildi" isRequired>
            {(props) => (
              <ChipGroup<string>
                id={props.id}
                label="Nasıl bildirildi"
                options={NOTICE_CHANNELS.map((each) => ({
                  value: each.value,
                  label: each.label,
                }))}
                value={channel}
                onChange={(value) => setChannel(value ?? "phone")}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field
            label="Metin"
            isRequired
            {...(one === undefined
              ? {
                  hint: "{müşteri}, {etiket} ve {gün} her takım için kendi değeriyle yazılır.",
                }
              : {})}
          >
            {(props) => (
              <Textarea
                {...props}
                rows={5}
                value={template}
                onChange={(event) => setTyped(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

export { InviteTextDialog, NoticeDialog, PlaceDialog, ReleaseDialog };
