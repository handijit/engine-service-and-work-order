import {
  Page,
  SettingsGroup,
  SettingsLayout,
  SettingsRow,
} from "@handijitcom/app-kit/react";
import {
  Alert,
  Button,
  ConfirmDialog,
  FileUpload,
  Input,
  Switch,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useEffect, useState } from "react";

import type { ServiceBridge } from "./bridge";
import { operationInvoke, valueOf } from "./bridge";
import { FormFieldEditor } from "./form-fields";
import { ServiceRecordScreen } from "./screens";
import { useTerm } from "./terms";

type Company = Record<string, string | number | null> & { version: number };
type BackupSettings = {
  autoEnabled: boolean;
  keepAuto: number;
  extraFolder: string | null;
  lastAutoAt: number | null;
  extraFolderError: string | null;
};
type BackupEntry = {
  fileName: string;
  kind: string;
  size: number;
  createdAt: number;
};

/** A backup's kind in words (data's `BackupKind`). */
const BACKUP_KINDS: Readonly<Record<string, string>> = {
  automatic: "Otomatik",
  manual: "Elle alınan",
  "before-restore": "Geri yükleme öncesi",
  "before-reset": "Sıfırlama öncesi",
};

/** A file's size as people read it ("2,4 MB"). */
const sizeOf = (bytes: number): string =>
  bytes < 1024 * 1024
    ? `${new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 0 }).format(Math.max(1, bytes / 1024))} KB`
    : `${new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 1 }).format(bytes / (1024 * 1024))} MB`;

/** The settings sections of the shell (engine document section 6.1). */
const SETTINGS_SECTIONS = [
  { id: "company", label: "Firma" },
  { id: "backup", label: "Yedek" },
  { id: "transfer", label: "Aktarım ve örnek veri" },
  { id: "lists", label: "Listeler" },
] as const;

type SectionId = (typeof SETTINGS_SECTIONS)[number]["id"];

/** The company's identity every printout heads with (D30). */
const COMPANY_FIELDS = [
  ["name", "Firma adı"],
  ["legal_name", "Unvan"],
  ["tax_office", "Vergi dairesi"],
  ["tax_number", "Vergi no"],
  ["address", "Adres"],
  ["phone", "Telefon"],
  ["email", "E-posta"],
] as const;

/** The lists Settings holds (the record screens of the settings, section 6.1), by their terms. */
const LISTS = [
  ["work-order-types", "workOrderType.plural"],
  ["object-types", "objectType.plural"],
  ["brands", "brand.plural"],
  ["tags", "tag.plural"],
  ["fault-codes", "faultCode.plural"],
  ["form-templates", "formTemplate.plural"],
  ["message-templates", "messageTemplate.plural"],
  ["message-triggers", "messageTrigger.plural"],
  ["document-series", "documentSeries.plural"],
  ["tills", "till.plural"],
  ["skills", "skill.plural"],
] as const;

const dateTime = (instant: number): string =>
  new Intl.DateTimeFormat("tr-TR", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "Europe/Istanbul",
  }).format(instant);

