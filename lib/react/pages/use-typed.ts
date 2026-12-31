import type { FocusEvent } from "react";
import { useState } from "react";

type Typed<Value> = {
  readonly value: Value;
  readonly isDirty: boolean;
  readonly change: (value: Value) => void;
  /** The field is left: what was typed is saved, unless it is no number the field takes ("-100"). */
  readonly leave: (
    event: FocusEvent<HTMLInputElement | HTMLTextAreaElement>
  ) => void;
  /** The field is left and says its own problem: what it holds is saved. */
  readonly settle: () => void;
  /** Chosen at once (a list): saved as it is picked. */
  readonly pick: (value: Value) => void;
  /** What was typed is taken back: the field says what is saved. */
  readonly drop: () => void;
  /** Its field's error, when the last save was refused. */
  readonly field: { readonly error?: string };
};

/** Said of a text its field could not read. */
const UNREADABLE = "Geçerli bir sayı yazın.";

/**
 * A field that saves itself when it is left: what is typed, until the job says it. `name` is what an
 * amount below zero is refused by ("İşçilik eksi olamaz.").
 */
const useTyped = <Value>(
  saved: Value,
  save: (value: Value) => Promise<string | null>,
  name?: string,
  isSame: (a: Value, b: Value) => boolean = Object.is
): Typed<Value> => {
  const [typed, setTyped] = useState<{ readonly value: Value } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const commit = async (value: Value): Promise<void> => {
    if (isSame(value, saved)) {
      setTyped(null);
      return;
    }
    const problem = await save(value);
    setError(problem);
    // What was typed since stays.
    if (problem === null)
      setTyped((now) =>
        now !== null && !isSame(now.value, value) ? now : null
      );
  };
  return {
    value: typed === null ? saved : typed.value,
    isDirty: typed !== null,
    change: (value: Value): void => {
      setTyped({ value });
      setError(null);
    },
    leave: ({ currentTarget }): void => {
      const now = typed === null ? saved : typed.value;
      const text = currentTarget.value.trim();
      // Nothing read out of a field that is not empty: saving it would take the old value off.
      if ((now === null || now === "") && text !== "")
        setError(
          name !== undefined && /^[-−]/.test(text)
            ? `${name} eksi olamaz.`
            : UNREADABLE
        );
      else if (typed === null) setError(null);
      else void commit(typed.value);
    },
    settle: (): void => {
      if (typed !== null) void commit(typed.value);
    },
    pick: (value: Value): void => {
      setTyped({ value });
      void commit(value);
    },
    drop: (): void => {
      setTyped(null);
      setError(null);
    },
    field: error === null ? {} : { error },
  };
};

export type { Typed };
export { useTyped };
