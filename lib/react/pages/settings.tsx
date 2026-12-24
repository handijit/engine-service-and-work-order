import {
  SettingsGroup,
  SettingsPage,
  SettingsRow,
  useNavigation,
} from "@handijitcom/app-kit/react";
import type { SettingsSectionId } from "@handijitcom/app-kit/react";
import {
  BackupSettings,
  CompanyLogoSettings,
  EngineProvider,
  ImportPage as ImportScreen,
  LICENSE_SECTION,
  LicenseSettingsSection,
  useDocumentChoiceSettings,
} from "@handijitcom/app-kit/program-react";
import { SERVICE_RECORDS } from "@handijitcom/engine-service-and-work-order";
import {
  Button,
  ConfirmDialog,
  Field,
  FormGrid,
  FormGridItem,
  formatPhone,
  Input,
  toast,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useEffect, useState } from "react";

import { sayError, useLoad, useService } from "../kit";
import type { ServiceRoute } from "../routes";
import { useTextsSection } from "./settings-sections";

type Company = {
  readonly version: number;
  readonly name: string;
  readonly legal_name: string | null;
  readonly tax_office: string | null;
  readonly tax_number: string | null;
  readonly address: string | null;
  readonly district: string | null;
  readonly city: string | null;
  readonly postal_code: string | null;
  readonly first_name: string | null;
  readonly last_name: string | null;
  readonly phone: string | null;
  readonly email: string | null;
};

const COMPANY_FIELDS: readonly (readonly [keyof Company & string, string])[] = [
  ["name", "Firma adı"],
  ["legal_name", "Ünvan"],
  ["tax_office", "Vergi dairesi"],
  ["tax_number", "Vergi no"],
  ["phone", "Telefon"],
  ["email", "E-posta"],
  ["address", "Adres"],
  ["district", "İlçe"],
  ["city", "İl"],
  ["postal_code", "Posta kodu"],
  ["first_name", "Sahibin adı"],
  ["last_name", "Sahibin soyadı"],
];

/** The owner's names: only a company identified by its owner's TCKN (11 digits) has them. */
const OWNER_FIELDS: ReadonlySet<string> = new Set(["first_name", "last_name"]);

/** The span of a field in the form: the address on its own row, the rest by two or three. */
const companySpan = (field: string): 4 | 6 | 12 =>
  field === "address"
    ? 12
    : field === "district" || field === "city" || field === "postal_code"
      ? 4
      : 6;

/** Ayarlar > Firma: the company and its logo (app-kit's, printed only) that head every printout. */
const CompanySection = ({
  company,
  onChange,
}: {
  readonly company: Readonly<Record<string, string>>;
  readonly onChange: (values: Readonly<Record<string, string>>) => void;
}): ReactElement => (
  <FormGrid>
    {COMPANY_FIELDS.filter(
      ([field]) =>
        !OWNER_FIELDS.has(field) ||
        (company.tax_number ?? "").replace(/\s/g, "").length === 11
    ).map(([field, label]) => (
      <FormGridItem key={field} span={companySpan(field)}>
        <Field label={label} isRequired={field === "name"}>
          {(props) => (
            <Input
              {...props}
              {...(field === "phone" ? { type: "tel" } : {})}
              value={company[field] ?? ""}
              onChange={(event) =>
                onChange({ ...company, [field]: event.target.value })
              }
            />
          )}
        </Field>
      </FormGridItem>
    ))}
    <FormGridItem span={12}>
      {/* Printed only (ORTAK §15): its own save, at once; not part of this form. */}
      <CompanyLogoSettings />
    </FormGridItem>
  </FormGrid>
);

/**
 * Ayarlar > İçe ve dışa aktarma: the way to the import (its wizard is a page of its own: one
 * primary) and the main records in one Excel file. The export stays open while the program is
 * read-only: the data is the customer's.
 */
const TransferSection = (): ReactElement => {
  const { bridge } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const [isBusy, setBusy] = useState(false);
  const exportAll = async (): Promise<void> => {
    setBusy(true);
    try {
      const { fileName, error } = (await bridge.invoke(
        "transfer:export-excel",
        {}
      )) as { fileName: string | null; error: string | null };
      if (error !== null) toast.error(error);
      // Null: the save dialog was closed.
      else if (fileName !== null)
        toast.success("Excel dosyası kaydedildi.", { description: fileName });
    } catch {
      toast.error("Excel dosyası oluşturulamadı. Yeniden deneyin.");
    }
    setBusy(false);
  };
  return (
    <>
      <SettingsGroup title="İçe aktarma">
        <SettingsRow
          label="Excel'den aktar"
          hint="Müşteri ve parça gibi listelerinizi bir Excel dosyasından alın; yazılmadan önce denetlenir."
        >
          <Button
            type="button"
            variant={UIVariant.SECONDARY}
            onClick={() => navigation.navigate({ view: "import" })}
          >
            İçe aktarmayı başlat
          </Button>
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title="Dışa aktarma">
        <SettingsRow
          label="Excel'e aktar"
          hint="Müşteriler, parçalar ve işler tek bir Excel dosyasına yazılır; her liste ayrı bir sayfadadır."
        >
          <Button
            type="button"
            variant={UIVariant.SECONDARY}
            isLoading={isBusy}
            // The operating system's save dialog answers the click.
            data-qa-native=""
            onClick={() => void exportAll()}
          >
            Excel dosyası oluştur
          </Button>
        </SettingsRow>
      </SettingsGroup>
    </>
  );
};