const CompanySection = ({
  bridge,
}: {
  bridge: ServiceBridge;
}): ReactElement => {
  const invoke = operationInvoke(bridge);
  const [company, setCompany] = useState<Company | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [logo, setLogo] = useState<string | null>(null);
  useEffect(() => {
    void valueOf<Company | null>(
      operationInvoke(bridge)("shell.company.get")
    ).then(setCompany);
    // A file whose logo cannot be read shows none; the save says why.
    void valueOf<string | null>(
      operationInvoke(bridge)("shell.company.logo.get")
    ).then(setLogo, () => setLogo(null));
  }, [bridge]);
  if (company === null) return <p>Firma bilgisi okunuyor…</p>;
  /** The logo chosen (PNG, JPEG or WebP, at most 1 MB) or removed; data checks it. */
  const saveLogo = async (file: File | null): Promise<void> => {
    try {
      const base64 =
        file === null
          ? null
          : btoa(
              Array.from(new Uint8Array(await file.arrayBuffer()), (byte) =>
                String.fromCharCode(byte)
              ).join("")
            );
      setLogo(
        await valueOf<string | null>(
          invoke("shell.company.logo.save", { base64 })
        )
      );
      setNotice(file === null ? "Logo kaldırıldı." : "Logo kaydedildi.");
    } catch (error) {
      setNotice((error as Error).message);
    }
  };
  const save = async (): Promise<void> => {
    try {
      const patch = Object.fromEntries(
        [["version"], ...COMPANY_FIELDS].map(([field]) => [
          field,
          company[field as string],
        ])
      );
      setCompany(await valueOf<Company>(invoke("shell.company.save", patch)));
      setNotice("Firma bilgileri kaydedildi.");
    } catch (error) {
      setNotice((error as Error).message);
    }
  };
  return (
    <SettingsGroup title="Firma bilgileri (belgelerin başlığı)">
      {COMPANY_FIELDS.map(([field, label]) => (
        <SettingsRow key={field} label={label}>
          <Input
            aria-label={label}
            value={String(company[field] ?? "")}
            onChange={(event) =>
              setCompany({ ...company, [field]: event.target.value || null })
            }
          />
        </SettingsRow>
      ))}
      <SettingsRow label="">
        <Button onClick={() => void save()}>Kaydet</Button>
      </SettingsRow>
      <SettingsRow label="Logo">
        {logo === null ? null : (
          <img src={logo} alt="Firma logosu" style={{ maxHeight: 48 }} />
        )}
        <FileUpload
          label="Logo dosyası"
          hint="PNG, JPEG ya da WebP, en fazla 1 MB"
          accept="image/png,image/jpeg,image/webp"
          maxSize={1_048_576}
          files={logo === null ? [] : [{ id: "logo", name: "Logo", size: 0 }]}
          onSelect={(files) => void saveLogo(files[0] as File)}
          onRemove={() => void saveLogo(null)}
          removeLabel="Logoyu kaldır"
          dropLabel="Logoyu buraya bırakın"
          sizeErrorText="{name} {max} sınırını aşıyor."
        />
      </SettingsRow>
      {notice === null ? null : <Alert>{notice}</Alert>}
    </SettingsGroup>
  );
};

