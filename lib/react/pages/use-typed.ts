import { useState } from "react";

type Typed<Value> = {
  readonly value: Value;
  readonly isDirty: boolean;
  readonly change: (value: Value) => void;
  /** The field is left: what was typed is saved. */
  readonly leave: () => void;
  /** Chosen at once (a list): saved as it is picked. */
  readonly pick: (value: Value) => void;
  /** Its field's error, when the last save was refused. */
  readonly field: { readonly error?: string };
};

/** A field that saves itself when it is left: what is typed, until the job says it. */
const useTyped = <Value>(
  saved: Value,
  save: (value: Value) => Promise<string | null>
): Typed<Value> => {
  const [typed, setTyped] = useState<{ readonly value: Value } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const commit = async (value: Value): Promise<void> => {
    if (Object.is(value, saved)) {
      setTyped(null);
      return;
    }
    const problem = await save(value);
    setError(problem);
    // What was typed since stays.
    if (problem === null)
      setTyped((now) => (now !== null && now.value !== value ? now : null));
  };
  return {
    value: typed === null ? saved : typed.value,
    isDirty: typed !== null,
    change: (value: Value): void => {
      setTyped({ value });
      setError(null);
    },
    leave: (): void => {
      if (typed !== null) void commit(typed.value);
    },
    pick: (value: Value): void => {
      setTyped({ value });
      void commit(value);
    },
    field: error === null ? {} : { error },
  };
};

export type { Typed };
export { useTyped };
