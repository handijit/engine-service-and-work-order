import type { DuplicateCandidate } from "@handijitcom/app-kit/react";
import {
  DuplicateNotice,
  useNavigation,
  useShellNavigate,
  WriteFormDialog,
} from "@handijitcom/app-kit/react";
import { useTakenBack } from "@handijitcom/app-kit/program-react";
import {
  ConfirmDialog,
  formatPhone,
  FormGrid,
  FormGridItem,
  toast,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useEffect, useState } from "react";

import { sayError, useLoad, useService } from "../kit";
import type { ServiceRoute } from "../routes";
import { CustomerField } from "./customer-field";

/** A customer that may be the same one (`party.duplicates.find`), the strongest sign first. */
type Duplicate = {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly phone: string | null;
};

type Query = {
  readonly name?: string;
  readonly phone?: string;
  readonly taxNumber?: string;
  readonly exclude?: string;
};

/** The found customers as app-kit's notice lists them. */
const candidatesOf = (
  rows: readonly Duplicate[]
): readonly DuplicateCandidate[] =>
  rows.map(({ id, name, phone }) => ({
    id,
    label: name,
    ...(phone === null ? {} : { detail: formatPhone(phone) }),
  }));

/** The customers already kept with the name or the phone being typed (Kabul's new owner). */
const useDuplicates = (
  name: string,
  phone: string,
  isOn: boolean
): readonly Duplicate[] => {
  const { call } = useService();
  const [found, setFound] = useState<{
    readonly asked: string;
    readonly rows: readonly Duplicate[];
  }>({ asked: "", rows: [] });
  const query: Query = {
    ...(name.trim().length < 3 ? {} : { name: name.trim() }),
    ...(phone.trim() === "" ? {} : { phone: phone.trim() }),
  };
  const asked =
    isOn && Object.keys(query).length > 0 ? JSON.stringify(query) : "";
  useEffect(() => {
    if (asked === "") return;
    let isCurrent = true;
    const timer = setTimeout(() => {
      call<readonly Duplicate[]>(
        "party.duplicates.find",
        JSON.parse(asked)
      ).then(
        (rows) => {
          if (isCurrent) setFound({ asked, rows });
        },
        // Only the hint is missing.
        () => undefined
      );
    }, 300);
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [call, asked]);
  // What was found for something typed before is not said of this.
  return asked !== "" && found.asked === asked ? found.rows : [];
};

/** Says that a customer just saved looks like another one, with the way to it. */
const useDuplicateWarning = () => {
  const { call } = useService();
  // The notice outlives its screen: its tab may be closed by then.
  const navigate = useShellNavigate<ServiceRoute>();
  return (row: Readonly<Record<string, unknown>>): void => {
    const text = (field: string): string | undefined =>
      typeof row[field] === "string" ? row[field] : undefined;
    const [name, phone, taxNumber] = ["name", "phone", "tax_number"].map(text);
    const query: Query = {
      ...(name === undefined ? {} : { name }),
      ...(phone === undefined ? {} : { phone }),
      ...(taxNumber === undefined ? {} : { taxNumber }),
      exclude: String(row["id"]),
    };
    void call<readonly Duplicate[]>("party.duplicates.find", query).then(
      ([first]) => {
        if (first !== undefined)
          toast.warning(`Benzer bir müşteri var: ${first.name}`, {
            description:
              "Aynı kişiyse Diğer işlemler'den iki kaydı birleştirin.",
            action: {
              label: "Kaydı aç",
              onClick: () => navigate({ view: "customer", id: first.id }),
            },
          });
      },
      // The card is saved; only the hint is missing.
      () => undefined
    );
  };
};

/** Each merge's message by the card that went: it closes once that merge is taken back, wherever from. */
const offered = new Map<string, number>();

/** Takes a merge back: the card that went opens again with everything that was its own. */
const useUnmerge = (onDone: () => void): ((merge: string) => Promise<void>) => {
  const { call } = useService();
  const takenBack = useTakenBack();
  return async (merge) => {
    try {
      const { name } = await call<{ name: string }>(
        "party.duplicates.unmerge",
        { merge }
      );
      const message = offered.get(merge);
      if (message !== undefined) toast.dismiss(message);
      offered.delete(merge);
      toast.success(`Birleştirme geri alındı, ${name} yeniden açıldı.`);
      onDone();
      takenBack();
    } catch (cause) {
      toast.error(sayError(cause));
    }
  };
};

/** "Birleştirmeyi geri al" of a customer's Diğer işlemler, there while another card is merged into it. */
const useMergeBack = (
  account: string,
  round: number,
  onDone: () => void
): {
  readonly actions: readonly {
    readonly id: string;
    readonly label: string;
    readonly isWrite: boolean;
    readonly onSelect: () => void;
  }[];
  readonly dialog: ReactElement | null;
} => {
  const { call, lower } = useService();
  const unmerge = useUnmerge(onDone);
  const [isAsked, setAsked] = useState(false);
  const { data: merged } = useLoad(
    () =>
      call<{ readonly id: string; readonly name: string } | null>(
        "party.duplicates.merged",
        { account }
      ),
    [account, round]
  );
  if (merged === null) return { actions: [], dialog: null };
  return {
    actions: [
      {
        id: "unmerge",
        label: "Birleştirmeyi geri al",
        isWrite: true,
        onSelect: () => setAsked(true),
      },
    ],
    dialog: (
      <ConfirmDialog
        isOpen={isAsked}
        title="Birleştirme geri alınsın mı?"
        description={`${merged.name} yeniden açılır; kendi ${lower("object")} kayıtları, işleri, faturaları, ödemeleri ve borcu ona döner.`}
        confirmLabel="Birleştirmeyi geri al"
        onClose={() => setAsked(false)}
        onConfirm={async () => {
          await unmerge(merged.id);
          setAsked(false);
        }}
      />
    ),
  };
};

/** Birleştir: the other card's vehicles, jobs, debt and payments come to this one. */
const MergeDialog = ({
  keep,
  onClose,
  onMerged,
}: {
  readonly keep: {
    readonly id: string;
    readonly name: string;
    readonly phone: string | null;
    readonly tax_number?: string | null;
  };
  readonly onClose: () => void;
  readonly onMerged: () => void;
}): ReactElement => {
  const { call } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const unmerge = useUnmerge(onMerged);
  const [other, setOther] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const found = useLoad(
    () =>
      call<readonly Duplicate[]>("party.duplicates.find", {
        name: keep.name,
        ...(keep.phone === null ? {} : { phone: keep.phone }),
        ...(typeof keep.tax_number === "string"
          ? { taxNumber: keep.tax_number }
          : {}),
        exclude: keep.id,
      }),
    [keep.id]
  );
  const rows = found.data ?? [];
  const submit = async (): Promise<void> => {
    if (other === null) return;
    setSaving(true);
    try {
      const gone = await call<{ version: number; contact_id: string }>(
        "party.account:get",
        other
      );
      await call("party.duplicates.merge", {
        keep: keep.id,
        merge: other,
        version: gone.version,
      });
      offered.set(
        gone.contact_id,
        toast.success("İki müşteri birleştirildi.", {
          action: {
            label: "Geri al",
            onClick: () => void unmerge(gone.contact_id),
          },
        })
      );
      onMerged();
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={`${keep.name} ile birleştir`}
      description="Seçilen müşterinin kayıtları, işleri, borcu ve ödemeleri bu müşteriye geçer; o kayıt kalkar. Yanlış müşteriyi seçtiyseniz, bu müşteriye yeni bir işlem yazılana kadar “Birleştirmeyi geri al” ile dönersiniz."
      submitLabel="Birleştir"
      onSubmit={submit}
      isSubmitting={isSaving}
      isSubmitDisabled={other === null}
      submitDisabledReason="Birleştirilecek müşteriyi seçin."
      error={error}
      reads={[found]}
      size="standard"
      testId="merge-dialog"
    >
      <FormGrid>
        {rows.length === 0 ? null : (
          <FormGridItem span={12}>
            <DuplicateNotice
              title="Aynı kişi olabilecek müşteriler"
              candidates={candidatesOf(rows)}
              onOpen={(id) => {
                onClose();
                navigation.navigate({ view: "customer", id });
              }}
              onUse={setOther}
            />
          </FormGridItem>
        )}
        <FormGridItem span={12}>
          <CustomerField
            label="Birleştirilecek müşteri"
            value={other}
            selectedName={rows.find(({ id }) => id === other)?.name}
            onChange={setOther}
            exclude={keep.id}
          />
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

export {
  candidatesOf,
  MergeDialog,
  useDuplicates,
  useDuplicateWarning,
  useMergeBack,
};