const BackupSection = ({ bridge }: { bridge: ServiceBridge }): ReactElement => {
  const [settings, setSettings] = useState<BackupSettings | null>(null);
  const [backups, setBackups] = useState<BackupEntry[]>([]);
  const [restoring, setRestoring] = useState<BackupEntry | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reads, setReads] = useState(0);
  useEffect(() => {
    let isLive = true;
    void Promise.all([
      bridge.invoke("backup:settings"),
      bridge.invoke("backup:list"),
    ]).then(([read, list]) => {
      if (!isLive) return;
      setSettings(read as BackupSettings);
      setBackups(list as BackupEntry[]);
    });
    return () => {
      isLive = false;
    };
  }, [bridge, reads]);
  const act = async (work: () => Promise<string>): Promise<void> => {
    try {
      setNotice(await work());
    } catch (error) {
      setNotice((error as Error).message);
    }
    setReads((count) => count + 1);
  };
  if (settings === null) return <p>Yedek ayarları okunuyor…</p>;
  return (
    <>
      <SettingsGroup title="Bu bilgisayardaki yedek">
        <SettingsRow
          label="Otomatik yedek"
          hint={
            settings.lastAutoAt === null
              ? "Henüz otomatik yedek alınmadı."
              : `Son otomatik yedek: ${dateTime(settings.lastAutoAt)}`
          }
        >
          <Switch
            label="Açık"
            checked={settings.autoEnabled}
            onChange={(event) =>
              void act(async () => {
                await bridge.invoke("backup:save-settings", {
                  autoEnabled: event.target.checked,
                });
                return "Ayar kaydedildi.";
              })
            }
          />
        </SettingsRow>
        <SettingsRow
          label="İkinci klasör"
          hint={
            settings.extraFolderError ?? settings.extraFolder ?? "Seçilmedi"
          }
        >
          <Button
            variant={UIVariant.SECONDARY}
            onClick={() =>
              void act(async () => {
                await bridge.invoke("backup:choose-folder");
                return "İkinci klasör güncellendi.";
              })
            }
          >
            Klasör seç
          </Button>
        </SettingsRow>
        <SettingsRow label="Şimdi yedek al">
          <Button
            onClick={() =>
              void act(async () => {
                const entry = (await bridge.invoke(
                  "backup:create"
                )) as BackupEntry;
                return `Yedek alındı: ${entry.fileName}`;
              })
            }
          >
            Yedek al
          </Button>
        </SettingsRow>
        <SettingsRow
          label="Dosyadan geri yükle"
          hint="Önce mevcut verinin güvenlik yedeği alınır."
        >
          <Button
            variant={UIVariant.SECONDARY}
            onClick={() =>
              void act(async () => {
                const { restored } = (await bridge.invoke(
                  "backup:restore",
                  {}
                )) as {
                  restored: boolean;
                };
                return restored
                  ? "Yedek geri yüklendi."
                  : "Geri yükleme yapılmadı.";
              })
            }
          >
            Dosya seç
          </Button>
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title="Alınan yedekler">
        {backups.length === 0 ? <SettingsRow label="Henüz yedek yok." /> : null}
        {backups.map((entry) => (
          <SettingsRow
            key={entry.fileName}
            label={`${dateTime(entry.createdAt)} · ${BACKUP_KINDS[entry.kind] ?? entry.kind}`}
            hint={`${entry.fileName} · ${sizeOf(entry.size)}`}
          >
            <Button
              variant={UIVariant.SECONDARY}
              onClick={() => setRestoring(entry)}
            >
              Geri yükle
            </Button>
          </SettingsRow>
        ))}
      </SettingsGroup>
      <ConfirmDialog
        isOpen={restoring !== null}
        onClose={() => setRestoring(null)}
        title="Bu yedek geri yüklensin mi?"
        description={
          restoring === null
            ? undefined
            : `${dateTime(restoring.createdAt)} tarihli yedek geri yüklenir. Önce şu anki verinin güvenlik yedeği alınır.`
        }
        confirmLabel="Geri yükle"
        cancelLabel="Vazgeç"
        kind="warning"
        onConfirm={async () => {
          const entry = restoring as BackupEntry;
          setRestoring(null);
          await act(async () => {
            const { restored } = (await bridge.invoke("backup:restore", {
              fileName: entry.fileName,
            })) as { restored: boolean };
            return restored
              ? "Yedek geri yüklendi."
              : "Geri yükleme yapılmadı.";
          });
        }}
      />
      {notice === null ? null : <Alert>{notice}</Alert>}
    </>
  );
};

