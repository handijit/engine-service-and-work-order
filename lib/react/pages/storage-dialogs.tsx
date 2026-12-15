import {
  ChipGroup,
  Field,
  FormDialog,
  FormGrid,
  FormGridItem,
  Input,
  toast,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { sayError, useService } from "../kit";

const SEASONS = [
  { value: "summer", label: "Yaz" },
  { value: "winter", label: "Kış" },
  { value: "all_season", label: "Dört mevsim" },
] as const;

/**
 * Lastik takımı al (FormDialog 640): the set's size, brand, season and count; it is received on
 * the vehicle, put in the first free bin and its label is printed.
 */
const StoreTyresDialog = ({
  object,
  account,
  workOrder,
  onClose,
  onStored,
}: {
  readonly object: string;
  readonly account?: string;
  readonly workOrder?: string;
  readonly onClose: () => void;
  readonly onStored: () => void;
}): ReactElement => {
  const { call, term, printAll } = useService();
  const [size, setSize] = useState("");
  const [brand, setBrand] = useState("");
  const [season, setSeason] = useState<string>("summer");
  const [pieces, setPieces] = useState("4");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const submit = async (): Promise<void> => {
    const count = Number(pieces);
    if (size.trim() === "") {
      setError("Lastik ebadını yazın (ör. 205/55 R16).");
      return;
    }
    if (!Number.isInteger(count) || count < 1 || count > 99) {
      setError("Adedi 1 ile 99 arasında yazın.");
      return;
    }
    setSaving(true);
    try {
      const item = await call<{ id: string; label: string }>(
        "safekeeping.item.receive",
        {
          object,
          ...(account === undefined ? {} : { account }),
          ...(workOrder === undefined ? {} : { workOrder }),
          type: "tire_set",
          pieces: count,
          description: [size.trim(), brand.trim()].filter(Boolean).join(" "),
          tire: {
            size: size.trim(),
            ...(brand.trim() === "" ? {} : { brand: brand.trim() }),
            season,
          },
        }
      );
      const bins = await call<{ id: string; code: string }[]>(
        "safekeeping.position.suggest",
        {
          item: item.id,
          limit: 1,
        }
      );
      const bin = bins[0];
      if (bin !== undefined)
        await call("safekeeping.place", {
          binScan: bin.code,
          labelScan: item.label,
        });
      await printAll(
        [
          { output: "label", record: item.id, params: { kind: "item" } },
          { output: "safekeeping-receipt", record: item.id },
        ],
        "Etiket ve emanet fişi"
      );
      toast.success(
        bin === undefined
          ? `${term("custody")} alındı; boş göz yok, rafa yerleştirmeyi unutmayın.`
          : `${term("custody")} ${bin.code} gözüne kondu, etiket yazıcıya gönderildi.`
      );
      onStored();
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  return (
    <FormDialog
      isOpen
      onClose={onClose}
      title={`${term("custody")} al`}
      submitLabel="Rafa koy"
      onSubmit={submit}
      isSubmitting={isSaving}
      isDirty={size !== "" || brand !== ""}
      error={error}
      size="compact"
      testId="store-dialog"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field label="Ebat" isRequired>
            {(props) => (
              <Input
                {...props}
                placeholder="205/55 R16"
                value={size}
                onChange={(event) => setSize(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label="Marka">
            {(props) => (
              <Input
                {...props}
                value={brand}
                onChange={(event) => setBrand(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label="Sezon">
            {(props) => (
              <ChipGroup<string>
                id={props.id}
                label="Sezon"
                options={SEASONS.map((each) => ({
                  value: each.value,
                  label: each.label,
                }))}
                value={season}
                onChange={(value) => setSeason(value ?? "summer")}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label="Adet">
            {(props) => (
              <Input
                {...props}
                inputMode="numeric"
                value={pieces}
                onChange={(event) => setPieces(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </FormDialog>
  );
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

export { ReleaseDialog, StoreTyresDialog };
