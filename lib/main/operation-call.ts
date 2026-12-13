import type { JsonValue } from "@handijitcom/data";
import { EngineError } from "@handijitcom/engine-kit";

/**
 * One of the data process's operations as main calls it: a hand-written operation's value, a
 * record channel's answer as it is (`{ ok: true, row }`, a list's page); a refusal thrown as the
 * engine's error (its code, fields and details kept).
 */
type OperationCall = <T = unknown>(
  channel: string,
  input?: unknown
) => Promise<T>;

type Answer = {
  readonly ok?: boolean;
  readonly value?: unknown;
  readonly code?: string;
  readonly message?: string;
  readonly fields?: readonly { field: string; message: string }[];
  readonly details?: Readonly<Record<string, JsonValue>>;
};

/** An operation call over a data client's `request` (main's `program.data`). */
const operationCall =
  (
    request: (message: {
      type: "op";
      channel: string;
      input?: unknown;
    }) => Promise<unknown>
  ): OperationCall =>
  async <T>(channel: string, input?: unknown): Promise<T> => {
    const answer = (await request({ type: "op", channel, input })) as Answer;
    if (answer.ok === false)
      throw new EngineError<string>(
        answer.message ?? channel,
        answer.code ?? "INVALID",
        { fields: [...(answer.fields ?? [])], details: answer.details ?? {} }
      );
    return (
      answer.ok === true && "value" in answer ? answer.value : answer
    ) as T;
  };

export type { OperationCall };
export { operationCall };
