import { useCallback, useRef, useState } from "react";

/**
 * The searched choice's list (ui's `Combobox` with `onSearch`): only the last text's answer is kept,
 * however the answers arrive, and `isLoading` is on from the text to its answer, so Enter waits for
 * it and takes no row of the list before. `keep` gets null when the search failed.
 */
const useSearch = <Answer>(): {
  readonly isLoading: boolean;
  readonly run: (
    asked: Promise<Answer>,
    keep: (answer: Answer | null) => void
  ) => void;
} => {
  const last = useRef(0);
  const [isLoading, setLoading] = useState(false);
  const run = useCallback(
    (asked: Promise<Answer>, keep: (answer: Answer | null) => void): void => {
      last.current += 1;
      const turn = last.current;
      const end = (answer: Answer | null): void => {
        if (turn !== last.current) return;
        keep(answer);
        setLoading(false);
      };
      setLoading(true);
      asked.then(end, () => end(null));
    },
    []
  );
  return { isLoading, run };
};

export { useSearch };
