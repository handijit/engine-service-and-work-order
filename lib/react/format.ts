import { formatMoney, messageOf } from "@handijitcom/app-kit";
import type { Kurus } from "@handijitcom/decimal";

/**
 * An amount in kuruş as the screens write it, one way everywhere (app-kit's `formatMoney`, the
 * printed documents' "1.234,56 TL"; audit N24).
 */
const money = (kurus: number): string => formatMoney(kurus as Kurus);

/** A screen's notice: what the work tells, or a refusal's sentence. */
const teller =
  (setNotice: (text: string) => void) =>
  (work: Promise<string>): void => {
    void work.then(setNotice, (error: unknown) => setNotice(messageOf(error)));
  };

export { money, teller };
