import { useLanding, useNavigation, Wizard } from "@handijitcom/app-kit/react";
import { intakeOf } from "@handijitcom/engine-service-and-work-order";
import {
  Alert,
  Field,
  FormGrid,
  FormGridItem,
  ReadOnlyValue,
  Combobox,
  toast,
} from "@handijitcom/ui";
import type { ReactElement, ReactNode } from "react";
import { useEffect, useState } from "react";

import { sayError, useLoad, useService } from "../kit";
import type { Page } from "../kit";
import type { ServiceRoute } from "../routes";
import { IntakeCells } from "./intake-cells";
import { useIntakeObject } from "./intake-object";
import { usePastDays } from "../past-days";
import { useIntakePhotos } from "./intake-photos";
import { fieldsOf, setCells, setProblem, tireOf } from "./storage-item";
import type { SetFields } from "./storage-item";
import { setText } from "./storage-kit";
import type { StoredItem } from "./storage-kit";

/** The sets a found vehicle already keeps, said under its plate. */
const KeptNotice = ({ object }: { readonly object: string }): ReactNode => {
  const { call } = useService();
  const kept = useLoad(
    () => call<Page<StoredItem>>("safekeeping.view.list", { object }),
    [object]
  );
  const rows = kept.data?.rows ?? [];
  return rows.length === 0 ? null : (
    <div className="hd-service-wide">
      <Alert tone="info">
        {`Rafta bu aracın ${rows.length === 1 ? "takımı" : `${String(rows.length)} takımı`} var: ${rows
          .map(
            (item) =>
              `${item.label} · ${setText(item)}${item.bin === null ? "" : ` · Göz ${item.bin}`}`
          )
          .join("; ")}`}
      </Alert>
    </div>
  );
};

/**
 * Takım kabul (Wizard, two steps; ux/service-and-work-order.md 1.1): on one screen the vehicle and
 * its owner (found by the plate or registered on the spot; the sets it already keeps are said), the
 * set (its size with its load index, brand, season, count, DOT week, tread, rims) and its photos;
 * then the bin (the first free one suggested) and its label: "Takımı rafa koy" places it and prints
 * the label. No work order is opened; the set's page opens.
 */