const TransferSection = ({
  bridge,
}: {
  bridge: ServiceBridge;
}): ReactElement => {
  const term = useTerm();
  const invoke = operationInvoke(bridge);
  const [notice, setNotice] = useState<string | null>(null);
  const act = async (work: () => Promise<string>): Promise<void> => {
    try {
      setNotice(await work());
    } catch (error) {
      setNotice((error as Error).message);
    }
  };
  return (
    <SettingsGroup title="Aktarım ve örnek veri">
      <SettingsRow
        label="Excel'e aktar"
        hint={[
          term("account.plural"),
          term("product.plural"),
          term("object.plural"),
          term("workOrder.plural"),
        ].join(", ")}
      >
        <Button
          onClick={() =>
            void act(async () => {
              const { fileName } = (await bridge.invoke(
                "transfer:export-excel",
                {}
              )) as {
                fileName: string | null;
              };
              return fileName === null
                ? "Aktarılmadı."
                : `Kaydedildi: ${fileName}`;
            })
          }
        >
          Excel'e aktar
        </Button>
      </SettingsRow>
      <SettingsRow label="Örnek veri">
        <Button
          variant={UIVariant.SECONDARY}
          onClick={() =>
            void act(async () => {
              const { rows } = await valueOf<{ rows: number }>(
                invoke("sample.load")
              );
              return `${rows} örnek satır yüklendi.`;
            })
          }
        >
          Örnek veriyi yükle
        </Button>
        <Button
          variant={UIVariant.SECONDARY}
          onClick={() =>
            void act(async () => {
              const { rows } = await valueOf<{ rows: number }>(
                invoke("sample.clear")
              );
              return `${rows} örnek satır silindi.`;
            })
          }
        >
          Örnek veriyi sil
        </Button>
      </SettingsRow>
      {notice === null ? null : <Alert>{notice}</Alert>}
    </SettingsGroup>
  );
};

const ListsSection = ({ bridge }: { bridge: ServiceBridge }): ReactElement => {
  const term = useTerm();
  const [list, setList] = useState<string>(LISTS[0][0]);
  const [isCreating, setCreating] = useState(false);
  const [round, setRound] = useState(0);
  const isForms = list === "form-templates";
  return (
    <>
      <SettingsGroup title="Listeler">
        {LISTS.map(([screen, key]) => (
          <SettingsRow key={screen} label={term(key)}>
            <Button
              variant={
                screen === list ? UIVariant.PRIMARY : UIVariant.SECONDARY
              }
              onClick={() => setList(screen)}
            >
              Aç
            </Button>
          </SettingsRow>
        ))}
      </SettingsGroup>
      {isForms ? (
        <Button
          variant={UIVariant.SECONDARY}
          onClick={() => setCreating(!isCreating)}
        >
          Alanlarıyla yeni form şablonu
        </Button>
      ) : null}
      {isForms && isCreating ? (
        <FormFieldEditor
          bridge={bridge}
          id={null}
          onSaved={() => setRound(round + 1)}
        />
      ) : null}
      <ServiceRecordScreen
        key={`${list}:${String(round)}`}
        screen={list}
        invoke={operationInvoke(bridge)}
        // The form template's fields are its own tab (section 6.1 `form-templates`).
        {...(isForms
          ? {
              detailTabs: [
                {
                  id: "form-fields",
                  label: "Alanlar",
                  render: (row) => (
                    <FormFieldEditor
                      bridge={bridge}
                      id={String(row.id)}
                      onSaved={() => undefined}
                    />
                  ),
                },
              ],
            }
          : {})}
      />
    </>
  );
};

/**
 * Settings of a service program (engine document section 6.1, `shell`): the company's identity
 * that heads every printout (D30), the backup on this computer only (ORTAK section 12, D33), the
 * Excel export and the sample data, and the lists.
 */
const ServiceSettings = ({
  bridge,
  initial = "company",
}: {
  bridge: ServiceBridge;
  initial?: SectionId;
}): ReactElement => {
  const [section, setSection] = useState<SectionId>(initial);
  // On app-kit's page with its title, as every screen (audit E33).
  return (
    <Page title="Ayarlar" testId="service-settings">
      <SettingsLayout
        sections={SETTINGS_SECTIONS}
        current={section}
        onSelect={setSection}
      >
        {section === "company" ? <CompanySection bridge={bridge} /> : null}
        {section === "backup" ? <BackupSection bridge={bridge} /> : null}
        {section === "transfer" ? <TransferSection bridge={bridge} /> : null}
        {section === "lists" ? <ListsSection bridge={bridge} /> : null}
      </SettingsLayout>
    </Page>
  );
};

export { SETTINGS_SECTIONS, ServiceSettings };
