import { SettingsGroup, SettingsRow } from "@handijitcom/app-kit/react";
import {
  Button,
  ConfirmDialog,
  formatDate,
  toast,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { sayError, useLoad, useService, wallOf } from "../kit";

type Facts = {
  readonly customers: number;
  readonly jobs: number;
  readonly lastAt: string | null;
};
type EarlierFile = {
  readonly file: string;
  readonly earlier: Facts;
  readonly current: Facts;
};

const number = (value: number): string => value.toLocaleString("tr-TR");
const factsText = ({ customers, jobs, lastAt }: Facts, job: string): string =>
  `${number(customers)} müşteri, ${number(jobs)} ${job}, ${
    lastAt === null
      ? "kayıt girilmemiş"
      : `son kayıt ${formatDate(wallOf(Date.parse(lastAt)).slice(0, 10))}`
  }`;

/** What the two files have, as the tip, the settings and the question say it. */
const bothText = ({ earlier, current }: EarlierFile, job: string): string =>
  `Önceki dosyada ${factsText(earlier, job)}. Açık olan dosyada ${factsText(current, job)}.`;

/** The question before another file is opened in the open one's place. */
const OpenEarlierDialog = ({
  found,
  onClose,
}: {
  readonly found: EarlierFile;
  readonly onClose: () => void;
}): ReactElement => {
  const { call, lower } = useService();
  return (
    <ConfirmDialog
      isOpen
      title="Önceki kayıtlara geçilsin mi?"
      description={`${bothText(found, lower("workOrder"))} İki dosya birleştirilmez: önceki dosya açılır, şimdiki dosya silinmeden saklanır. Bu soruya Ayarlar > Yedekleme'den yeniden gelip şimdiki dosyaya dönebilirsiniz.`}
      confirmLabel="Önceki kayıtlara geç"
      onClose={onClose}
      onConfirm={async () => {
        try {
          await call("core.earlierFile.open", { file: found.file });
        } catch (error) {
          toast.error(sayError(error));
          onClose();
          return;
        }
        window.location.reload();
      }}
    />
  );
};

/** The file beside the open one that has records too; null while there is none. */
const useEarlierFile = (): EarlierFile | null => {
  const { call } = useService();
  return (
    useLoad(() => call<EarlierFile | null>("core.earlierFile", {}), []).data ??
    null
  );
};

/** Ayarlar > Yedekleme: the file beside the open one, while there is one. */
const EarlierRecordsSettings = (): ReactElement | null => {
  const { lower } = useService();
  const found = useEarlierFile();
  const [isAsking, setAsking] = useState(false);
  if (found === null) return null;
  return (
    <SettingsGroup title="Önceki dosya">
      <SettingsRow
        label="Saklanan kayıtlar"
        hint={bothText(found, lower("workOrder"))}
      >
        <Button
          type="button"
          variant={UIVariant.SECONDARY}
          onClick={() => setAsking(true)}
        >
          Önceki kayıtlara geç
        </Button>
      </SettingsRow>
      {isAsking ? (
        <OpenEarlierDialog found={found} onClose={() => setAsking(false)} />
      ) : null}
    </SettingsGroup>
  );
};

export type { EarlierFile };
export { bothText, EarlierRecordsSettings, OpenEarlierDialog, useEarlierFile };
