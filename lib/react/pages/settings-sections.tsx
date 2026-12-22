import { TableCard, WriteFormDialog } from "@handijitcom/app-kit/react";
import {
  MESSAGE_TEXTS,
  qualityClassesOf,
} from "@handijitcom/engine-service-and-work-order";
import type { QualityClass } from "@handijitcom/engine-service-and-work-order";
import {
  Button,
  ConfirmDialog,
  DataTable,
  Field,
  FormGrid,
  FormGridItem,
  Input,
  MoneyInput,
  ScaledInput,
  Textarea,
  toast,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement, ReactNode } from "react";
import { useEffect, useState } from "react";

import {
  readSetting,
  saveSetting,
  sayError,
  useLoad,
  useService,
  WholeNumberInput,
} from "../kit";
import { PanelAdd } from "../panels";
import { objectMarkOf } from "../messages";

/** A section saved as a whole (Ayarlar's, or a page's Kurallar). */
type SavedSection = {
  readonly content: ReactNode;
  readonly onSave: () => Promise<void>;
  readonly isDirty: boolean;
  readonly isSaving: boolean;
};

type Block = {
  readonly id: string;
  readonly code: string;
  readonly shelves: number;
  readonly bins: number;
  readonly occupied: number;
};

/**
 * Lastik deposu › Raf düzeni (a tyre hotel): the blocks, each with its shelves and bins (`A-01-01`);
 * Yeni blok makes one at once, an empty block is removed, one holding a set stays.
 */
