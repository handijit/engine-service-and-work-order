import { serviceErrorFrom } from "@handijitcom/data";
import type { ServiceBridge } from "@handijitcom/engine-service-and-work-order/react";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";

/** What the page printed and saved through main (the printer and the PDF are main's). */
type Printed = { output: string; record: string; html: string };

/**
 * A page's bridge over a test world, as main answers it: `service:invoke` reaches the data
 * process (a record list's refusal comes back thrown, an operation's as its answer), a print
 * renders the document there and keeps it, a PDF is saved under the given name; the shell's
 * layout is the given one and the trial counts nothing.
 */
const worldBridge = (
  world: TestWorld,
  { pdf = "kasa.pdf", layout = null }: { pdf?: string; layout?: unknown } = {}
): ServiceBridge & { readonly printed: Printed[] } => {
  const printed: Printed[] = [];
  return {
    printed,
    invoke: async (channel, input) => {
      if (channel === "service:invoke") {
        const { channel: op, input: given } = input as {
          channel: string;
          input?: unknown;
        };
        const answer = world.reply(op, given);
        if (!answer.ok)
          throw serviceErrorFrom({
            name: "ServiceError",
            code: "FAULT",
            fields: [],
            details: {},
            ...answer.error,
          } as never);
        return answer.result;
      }
      if (channel === "service:layout") return layout;
      if (channel === "service:trial") return [];
      const item = input as { output: string; record: string };
      if (channel === "outputs:print") {
        const { html } = world.call<{ value: { html: string } }>(
          "outputs.render",
          input
        ).value;
        printed.push({ ...item, html });
        return { printed: true, error: null };
      }
      return { fileName: pdf, error: null };
    },
  };
};

export { worldBridge };
