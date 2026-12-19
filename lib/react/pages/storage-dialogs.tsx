import {
  ChipGroup,
  Combobox,
  Field,
  FormDialog,
  FormGrid,
  FormGridItem,
  Input,
  Textarea,
  toast,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useEffect, useState } from "react";

import { readSetting, sayError, useService } from "../kit";
import { fillText, seasonLabel } from "./storage-kit";
import type { StoredItem } from "./storage-kit";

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

/** The company's name and phone, read once for a ready text. */
const useCompany = (): Company | null => {
  const { call } = useService();
  const [company, setCompany] = useState<Company | null>(null);
  useEffect(() => {
    void call<Company | null>("shell.company.get", {}).then(
      (found) => setCompany(found ?? {}),
      () => setCompany({})
    );
  }, [call]);
  return company;
};

/** Teslim et (FormDialog 480): the set's label scanned; a wrong one is refused, nothing written. */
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
  const { call, term } = useService();
  const [scan, setScan] = useState("");
  const [handedTo, setHandedTo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const submit = async (): Promise<void> => {
    if (scan.trim() === "") {
      setError(`Etiketi okutun ya da ${label} yazın.`);
      return;
    }
    setSaving(true);
    try {
      await call("safekeeping.release", {
        item,
        labelScan: scan.trim(),
        ...(handedTo.trim() === "" ? {} : { handedTo: handedTo.trim() }),
      });
      toast.success(`${term("custody")} teslim edildi.`);
      onReleased();
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  return (
    <FormDialog
      isOpen
      onClose={onClose}
      title={`${term("custody")} teslim et`}
      description={`Etiket: ${label}`}
      submitLabel="Teslim et"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      size="compact"
      testId="release-dialog"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field label="Okutulan etiket" isRequired>
            {(props) => (
              <Input
                {...props}
                autoFocus
                autoComplete="off"
                value={scan}
                onChange={(event) => setScan(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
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
    </FormDialog>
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
  const [bins, setBins] = useState<readonly { id: string; code: string }[]>([]);
  const [bin, setBin] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const isMove = item.bin !== null;
  useEffect(() => {
    void call<{ id: string; code: string }[]>("safekeeping.bins.free", {
      item: item.id,
    }).then(
      (free) => {
        setBins(free);
        setBin(free[0]?.id ?? null);
      },
      (cause: unknown) => setError(sayError(cause))
    );
  }, [call, item.id]);
  const submit = async (): Promise<void> => {
    if (bin === null) {
      setError(
        bins.length === 0
          ? "Boş göz yok. Ayarlar > Raf düzeni'nden yeni blok ekleyin."
          : "Bir göz seçin."
      );
      return;
    }
    setSaving(true);
    try {
      const placed = await call<{ bin: string }>("safekeeping.move", {
        item: item.id,
        bin,
      });
      toast.success(`${item.label} ${placed.bin} gözüne kondu.`);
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
    <FormDialog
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
                options={bins.map((each) => ({
                  value: each.id,
                  label: each.code,
                }))}
                value={bin}
                onChange={setBin}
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
    </FormDialog>
  );
};

/**
 * Davet metni (FormDialog 480): the season's ready text for this customer (Ayarlar > Mesaj
 * metinleri), changed here if wanted; Kopyala puts it on the clipboard for the user's own
 * messaging and marks the row invited. No message is sent (ORTAK §13).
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
  };
  readonly onClose: () => void;
  readonly onDone: () => void;
}): ReactElement => {
  const { call } = useService();
  const company = useCompany();
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  useEffect(() => {
    if (company === null) return;
    void Promise.all([
      readSetting<string>(call, "recall.seasonText"),
      call<{ item: StoredItem }>("safekeeping.view.get", { id: row.source }),
    ]).then(
      ([template, found]) =>
        setText(
          fillText(template ?? "", {
            müşteri: row.customer,
            plaka: row.plate,
            sezon: seasonLabel(found.item.season).toLocaleLowerCase("tr-TR"),
            firma: company.name ?? "",
            telefon: company.phone ?? "",
          })
        ),
      (cause: unknown) => setError(sayError(cause))
    );
  }, [call, company, row]);
  const submit = async (): Promise<void> => {
    if (text === null || text.trim() === "") {
      setError("Davet metnini yazın.");
      return;
    }
    setSaving(true);
    try {
      await navigator.clipboard.writeText(text.trim());
      if (row.status === "listed")
        await call("recall.markInvited", { id: row.id, version: row.version });
      toast.success(
        "Davet metni kopyalandı; müşteriye kendi mesajınızla gönderin."
      );
      onDone();
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  return (
    <FormDialog
      isOpen
      onClose={onClose}
      title={`Davet metni · ${row.customer}`}
      submitLabel="Kopyala"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      size="compact"
      testId="invite-dialog"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field label="Metin" hint="Kopyalanınca satır Davet edildi olur.">
            {(props) => (
              <Textarea
                {...props}
                rows={6}
                value={text ?? ""}
                onChange={(event) => setText(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </FormDialog>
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
  const company = useCompany();
  const [channel, setChannel] = useState<string>("phone");
  const [template, setTemplate] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const one = items.length === 1 ? items[0] : undefined;
  const valuesOf = (item: (typeof items)[number]) => ({
    müşteri: item.owner,
    etiket: item.label,
    gün: String(item.waitingDays),
    firma: company?.name ?? "",
    telefon: company?.phone ?? "",
  });
  useEffect(() => {
    if (company === null) return;
    void readSetting<string>(call, "safekeeping.noticeText").then(
      (text) =>
        setTemplate(
          one === undefined ? (text ?? "") : fillText(text ?? "", valuesOf(one))
        ),
      (cause: unknown) => setError(sayError(cause))
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once the company is read
  }, [call, company]);
  const submit = async (): Promise<void> => {
    if (template === null || template.trim() === "") {
      setError("Bildirimin metnini yazın.");
      return;
    }
    setSaving(true);
    try {
      for (const item of items)
        await call("safekeeping.notice.record", {
          items: [item.id],
          channel,
          body: fillText(template, valuesOf(item)),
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
    <FormDialog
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
                value={template ?? ""}
                onChange={(event) => setTemplate(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </FormDialog>
  );
};

export { InviteTextDialog, NoticeDialog, PlaceDialog, ReleaseDialog };
