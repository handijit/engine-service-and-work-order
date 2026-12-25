import { vi } from "vitest";

/**
 * The company's day begins at 21:00 UTC: just past it and just before it, on a computer that keeps
 * the company's time and on one that does not. A screen that took its day from the computer would
 * be a day off in one of them.
 */
const CLOCKS = ["UTC", "Europe/Istanbul"].flatMap((zone) =>
  (
    [
      ["00:30", "2026-12-26T00:30:00+03:00"],
      ["23:30", "2026-12-26T23:30:00+03:00"],
    ] as const
  ).map(([time, at]) => ({ zone, time, at }))
);

/** The company's day at every one of `CLOCKS`. */
const COMPANY_DAY = "2026-12-26";

/**
 * Stops the clock at a moment, on a computer of a time zone; the timers go on. Put back by
 * `releaseClock`. By default the day has begun for the company and not for the computer. A test whose answer hangs on the day never reads the real clock.
 */
const setClock = (
  { zone, at }: { zone: string; at: string } = {
    zone: "UTC",
    at: `${COMPANY_DAY}T00:30:00+03:00`,
  }
): void => {
  vi.stubEnv("TZ", zone);
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(at) });
};
const releaseClock = (): void => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
};

export { CLOCKS, COMPANY_DAY, releaseClock, setClock };
