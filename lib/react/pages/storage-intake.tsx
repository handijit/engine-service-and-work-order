import {
  useLanding,
  useNavigation,
  NewRecordPage,
} from "@handijitcom/app-kit/react";
import { intakeOf } from "@handijitcom/engine-service-and-work-order";
import { Alert, Field, Combobox, toast } from "@handijitcom/ui";
import type { ReactElement, ReactNode } from "react";
import { useRef, useState } from "react";

import { fieldError, sayError, useLoad, useService } from "../kit";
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
 * Takım kabul (one screen; ux/service-and-work-order.md 1.1): the vehicle and
 * its owner (found by the plate or registered on the spot; the sets it already keeps are said), the
 * set (its size with its load index, brand, season, count, DOT week, tread, rims), its bin (the first
 * free one suggested) and its photos: "Takımı rafa koy" takes it in on its bin in one write and prints
 * the label; with no bin free it is kept off the shelves. No work order is opened; the set's page opens.
 */
const TyreIntakeWizard = ({
  code: initialCode,
  object: initialObject,
}: {
  readonly code?: string;
  readonly object?: string;
}): ReactElement => {
  const { ask, call, term, profile, print } = useService();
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
  // The finish runs right after the write, before the page is drawn with it.
  const written = useRef<{ id: string; label: string } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [isAsked, setAsked] = useState(false);
  const past = usePastDays({
    label: "Kabul tarihi",
    isReadOnly: received !== null,
    error,
  });
  const [picked, setPicked] = useState<{ readonly bin: string | null }>();
  const free = useLoad(
    () => call<{ id: string; code: string }[]>("safekeeping.bins.free", {}),
    []
  );
  const bins = free.data ?? [];
  // The first free bin in pick order, until another is chosen.
  const bin = picked === undefined ? (bins[0]?.id ?? null) : picked.bin;
  const photos = useIntakePhotos("safekeeping.item", "tyre-photos");
  const { isTouched, cells, notices, reads, resolve, refuse } = useIntakeObject(
    intake,
    { code: initialCode, object: initialObject },
    {
      isLocked: received !== null,
      notice: (found) => (
        // Its own for each vehicle: the last one's sets are never said of this one.
        <KeptNotice key={found.object.id} object={found.object.id} />
      ),
    }
  );
  /** The set taken in the first time, its columns changed on a later pass; then its photos. */
  const receive = async (): Promise<string | null> => {
    setAsked(true);
    const problem = past.problem ?? setProblem(fields)?.text ?? null;
    if (problem !== null) return problem;
    const tire = tireOf(fields);
    try {
      if (received === null) {
        const found = await resolve();
        if (typeof found === "string") return found;
        const owner = "card" in found ? undefined : found.found.object.owner;
        if (owner === null)
          return `${term("object")} kaydının sahibi yok; önce müşterisini seçin.`;
        const taken = await ask<{ id: string; label: string }>(
          "safekeeping.item.receive",
          {
            ...("card" in found
              ? { card: found.card }
              : { account: owner, object: found.object }),
            type: "tire_set",
            pieces: Number(fields.pieces),
            description: [tire.size, tire.brand].filter(Boolean).join(" "),
            tire,
            ...(bin === null ? {} : { bin }),
            ...past.days,
          }
        );
        if (taken === undefined)
          return "Kaydedilmedi. Düzeltip yeniden deneyin.";
        setReceived(taken);
        written.current = taken;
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
      refuse(cause);
      return sayError(cause);
    }
  };

  const done = async (): Promise<void> => {
    const set = written.current as { id: string; label: string };
    const code = bins.find((each) => each.id === bin)?.code;
    toast.success(
      code === undefined
        ? `${set.label} kaydedildi; boş göz olmadığından rafa konmadı.`
        : `${set.label} ${code} gözüne kondu.`
    );
    await print({
      output: "label",
      record: set.id,
      params: { kind: "item" },
    });
    land({ view: "storage-item", id: set.id }, "replace");
  };

  return (
    <NewRecordPage
      title={intake.title}
      saveLabel={intake.finishLabel}
      validate={receive}
      // After the set is taken in only what is not written yet is left to lose.
      isDirty={
        photos.isUnsaved ||
        (received === null
          ? isTouched || past.isTouched || fields !== blank
          : fields !== kept)
      }
      onSave={done}
      onCancel={() =>
        received === null
          ? navigation.back()
          : navigation.replace({ view: "storage-item", id: received.id })
      }
      // Unread, the set would be kept off the shelves as if no bin were free.
      reads={[free, ...reads]}
      testId="tyre-intake"
      more={past.fields}
      hasMoreProblem={
        past.problem !== null || fieldError(error, "receivedOn") !== undefined
      }
    >
      <div className="hd-service-fields">
        <IntakeCells
          cells={[
            ...cells,
            ...setCells({ fields, onChange: setFields, error, isAsked }),
            {
              key: "bin",
              node: (
                <Field
                  label="Göz"
                  {...(free.data?.length === 0
                    ? {
                        hint: "Boş göz yok: takım rafa konmadan kaydedilir.",
                      }
                    : {})}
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
                      onChange={(id) => setPicked({ bin: id })}
                      isDisabled={received !== null}
                      labels={{
                        placeholder:
                          free.data?.length === 0 ? "Boş göz yok" : "Seçin",
                        searchPlaceholder: "Göz kodunu yazın ya da okutun",
                        emptyMessage: "Bu kodla boş göz yok.",
                        clearLabel: "Seçimi kaldır",
                      }}
                    />
                  )}
                </Field>
              ),
            },
          ]}
        />
        {notices}
        {photos.zone}
      </div>
    </NewRecordPage>
  );
};

export { TyreIntakeWizard };
