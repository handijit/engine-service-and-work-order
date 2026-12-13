import type { RecordInvoke } from "@handijitcom/app-kit/records";

/** Main's channels as a page calls them (`window.desktop.invoke[channel](input)`). */
type ServiceBridge = {
  readonly invoke: (channel: string, input?: unknown) => Promise<unknown>;
};

/** The bridge of a page over `window.desktop` (`exposeServiceBridge` of `/preload`). */
const desktopBridge = (desktop: {
  readonly invoke: Readonly<
    Record<string, (input?: unknown) => Promise<unknown>>
  >;
}): ServiceBridge => ({
  invoke: (channel, input) =>
    (desktop.invoke[channel] as (input?: unknown) => Promise<unknown>)(input),
});

/** The data process's operations through main (`service:invoke`), as a record screen calls them. */
const operationInvoke =
  (bridge: ServiceBridge): RecordInvoke =>
  (channel, input) =>
    bridge.invoke("service:invoke", { channel, input });

/** An operation's value, or its refusal's sentence thrown. */
const valueOf = async <T>(answer: Promise<unknown>): Promise<T> => {
  const reply = (await answer) as { ok: boolean; value?: T; message?: string };
  if (!reply.ok) throw new Error(reply.message);
  return reply.value as T;
};

/**
 * A record list's rows: `<record>:list` answers its page as it is (`{ rows, total }`, no `ok`),
 * a refusal `{ ok: false, … }`, whose sentence is thrown.
 */
const rowsOf = async <T>(answer: Promise<unknown>): Promise<T[]> => {
  const reply = (await answer) as {
    ok?: boolean;
    rows?: T[];
    message?: string;
  };
  if (reply.ok === false) throw new Error(reply.message);
  return reply.rows as T[];
};

/** A record's row (`<record>:get`, `:save` answer `{ ok: true, row }`), or its refusal thrown. */
const recordOf = async <T>(answer: Promise<unknown>): Promise<T> => {
  const reply = (await answer) as { ok: boolean; row?: T; message?: string };
  if (!reply.ok) throw new Error(reply.message);
  return reply.row as T;
};

export type { ServiceBridge };
export { desktopBridge, operationInvoke, recordOf, rowsOf, valueOf };