const TyreIntakeWizard = ({
  code: initialCode,
}: {
  readonly code?: string;
}): ReactElement => {
  const { call, term, profile, print } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const land = useLanding<ServiceRoute>();
  const intake = intakeOf(profile);
  const [blank] = useState<SetFields>(() => fieldsOf());
  const [fields, setFields] = useState<SetFields>(blank);
  // The set's fields as last written: a later change is asked about before it is left behind.
  const [kept, setKept] = useState<SetFields | null>(null);
  const [received, setReceived] = useState<{
    readonly id: string;
    readonly label: string;
  } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const past = usePastDays({
    label: "Kabul tarihi",
    isReadOnly: received !== null,
    error,
  });
  const [bins, setBins] = useState<readonly { id: string; code: string }[]>([]);
  const [bin, setBin] = useState<string | null>(null);
  const photos = useIntakePhotos("safekeeping.item", "tyre-photos");
  const { isTouched, cells, notices, resolve } = useIntakeObject(
    intake,
    initialCode,
    {
      isLocked: received !== null,
      notice: (found) => <KeptNotice object={found.object.id} />,
    }
  );
  /** The set taken in the first time, its columns changed on a later pass; then its photos. */
  const receive = async (): Promise<string | null> => {
    const problem = past.problem ?? setProblem(fields);
    if (problem !== null) return problem;
    const tire = tireOf(fields);
    try {
      if (received === null) {
        const found = await resolve();
        if (typeof found === "string") return found;
        const owner = found.object.owner;
        if (owner === null)
          return `${term("object")} kaydının sahibi yok; önce müşterisini seçin.`;
        const taken = await call<{ id: string; label: string }>(
          "safekeeping.item.receive",
          {
            account: owner,
            object: found.object.id,
            type: "tire_set",
            pieces: Number(fields.pieces),
            description: [tire.size, tire.brand].filter(Boolean).join(" "),
            tire,
            ...past.days,
          }
        );
        setReceived(taken);
        setKept(fields);
        return await photos.save(taken.id);
      }
      const current = await call<{ version: number }>(
        "safekeeping.item:get",
        received.id
      );
      await call("safekeeping.item:save", {
        id: received.id,
        version: current.version,
        pieces: Number(fields.pieces),
        size: tire.size,
        brand: tire.brand,
        season: tire.season,
        week_code: tire.weekCode,
        tread_depth: tire.treadDepth,
        with_rim: tire.withRim,
        load_index: tire.loadIndex,
      });
      setKept(fields);
      return await photos.save(received.id);
    } catch (cause) {
      setError(cause);
      return sayError(cause);
    }
  };

  // The bins free for the set, its own suggestion first, once it is taken in.
  const receivedId = received?.id ?? null;
  useEffect(() => {
    if (receivedId === null) return;
    void call<{ id: string; code: string }[]>("safekeeping.bins.free", {
      item: receivedId,
    }).then(
      (free) => {
        setBins(free);
        setBin(free[0]?.id ?? null);
      },
      () => setBins([])
    );
  }, [call, receivedId]);

  const place = async (): Promise<void> => {
    if (received === null) return;
    if (bin === null) {
      toast.error(
        bins.length === 0
          ? "Boş göz yok. Raf düzeni sekmesinden yeni blok ekleyin; takım rafa konmadan kaydedildi."
          : "Bir göz seçin."
      );
      return;
    }
    try {
      const placed = await call<{ bin: string }>("safekeeping.move", {
        item: received.id,
        bin,
      });
      toast.success(`${received.label} ${placed.bin} gözüne kondu.`);
      await print({
        output: "label",
        record: received.id,
        params: { kind: "item" },
      });
      land({ view: "storage-item", id: received.id }, "replace");
    } catch (cause) {
      toast.error(sayError(cause));
    }
  };

  return (
    <Wizard
      title={intake.title}
      finishLabel={intake.finishLabel}
      // After the set is taken in only what is not written yet is left to lose.
      isDirty={
        photos.isUnsaved ||
        (received === null
          ? isTouched || past.isTouched || fields !== blank
          : fields !== kept)
      }
      onFinish={place}
      onCancel={() =>
        received === null
          ? navigation.back()
          : navigation.replace({ view: "storage-item", id: received.id })
      }
      canJump={received === null}
      testId="tyre-intake"
      steps={[
        {
          id: "intake",
          label: intake.title,
          nextLabel: "Kabul et",
          isWrite: true,
          validate: receive,
          render: () => (
            <div className="hd-service-fields">
              <IntakeCells
                cells={[
                  ...cells,
                  ...setCells({ fields, onChange: setFields, error }),
                ]}
              />
              {notices}
              {past.fields}
              {photos.zone}
            </div>
          ),
        },
        {
          id: "bin",
          label: "Göz ve etiket",
          description:
            "Program ilk uygun boş gözü önerir; başka göz seçebilirsiniz. Etiket rafa koyunca yazdırılır.",
          render: () => (
            <FormGrid>
              <FormGridItem span={6}>
                <ReadOnlyValue label="Etiket" value={received?.label ?? "–"} />
              </FormGridItem>
              <FormGridItem span={6}>
                <Field label="Göz" isRequired>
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
                        placeholder:
                          bins.length === 0 ? "Boş göz yok" : "Seçin",
                        searchPlaceholder: "Göz kodunu yazın ya da okutun",
                        emptyMessage: "Bu kodla boş göz yok.",
                        clearLabel: "Seçimi kaldır",
                      }}
                    />
                  )}
                </Field>
              </FormGridItem>
              <FormGridItem span={12}>
                <ReadOnlyValue
                  label={term("custody")}
                  value={setText({
                    size: tireOf(fields).size,
                    brand: fields.brand.trim() || null,
                    season: fields.season,
                    description: "",
                  } as StoredItem)}
                />
              </FormGridItem>
            </FormGrid>
          ),
        },
      ]}
    />
  );
};

export { TyreIntakeWizard };