const RacksSection = (): ReactElement => {
  const { call } = useService();
  const [isAdding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Block | null>(null);
  const [round, setRound] = useState(0);
  const blocks = useLoad(
    () => call<readonly Block[]>("safekeeping.layout", {}),
    [round]
  );
  return (
    <>
      <PanelAdd label="Yeni blok" onAdd={() => setAdding(true)} />
      <TableCard>
        <DataTable<Block>
          label="Raf düzeni"
          rows={blocks.data ?? []}
          getRowKey={(row) => row.id}
          emptyMessage="Henüz blok yok. Yeni blok ile ilk bloğu, raflarını ve gözlerini tanımlayın."
          columns={[
            {
              key: "code",
              label: "Blok",
              isAlwaysVisible: true,
              render: (row) => <strong>{row.code}</strong>,
            },
            {
              key: "shelves",
              label: "Raf",
              isNumeric: true,
              render: (row) => String(row.shelves),
            },
            {
              key: "bins",
              label: "Göz",
              isNumeric: true,
              render: (row) => String(row.bins),
            },
            {
              key: "occupied",
              label: "Dolu",
              isNumeric: true,
              render: (row) => String(row.occupied),
            },
            {
              key: "actions",
              srLabel: "İşlemler",
              isPrintHidden: true,
              render: (row) => (
                <Button
                  variant={UIVariant.SECONDARY}
                  size={UISize.SMALL}
                  disabled={row.occupied > 0}
                  disabledReason="Bu blokta takım var; önce takımları başka gözlere taşıyın."
                  onClick={() => setRemoving(row)}
                >
                  Kaldır
                </Button>
              ),
            },
          ]}
        />
      </TableCard>
      {isAdding ? (
        <BlockDialog
          onClose={() => setAdding(false)}
          onSaved={() => {
            setAdding(false);
            setRound((value) => value + 1);
          }}
        />
      ) : null}
      <ConfirmDialog
        isOpen={removing !== null}
        title={`${removing?.code ?? ""} bloğu kaldırılsın mı?`}
        description="Bloğun rafları ve gözleri de kaldırılır."
        confirmLabel="Kaldır"
        kind="destructive"
        onClose={() => setRemoving(null)}
        onConfirm={async () => {
          if (removing === null) return;
          try {
            await call("safekeeping.layout.removeBlock", { id: removing.id });
            toast.success(`${removing.code} bloğu kaldırıldı.`);
          } catch (cause) {
            toast.error(sayError(cause));
          }
          setRemoving(null);
          setRound((value) => value + 1);
        }}
      />
    </>
  );
};

/** Yeni blok (FormDialog 480): the block's name, its shelves and each shelf's bins. */
const BlockDialog = ({
  onClose,
  onSaved,
}: {
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call } = useService();
  const [code, setCode] = useState("");
  const [shelves, setShelves] = useState("5");
  const [bins, setBins] = useState("6");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const submit = async (): Promise<void> => {
    const count = (value: string) => Number(value.replace(/\./g, ""));
    if (code.trim() === "") {
      setError("Bloğun adını yazın (ör. A).");
      return;
    }
    if (
      ![count(shelves), count(bins)].every(
        (value) => Number.isInteger(value) && value >= 1 && value <= 50
      )
    ) {
      setError("Raf ve göz sayısını 1 ile 50 arasında yazın.");
      return;
    }
    setSaving(true);
    try {
      const made = await call<{ bins: number }>("safekeeping.layout.addBlock", {
        code: code.trim(),
        shelves: count(shelves),
        bins: count(bins),
      });
      toast.success(
        `${code.trim().toLocaleUpperCase("tr-TR")} bloğu eklendi: ${String(made.bins)} göz.`
      );
      onSaved();
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="Yeni blok"
      submitLabel="Ekle"
      onSubmit={submit}
      isSubmitting={isSaving}
      isDirty={code !== ""}
      error={error}
      size="compact"
      testId="block-dialog"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field label="Blok adı" isRequired hint="Kısa bir ad: A, B ya da 1.">
            {(props) => (
              <Input
                {...props}
                autoFocus
                maxLength={8}
                value={code}
                onChange={(event) => setCode(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label="Raf sayısı" isRequired>
            {(props) => (
              <WholeNumberInput
                {...props}
                value={shelves}
                onChange={setShelves}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field
            label="Her raftaki göz sayısı"
            isRequired
            hint="Gözler A-01-01 biçiminde adlanır."
          >
            {(props) => (
              <WholeNumberInput {...props} value={bins} onChange={setBins} />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

/** The settings a section edits, as read and as typed. */
const useSettingsForm = <T extends Readonly<Record<string, unknown>>>(
  keys: readonly string[],
  read: (values: Readonly<Record<string, unknown>>) => T,
  write: (form: T) => Readonly<Record<string, unknown>>
) => {
  const { call } = useService();
  const [stored, setStored] = useState<T | null>(null);
  const [form, setForm] = useState<T | null>(null);
  const [isSaving, setSaving] = useState(false);
  useEffect(() => {
    void Promise.all(keys.map((key) => readSetting<unknown>(call, key))).then(
      (values) => {
        const read_ = read(
          Object.fromEntries(keys.map((key, index) => [key, values[index]]))
        );
        setStored(read_);
        setForm(read_);
      },
      () => undefined
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per call
  }, [call]);
  const isDirty =
    form !== null &&
    stored !== null &&
    JSON.stringify(form) !== JSON.stringify(stored);
  const save = async (check: (form: T) => string | null): Promise<void> => {
    if (form === null) return;
    const problem = check(form);
    if (problem !== null) {
      toast.error(problem);
      return;
    }
    setSaving(true);
    try {
      for (const [key, value] of Object.entries(write(form)))
        await saveSetting(call, key, value);
      setStored(form);
      toast.success("Kaydedildi.");
    } catch (cause) {
      toast.error(sayError(cause));
    }
    setSaving(false);
  };
  return { form, setForm, isDirty, isSaving, save };
};

/** "11-15" as people write it ("15.11"), and back. */
const dayMonth = (value: string): string =>
  /^\d{2}-\d{2}$/.test(value)
    ? `${value.slice(3)}.${value.slice(0, 2)}`
    : value;
const monthDay = (value: string): string | null => {
  const found = /^(\d{1,2})[./](\d{1,2})$/.exec(value.trim());
  if (found === null) return null;
  const day = Number(found[1]);
  const month = Number(found[2]);
  return month >= 1 && month <= 12 && day >= 1 && day <= 31
    ? `${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
    : null;
};

type SeasonForm = {
  readonly winter: string;
  readonly summer: string;
  readonly lead: string;
  readonly capacity: string;
  readonly tread: number | null;
  readonly age: string;
};

const SEASON_KEYS = [
  "recall.seasons",
  "recall.seasonLeadDays",
  "recall.seasonCapacity",
  "safekeeping.treadMin",
  "safekeeping.maxAgeYears",
] as const;

/**
 * Lastik deposu › Kurallar (a tyre hotel): the winter's and the summer's first days, how many
 * days before them the invitation list opens, the appointments a day takes, and the tread and
 * the age at which a set is worth replacing ("öneri").
 */
const useSeasonSection = (): SavedSection => {
  const { form, setForm, isDirty, isSaving, save } =
    useSettingsForm<SeasonForm>(
      SEASON_KEYS,
      (values) => {
        const seasons = (values["recall.seasons"] ?? []) as {
          season: string;
          startsOn: string;
        }[];
        const start = (season: string): string =>
          dayMonth(
            seasons.find((each) => each.season === season)?.startsOn ?? ""
          );
        return {
          winter: start("winter"),
          summer: start("summer"),
          lead: String(values["recall.seasonLeadDays"] ?? ""),
          capacity: String(values["recall.seasonCapacity"] ?? ""),
          tread: (values["safekeeping.treadMin"] as number | null) ?? null,
          age: String(values["safekeeping.maxAgeYears"] ?? ""),
        };
      },
      (values) => ({
        "recall.seasons": [
          { season: "winter", startsOn: monthDay(values.winter) },
          { season: "summer", startsOn: monthDay(values.summer) },
        ],
        "recall.seasonLeadDays": Number(values.lead),
        "recall.seasonCapacity": Number(values.capacity),
        "safekeeping.treadMin": values.tread ?? 0,
        "safekeeping.maxAgeYears": Number(values.age === "" ? 0 : values.age),
      })
    );
  const change = (patch: Partial<SeasonForm>): void =>
    setForm(form === null ? null : { ...form, ...patch });
  const check = (values: SeasonForm): string | null => {
    if (monthDay(values.winter) === null || monthDay(values.summer) === null)
      return "Sezon başlangıçlarını gün ve ay olarak yazın (ör. 15.11).";
    if (!(Number(values.lead) >= 0 && Number(values.lead) <= 120))
      return "Davetin kaç gün önce başlayacağını 0 ile 120 arasında yazın.";
    if (!(Number(values.capacity) >= 1 && Number(values.capacity) <= 200))
      return "Günlük kapasiteyi 1 ile 200 arasında yazın.";
    return null;
  };
  /** A season's first day, with its legal day as the example. */
  const text = (
    label: string,
    value: string,
    onChange: (value: string) => void,
    example: string
  ): ReactNode => (
    <Field label={label} hint={`Gün ve ay (ör. ${example}).`}>
      {(props) => (
        <Input
          {...props}
          placeholder={example}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </Field>
  );
  return {
    isDirty,
    isSaving,
    onSave: () => save(check),
    content:
      form === null ? null : (
        <FormGrid>
          <FormGridItem span={6}>
            {text(
              "Kış sezonu başlangıcı",
              form.winter,
              (winter) => change({ winter }),
              "15.11"
            )}
          </FormGridItem>
          <FormGridItem span={6}>
            {text(
              "Yaz sezonu başlangıcı",
              form.summer,
              (summer) => change({ summer }),
              "15.04"
            )}
          </FormGridItem>
          <FormGridItem span={6}>
            <Field
              label="Davet kaç gün önce başlar"
              hint="Sezon daveti listesi bu kadar gün önce dolar."
            >
              {(props) => (
                <WholeNumberInput
                  {...props}
                  unit="gün"
                  value={form.lead}
                  onChange={(lead) => change({ lead })}
                />
              )}
            </Field>
          </FormGridItem>
          <FormGridItem span={6}>
            <Field
              label="Günlük kapasite"
              hint="Randevu ver, bu sayı dolmayan ilk günü önerir."
            >
              {(props) => (
                <WholeNumberInput
                  {...props}
                  unit="takım"
                  value={form.capacity}
                  onChange={(capacity) => change({ capacity })}
                />
              )}
            </Field>
          </FormGridItem>
          <FormGridItem span={6}>
            <Field
              label="Diş derinliği eşiği"
              hint="Bu derinlik ve altındaki takıma değişim önerilir. 0 kapalıdır."
            >
              {(props) => (
                <ScaledInput
                  {...props}
                  scaleDigits={4}
                  maxFractionDigits={1}
                  min={0}
                  max={300_000}
                  suffix="mm"
                  value={form.tread}
                  onChange={(tread) => change({ tread })}
                />
              )}
            </Field>
          </FormGridItem>
          <FormGridItem span={6}>
            <Field
              label="Yaş eşiği"
              hint="DOT haftasına göre bu yaştaki ve daha eski takıma değişim önerilir. 0 kapalıdır."
            >
              {(props) => (
                <WholeNumberInput
                  {...props}
                  unit="yıl"
                  value={form.age}
                  onChange={(age) => change({ age })}
                />
              )}
            </Field>
          </FormGridItem>
        </FormGrid>
      ),
  };
};

/** A text of Ayarlar > Mesaj metinleri: its setting, its name and the marks it fills. */
type TextField = {
  readonly setting: string;
  readonly label: string;
  readonly marks: readonly string[];
};

/** The marks a hint lists, as the user writes them: "{müşteri}, {tarih} ve {firma}". */
const marksText = (marks: readonly string[]): string => {
  const written = marks.map((mark) => `{${mark}}`);
  return written.length < 2
    ? written.join("")
    : `${written.slice(0, -1).join(", ")} ve ${written.at(-1) as string}`;
};

/**
 * Ayarlar > Mesaj metinleri (every program, ORTAK §13): the ready texts WhatsApp opens with or the
 * user copies, each with the marks it fills in the program's words: the appointment's
 * confirmation and reminder, the job that is ready, the lines awaiting approval (with the approval
 * module), the maintenance that is due (with Bakımı gelenler or Hatırlatmalar), and a tyre
 * hotel's season invitation and uncollected set's notice. No payment reminder.
 */
const useTextsSection = (): SavedSection => {
  const { profile, has } = useService();
  const object = objectMarkOf(profile);
  const hasRecalls =
    profile.menu.includes("maintenance") ||
    (profile.customerTabs ?? []).includes("recalls");
  const fields: readonly TextField[] = [
    ...MESSAGE_TEXTS.filter(
      (text) =>
        (text.kind !== "approval" || has("approval")) &&
        (text.kind !== "maintenance" || hasRecalls)
    ).map((text) => ({
      setting: text.setting,
      label: text.label,
      marks: [
        "müşteri",
        ...text.marks.map((mark) => (mark === "object" ? object : mark)),
        "firma",
        "telefon",
      ],
    })),
    ...(has("safekeeping")
      ? [
          {
            setting: "recall.seasonText",
            label: "Sezon daveti",
            marks: ["müşteri", "plaka", "sezon", "firma", "telefon"],
          },
          {
            setting: "safekeeping.noticeText",
            label: "Teslim alınmayan takım bildirimi",
            marks: ["müşteri", "etiket", "gün", "firma", "telefon"],
          },
        ]
      : []),
  ];
  const keys = fields.map((field) => field.setting);
  const { form, setForm, isDirty, isSaving, save } = useSettingsForm<
    Readonly<Record<string, string>>
  >(
    keys,
    (values) =>
      Object.fromEntries(keys.map((key) => [key, String(values[key] ?? "")])),
    (values) =>
      Object.fromEntries(keys.map((key) => [key, (values[key] ?? "").trim()]))
  );
  return {
    isDirty,
    isSaving,
    onSave: () =>
      save((values) =>
        keys.some((key) => (values[key] ?? "").trim() === "")
          ? "Mesaj metinlerinin hiçbiri boş kalmaz."
          : null
      ),
    content:
      form === null ? null : (
        <FormGrid>
          {fields.map((field) => (
            <FormGridItem key={field.setting} span={12}>
              <Field
                label={field.label}
                hint={`${marksText(field.marks)} her mesajda kendi değeriyle yazılır.`}
              >
                {(props) => (
                  <Textarea
                    {...props}
                    rows={field.setting === "messaging.text.approval" ? 6 : 3}
                    value={form[field.setting] ?? ""}
                    onChange={(event) =>
                      setForm({ ...form, [field.setting]: event.target.value })
                    }
                  />
                )}
              </Field>
            </FormGridItem>
          ))}
        </FormGrid>
      ),
  };
};

/** A class's days as typed: "" for none. */
const daysText = (days: number | null): string =>
  days === null ? "" : String(days);

/**
 * Parça ve stok › Kurallar (`ux/service-and-work-order.md` section
 * 1.3): the program's quality classes (Orijinal, Servis paketi, Muadil), each with its support
 * period in days (empty: none), kept in `catalog.qualityClasses`; a part or a model price with
 * days of its own keeps them.
 */
const useQualityClassesSection = (): SavedSection => {
  const { call } = useService();
  const [stored, setStored] = useState<readonly QualityClass[]>([]);
  const [days, setDays] = useState<Readonly<Record<string, string>>>({});
  const [isSaving, setSaving] = useState(false);
  useEffect(() => {
    void readSetting(call, "catalog.qualityClasses").then(
      (value) => {
        const classes = qualityClassesOf(value);
        setStored(classes);
        setDays(
          Object.fromEntries(
            classes.map((each) => [each.code, daysText(each.supportDays)])
          )
        );
      },
      () => setStored([])
    );
  }, [call]);
  const isDirty = stored.some(
    (each) => (days[each.code] ?? "") !== daysText(each.supportDays)
  );
  const onSave = async (): Promise<void> => {
    const next = stored.map((each) => {
      const typed = (days[each.code] ?? "").trim();
      return { ...each, supportDays: typed === "" ? null : Number(typed) };
    });
    if (
      next.some(
        (each) =>
          each.supportDays !== null &&
          (!Number.isInteger(each.supportDays) || each.supportDays > 36_500)
      )
    ) {
      toast.error("Destek süresini gün olarak, tam sayıyla yazın.");
      return;
    }
    setSaving(true);
    try {
      await saveSetting(call, "catalog.qualityClasses", next);
      setStored(next);
      toast.success("Destek süreleri kaydedildi.");
    } catch (error) {
      toast.error(sayError(error));
    }
    setSaving(false);
  };
  return {
    content: (
      <FormGrid>
        {stored.map((each) => (
          <FormGridItem key={each.code} span={4}>
            <Field label={`${each.label}: destek süresi (gün)`}>
              {(props) => (
                <WholeNumberInput
                  {...props}
                  unit="gün"
                  value={days[each.code] ?? ""}
                  onChange={(value) => setDays({ ...days, [each.code]: value })}
                />
              )}
            </Field>
          </FormGridItem>
        ))}
      </FormGrid>
    ),
    onSave,
    isDirty,
    isSaving,
  };
};

/**
 * İş emirleri › Kurallar (engine document section 5.2 approval, `approval.autoThreshold`): lines
 * sent for approval whose total with VAT is below it are approved without asking the customer;
 * empty or 0 is off.
 */
const useApprovalThresholdSection = (): SavedSection => {
  const { call } = useService();
  const [stored, setStored] = useState<number>(0);
  const [amount, setAmount] = useState<number | null>(null);
  const [isSaving, setSaving] = useState(false);
  useEffect(() => {
    void readSetting<number>(call, "approval.autoThreshold").then(
      (value) => {
        setStored(value ?? 0);
        setAmount(value === null || value === 0 ? null : value);
      },
      () => setStored(0)
    );
  }, [call]);
  const isDirty = (amount ?? 0) !== stored;
  const onSave = async (): Promise<void> => {
    setSaving(true);
    try {
      await saveSetting(call, "approval.autoThreshold", amount ?? 0);
      setStored(amount ?? 0);
      toast.success("Onay eşiği kaydedildi.");
    } catch (error) {
      toast.error(sayError(error));
    }
    setSaving(false);
  };
  return {
    content: (
      <FormGrid>
        <FormGridItem span={6}>
          <Field
            label="Onay eşiği (KDV dahil)"
            hint="Onaya gönderilen kalemlerin toplamı bunun altındaysa müşteriye sorulmadan onaylanır. Boş bırakılırsa her kalem müşteriye sorulur."
          >
            {(props) => (
              <MoneyInput
                {...props}
                minorDigits={2}
                currency="TL"
                value={amount}
                onChange={setAmount}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    ),
    onSave,
    isDirty,
    isSaving,
  };
};

export {
  RacksSection,
  useApprovalThresholdSection,
  useQualityClassesSection,
  useSeasonSection,
  useTextsSection,
};