/** İçe aktarma: customers, parts or vehicles from an Excel file, checked before writing (app-kit's). */
const ImportPage = (): ReactElement => {
  const { profile, term } = useService();
  return (
    <EngineProvider
      profile={profile as never}
      terms={term}
      records={SERVICE_RECORDS as never}
    >
      <ImportScreen />
    </EngineProvider>
  );
};

/** Ayarlar > Örnek veri: the sample rows the first start loaded, deleted in one step. */
const SampleSection = (): ReactElement => {
  const { call } = useService();
  const [isAsking, setAsking] = useState(false);
  const [round, setRound] = useState(0);
  const status = useLoad(
    () => call<{ rows: number }>("sample.status", {}),
    [round]
  );
  const rows = status.data?.rows ?? 0;
  return (
    <SettingsGroup title="Örnek veri">
      <SettingsRow
        label="Örnek kayıtlar"
        hint={
          rows === 0
            ? "Örnek kayıt yok."
            : `${String(rows)} örnek kayıt var; adlarında "(örnek)" yazar.`
        }
      >
        <Button
          type="button"
          variant={UIVariant.SECONDARY}
          disabled={rows === 0}
          disabledReason="Silinecek örnek kayıt yok."
          onClick={() => setAsking(true)}
        >
          Örnek veriyi sil
        </Button>
      </SettingsRow>
      <ConfirmDialog
        isOpen={isAsking}
        title="Örnek veri silinsin mi?"
        description="Yalnız örnek kayıtlar silinir; sizin girdikleriniz kalır."
        confirmLabel="Örnek veriyi sil"
        kind="destructive"
        onClose={() => setAsking(false)}
        onConfirm={async () => {
          try {
            const done = await call<{ rows: number }>("sample.clear", {});
            toast.success(`${String(done.rows)} örnek kayıt silindi.`);
          } catch (error) {
            toast.error(sayError(error));
          }
          setAsking(false);
          setRound((value) => value + 1);
        }}
      />
    </SettingsGroup>
  );
};

/**
 * Ayarlar (SettingsPage; TASARIM section 2): only what belongs to the program itself — Firma, Belge
 * seçenekleri, Mesaj metinleri, İçe ve dışa aktarma, Yedekleme, Görünüm, Örnek veri, Lisans. The shop's records, lists and rules are in the
 * menu, on the page of their subject.
 */
const ServiceSettingsPage = ({
  section: initial,
}: {
  readonly section?: SettingsSectionId;
}): ReactElement => {
  const { call, bridge } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const [section, setSection] = useState<SettingsSectionId>(
    initial ?? "company"
  );
  const texts = useTextsSection();
  const documents = useDocumentChoiceSettings();
  const [company, setCompany] = useState<Readonly<Record<string, string>>>({});
  const [stored, setStored] = useState<Company | null>(null);
  const [isSaving, setSaving] = useState(false);
  useEffect(() => {
    void call<Company | null>("shell.company.get", {}).then(
      (found) => {
        setStored(found);
        setCompany(
          Object.fromEntries(
            COMPANY_FIELDS.map(([field]) => {
              const value = found?.[field] ?? "";
              return [
                field,
                field === "phone" && value !== ""
                  ? formatPhone(String(value))
                  : String(value),
              ];
            })
          )
        );
      },
      () => setStored(null)
    );
  }, [call]);
  const isDirty = COMPANY_FIELDS.some(
    ([field]) =>
      (company[field] ?? "") !==
      (field === "phone" && (stored?.phone ?? "") !== ""
        ? formatPhone(stored?.phone ?? "")
        : String(stored?.[field] ?? ""))
  );
  const saveCompany = async (): Promise<void> => {
    if ((company.name ?? "").trim() === "") {
      toast.error("Firma adını yazın.");
      return;
    }
    setSaving(true);
    try {
      const saved = await call<Company>("shell.company.save", {
        ...(stored === null ? {} : { version: stored.version }),
        ...Object.fromEntries(
          COMPANY_FIELDS.map(([field]) => {
            const value = (company[field] ?? "").trim();
            return [field, value === "" ? null : value];
          })
        ),
        name: (company.name ?? "").trim(),
      });
      setStored(saved);
      toast.success("Firma bilgileri kaydedildi.");
    } catch (error) {
      toast.error(sayError(error));
    }
    setSaving(false);
  };
  return (
    <SettingsPage
      current={section}
      onSelect={(id) => {
        setSection(id);
        navigation.replace({ view: "settings", section: id });
      }}
      nothingToSave="Değişiklik yok."
      sections={[
        {
          id: "company",
          label: "Firma",
          content: <CompanySection company={company} onChange={setCompany} />,
          onSave: saveCompany,
          isDirty,
          isSaving,
        },
        // The ready texts WhatsApp opens with or the user copies (ORTAK §13), in every program.
        { id: "documents", ...documents },
        { id: "messages", ...texts },
        {
          id: "transfer",
          content: <TransferSection />,
        },
        {
          id: "backup",
          content: <BackupSettings bridge={bridge} />,
        },
        { id: "sample", content: <SampleSection /> },
        {
          id: LICENSE_SECTION,
          content: <LicenseSettingsSection />,
        },
      ]}
      testId="settings"
    />
  );
};

export { ImportPage, ServiceSettingsPage };
