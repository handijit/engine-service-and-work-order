import { messageOf } from "@handijitcom/app-kit";
/** An amount in kuruş as Turkish lira ("1.234,56 ₺"). */
const money = (kurus: number): string =>
  new Intl.NumberFormat("tr-TR", { style: "currency", currency: "TRY" }).format(
    kurus / 100
  );

/** A screen's notice: what the work tells, or a refusal's sentence. */
const teller =
  (setNotice: (text: string) => void) =>
  (work: Promise<string>): void => {
    void work.then(setNotice, (error: unknown) => setNotice(messageOf(error)));
  };

export { money, teller };
