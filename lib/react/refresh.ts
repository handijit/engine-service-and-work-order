import { useCallback, useMemo, useRef } from "react";

/**
 * A record screen told that its rows changed (app-kit's `RecordScreen` `subscribe`): a screen's
 * own work (a scan, a placement) calls `changed` and the list reads its rows again, keeping its
 * search, its filters and the open record.
 */
const useRowsChanged = (): {
  readonly subscribe: (listener: () => void) => () => void;
  readonly changed: () => void;
} => {
  const listeners = useRef(new Set<() => void>());
  const subscribe = useCallback((listener: () => void) => {
    listeners.current.add(listener);
    return () => {
      listeners.current.delete(listener);
    };
  }, []);
  const changed = useCallback(() => {
    for (const listener of listeners.current) listener();
  }, []);
  return useMemo(() => ({ subscribe, changed }), [subscribe, changed]);
};

export { useRowsChanged };
