import { Alert } from "@handijitcom/ui";
import type { ReactElement } from "react";

/** A screen's notice: what the work told (info) or a refusal's sentence (danger). */
type Notice = { readonly text: string; readonly tone: "info" | "danger" };

/**
 * Runs a screen's work and tells its end: the sentence it returns as information, a refusal's
 * sentence (the data process's own words) as a danger.
 */
const reporter =
  (setNotice: (notice: Notice) => void) =>
  (work: Promise<string>): void => {
    void work.then(
      (text) => setNotice({ text, tone: "info" }),
      (error: Error) => setNotice({ text: error.message, tone: "danger" })
    );
  };

/** The notice under a screen's form, or nothing. */
const NoticeAlert = ({
  notice,
  testId,
}: {
  readonly notice: Notice | null;
  readonly testId: string;
}): ReactElement | null =>
  notice === null ? null : (
    <Alert tone={notice.tone} testId={testId}>
      {notice.text}
    </Alert>
  );

export type { Notice };
export { NoticeAlert, reporter };
