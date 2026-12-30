import { WriteFormDialog } from "@handijitcom/app-kit/react";
import { Checkbox, FormGrid, FormGridItem, toast } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { sayError, useService } from "../kit";
import type { OutputItem } from "../kit";
import { fieldsOf, SetCells, setProblem, tireOf } from "./set-fields";
import type { SetFields } from "./set-fields";
import { setText } from "./storage-kit";
import type { StoredItem } from "./storage-kit";
import { useMoneyNow } from "./storage-money";

/** The season of the set taken off when this one goes on. */
const otherSeason = (season: string | null): string =>
  season === "summer"
    ? "winter"
    : season === "winter"
      ? "summer"
      : "all_season";

/**
 * Sezon değişimi, one window: the kept set goes on the car, the one taken off takes its bin, the
 * fee and what is paid are written, and one "Teslim et" does it all.
 */
const SeasonChangeDialog = ({
  item,
  owed,
  onClose,
  onDone,
}: {
  readonly item: StoredItem;
  readonly owed: number;
  readonly onClose: () => void;
  /** The set taken in, or null when the customer took it along. */
  readonly onDone: (received: string | null) => void;
}): ReactElement => {
  const { ask, printAll } = useService();
  const [blank] = useState<SetFields>(() => ({
    ...fieldsOf(),
    // The other season's tyres are most often of the same size.
    marking: item.size ?? "",
    season: otherSeason(item.season),
    pieces: String(item.pieces),
  }));
  const [fields, setFields] = useState<SetFields>(blank);
  const [isTakenAlong, setTakenAlong] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [isAsked, setAsked] = useState(false);
  const [isSaving, setSaving] = useState(false);
  const money = useMoneyNow({ label: "Sezon değişimi ücreti", owed });
  const submit = async (): Promise<void> => {
    setAsked(true);
    const problem = isTakenAlong ? null : setProblem(fields);
    const isPaid = money.check();
    if (problem !== null || !isPaid) {
      setMessage(problem?.text ?? null);
      return;
    }
    setMessage(null);
    setSaving(true);
    try {
      const done = await ask<{
        received: { id: string; label: string; bin: string | null } | null;
        prints: readonly OutputItem[];
      }>("safekeeping.season.change", {
        item: item.id,
        incoming: isTakenAlong
          ? null
          : { tire: tireOf(fields), pieces: Number(fields.pieces) },
        fee: money.fee,
        ...(money.payment === null ? {} : { payment: money.payment }),
      });
      if (done !== undefined) {
        toast.success(
          done.received === null
            ? `${item.label} takıldı.`
            : `${item.label} takıldı; sökülen takım ${done.received.label} ${
                done.received.bin === null
                  ? "kaydedildi, boş göz yok."
                  : `${done.received.bin} gözüne kondu.`
              }`
        );
        await printAll(done.prints);
        onDone(done.received?.id ?? null);
        return;
      }
    } catch (cause) {
      setError(cause);
      setMessage(sayError(cause));
    }
    setSaving(false);
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={`Sezon değişimi · ${item.objectCode || item.account}`}
      description={`Takılacak: ${item.label} · ${setText(item)}${
        item.bin === null ? "" : ` · Göz ${item.bin}`
      }`}
      submitLabel="Teslim et"
      onSubmit={submit}
      isSubmitting={isSaving}
      isDirty={fields !== blank || isTakenAlong || money.isTouched}
      error={message}
      testId="season-dialog"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Checkbox
            label="Müşteri sökülen takımı yanında götürüyor"
            checked={isTakenAlong}
            onChange={(event) => setTakenAlong(event.target.checked)}
          />
        </FormGridItem>
        {isTakenAlong ? null : (
          <>
            <FormGridItem span={12}>
              <strong>
                {item.bin === null
                  ? "Sökülen takım"
                  : `Sökülen takım (${item.bin} gözüne girer)`}
              </strong>
            </FormGridItem>
            <SetCells
              fields={fields}
              onChange={setFields}
              error={error}
              isAsked={isAsked}
            />
          </>
        )}
        {money.fields}
      </FormGrid>
    </WriteFormDialog>
  );
};

export { SeasonChangeDialog };
