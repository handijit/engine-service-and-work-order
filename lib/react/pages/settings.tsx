import {
  SettingsGroup,
  SettingsPage,
  SettingsRow,
  useNavigation,
  WriteButton,
} from "@handijitcom/app-kit/react";
import type { SettingsSectionId } from "@handijitcom/app-kit/react";
import {
  BackupSettings,
  EngineProvider,
  ImportPage as ImportScreen,
  LICENSE_SECTION,
  LicenseSettingsSection,
  useCompanySettings,
  useDocumentChoiceSettings,
} from "@handijitcom/app-kit/program-react";
import { SERVICE_RECORDS } from "@handijitcom/engine-service-and-work-order";
import { Button, ConfirmDialog, toast, UIVariant } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { sayError, useLoad, useService } from "../kit";
import type { ServiceRoute } from "../routes";
import { EarlierRecordsSettings } from "./earlier-records";
import { useTextsSection } from "./settings-sections";

/**
 * Ayarlar > İçe ve dışa aktarma: the way to the import (its wizard is a page of its own: one
 * primary) and the main records in one Excel file. The export stays open while the program is
 * read-only: the data is the customer's.
 */
const TransferSection = (): ReactElement => {
  const { bridge, lower } = useService();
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
          hint={`Müşteri ve ${lower("part")} gibi listelerinizi bir Excel dosyasından alın; yazılmadan önce denetlenir.`}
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
          hint={`Müşteriler, ${lower("part.plural")} ve işler tek bir Excel dosyasına yazılır; her liste ayrı bir sayfadadır.`}
        >
          <WriteButton
            isWrite={false}
            type="button"
            variant={UIVariant.SECONDARY}
            isLoading={isBusy}
            // The operating system's save dialog answers the click.
            data-qa-native=""
            onClick={() => exportAll()}
          >
            Excel dosyası oluştur
          </WriteButton>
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

/** The engine's own company channels: the letterheads read the phone as it is kept there. */
const COMPANY_CHANNELS = {
  get: "shell.company.get",
  save: "shell.company.save",
} as const;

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
  const { bridge } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const [section, setSection] = useState<SettingsSectionId>(
    initial ?? "company"
  );
  const company = useCompanySettings({ channels: COMPANY_CHANNELS });
  const texts = useTextsSection();
  const documents = useDocumentChoiceSettings();
  return (
    <SettingsPage
      current={section}
      onSelect={(id) => {
        setSection(id);
        navigation.replace({ view: "settings", section: id });
      }}
      nothingToSave="Değişiklik yok."
      sections={[
        { id: "company", label: "Firma", ...company },
        // The ready texts WhatsApp opens with or the user copies (ORTAK §13), in every program.
        { id: "documents", ...documents },
        { id: "messages", ...texts },
        {
          id: "transfer",
          content: <TransferSection />,
        },
        {
          id: "backup",
          content: (
            <>
              <BackupSettings bridge={bridge} />
              <EarlierRecordsSettings />
            </>
          ),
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
