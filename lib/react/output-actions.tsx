import { messageOf } from "@handijitcom/app-kit";
import { ExportActions } from "@handijitcom/ui";
import type { ReactElement } from "react";

import type { ServiceBridge } from "./bridge";

/** A printout main renders (`outputs:print`, `outputs:pdf`, `outputs:excel`). */
type OutputItem = {
  readonly output: string;
  readonly record: string;
  readonly layout?: string;
  readonly params?: Readonly<Record<string, unknown>>;
};

/** How a printout went, in the user's words. */
type OutputNotice = {
  readonly tone: "success" | "danger";
  readonly text: string;
};

type OutputChannel = "outputs:print" | "outputs:pdf" | "outputs:excel";

/**
 * Sends a printout to main and says how it went: printed, the file saved under its name, or the
 * refusal; null for a save dialog the user closed (nothing to say). A failure that is no sentence
 * for the user is said in app-kit's Turkish words (`messageOf`).
 */
const runOutput = async (
  bridge: ServiceBridge,
  channel: OutputChannel,
  item: OutputItem
): Promise<OutputNotice | null> => {
  try {
    const done = (await bridge.invoke(channel, item)) as {
      printed?: boolean;
      fileName?: string | null;
      error: string | null;
    };
    if (done.error !== null) return { tone: "danger", text: done.error };
    if (channel === "outputs:print")
      return { tone: "success", text: "Yazıcıya gönderildi." };
    return done.fileName === null || done.fileName === undefined
      ? null
      : { tone: "success", text: `${done.fileName} kaydedildi.` };
  } catch (error) {
    return { tone: "danger", text: messageOf(error) };
  }
};

/**
 * A record's printout on its own screen (engine document section 6.4, audit N02): "Yazdır" on
 * the default printer, "PDF olarak kaydet" and, for an output with a file, "Excel" (ui's
 * `ExportActions`, each button busy while main works); how it went is handed to the screen.
 */
const OutputActions = ({
  bridge,
  item,
  label,
  hasExcel = false,
  size = "md",
  onNotice,
  testId,
}: {
  readonly bridge: ServiceBridge;
  readonly item: OutputItem;
  /** The group's name ("Fatura çıktısı"). */
  readonly label: string;
  /** The output also gives an Excel file (`SERVICE_OUTPUTS[code].excel`). */
  readonly hasExcel?: boolean;
  /** `sm` in a list of documents, `md` (default) in a panel's foot. */
  readonly size?: "sm" | "md";
  readonly onNotice: (notice: OutputNotice | null) => void;
  readonly testId?: string;
}): ReactElement => {
  const run = (channel: OutputChannel) => () =>
    runOutput(bridge, channel, item).then(onNotice);
  return (
    <ExportActions
      size={size}
      label={label}
      labels={{ print: "Yazdır", pdf: "PDF olarak kaydet", excel: "Excel" }}
      onPrint={run("outputs:print")}
      onPdf={run("outputs:pdf")}
      {...(hasExcel ? { onExcel: run("outputs:excel") } : {})}
      {...(testId === undefined ? {} : { testId })}
    />
  );
};

export type { OutputItem, OutputNotice };
export { OutputActions, runOutput };
