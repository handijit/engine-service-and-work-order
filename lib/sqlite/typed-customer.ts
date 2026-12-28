import type { ServiceRefusalCode } from "@handijitcom/engine-service-and-work-order";
import { serviceError } from "@handijitcom/engine-service-and-work-order";
import { formatPhone, normalizePhone } from "@handijitcom/tr";
import { z } from "zod";

import type { ModuleOps } from "./operation";
import type { ServiceWorld } from "./world";

/** Another module's channel: its row, value or list, its refusal thrown as it was. */
type Call = <T>(channel: string, input?: unknown) => T;

const callOf =
  (ops: ModuleOps): Call =>
  <T>(channel: string, input?: unknown): T => {
    const answer = (
      ops[channel] as (input?: unknown) => Record<string, unknown>
    )(input);
    if (answer.ok === false)
      throw serviceError(
        answer.code as ServiceRefusalCode,
        answer.message as string,
        {
          fields: answer.fields as { field: string; message: string }[],
          details: answer.details as never,
        }
      );
    // A list answers its page as it is.
    if (answer.ok === undefined) return answer as T;
    return ("row" in answer ? answer.row : answer.value) as T;
  };

/** The customer as typed at the counter or on the phone; `account` once one on record is taken. */
const TYPED_CUSTOMER = z.object({
  account: z.string().min(1).optional(),
  name: z.string().trim().max(200).default(""),
  phone: z.string().trim().default(""),
});
type TypedCustomer = {
  readonly account?: string | undefined;
  readonly name: string;
  readonly phone: string;
};

/** Whether the person typed is the one on record: answered yes, or no. */
const SAME = "same_customer";
const NEW = "new_customer";
const isNewCustomer = (accept: readonly string[]): boolean =>
  accept.includes(NEW);

type Known = {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly phone: string | null;
  readonly reasons: readonly string[];
};

/**
 * The customer on record a typed name and phone mean, or null for a new one. The same name with the
 * same phone is that customer, and so is a phone typed alone. Another's phone, or a name on record
 * whose phone is not known on one side, is asked about ("Aynı kişi mi?"): nothing typed is dropped
 * and no customer is opened twice without a word.
 */
const knownCustomer = (
  world: ServiceWorld,
  call: Call,
  { account, name, phone }: TypedCustomer,
  accept: readonly string[]
): string | null => {
  if (account !== undefined) return account;
  if (phone !== "" && normalizePhone(phone) === undefined)
    throw serviceError("INVALID", world.texts.phoneUnreadable, {
      fields: [{ field: "phone", message: world.texts.phoneUnreadable }],
      details: { reason: "phoneUnreadable" },
    });
  if (name === "" && phone === "") return null;
  const found = call<readonly Known[]>("party.duplicates.find", {
    ...(name === "" ? {} : { name }),
    ...(phone === "" ? {} : { phone }),
  });
  const has = (row: Known, reason: string): boolean =>
    row.reasons.includes(reason);
  const same = found.find(
    (row) => has(row, "phone") && (name === "" || has(row, "name"))
  );
  if (same !== undefined) return same.id;
  const doubted =
    found.find((row) => has(row, "phone")) ??
    found.find(
      (row) => has(row, "name") && (phone === "" || row.phone === null)
    );
  if (doubted === undefined || isNewCustomer(accept)) return null;
  if (!accept.includes(SAME))
    throw serviceError(
      "INVALID",
      (has(doubted, "phone")
        ? world.texts.phoneOfAnother
        : world.texts.nameOnRecord
      )
        .replace("{name}", doubted.name)
        .replace(
          "{phone}",
          doubted.phone === null ? "" : ` (${formatPhone(doubted.phone)})`
        ),
      {
        details: {
          reason: "sameCustomer",
          accept: SAME,
          refuse: NEW,
          customer: doubted.id,
        },
      }
    );
  // The phone the card lacked is the one just typed.
  if (phone !== "" && doubted.phone === null)
    call("party.account:save", {
      id: doubted.id,
      version: doubted.version,
      phone,
    });
  return doubted.id;
};

/** The customer typed: the one on record, else a new one. */
const typedCustomer = (
  world: ServiceWorld,
  call: Call,
  typed: TypedCustomer,
  accept: readonly string[]
): string =>
  knownCustomer(world, call, typed, accept) ??
  call<{ id: string }>("party.account:save", {
    name: typed.name === "" ? typed.phone : typed.name,
    kind: "individual",
    ...(typed.phone === "" ? {} : { phone: typed.phone }),
  }).id;

export type { Call, TypedCustomer };
export { callOf, isNewCustomer, knownCustomer, TYPED_CUSTOMER, typedCustomer };
