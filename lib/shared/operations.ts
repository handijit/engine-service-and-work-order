import { defineChannelRules, read, write } from "@handijitcom/access";
import type { ChannelRules } from "@handijitcom/access";
import { recordChannelRules } from "@handijitcom/engine-kit";

import { SERVICE_PERMISSIONS } from "./permissions";
import { SERVICE_RECORDS } from "./records";

/** A hand-written operation of the engine (section 5.2): its module and the key it needs. */
type ServiceOperationSpec = {
  readonly module: string;
  readonly access: "read" | "write";
  readonly permission: string;
};

const op = (
  module: string,
  access: "read" | "write",
  permission = `service.${module}.${access}`
): ServiceOperationSpec => ({ module, access, permission });

/**
 * The hand-written operations built so far (section 5.2), by channel name. The channel name is
 * the operation's name. Operations that run in main (`attachments.add`,
 * `attachments.scanInbox`, `core.addons.list`) come with the shell (M1b).
 */
const SERVICE_OPERATIONS: Readonly<Record<string, ServiceOperationSpec>> =
  Object.freeze({
    "core.settings.get": op("core", "read"),
    "core.settings.save": op("core", "write", "service.core.settings.write"),
    "core.trial.usage": op("core", "read"),
    "core.terms.get": op("core", "read"),
    "party.contactPerson.replace": op("party", "write"),
    "party.parentAccount.summary": op("party", "read"),
    "party.duplicates.find": op("party", "read"),
    "party.duplicates.merge": op("party", "write", "service.party.merge"),
    "party.caller.lookup": op("party", "read"),
    "party.interaction.log": op("party", "write"),
    "attachments.list": op("attachments", "read"),
    "attachments.compare": op("attachments", "read"),
    "catalog.faultCode.lookup": op("catalog", "read"),
    "asset.object.lookup": op("asset", "read"),
    "asset.object.history": op("asset", "read"),
    "asset.ownership.transfer": op("asset", "write"),
    "asset.meter.post": op("asset", "write"),
    "asset.meter.void": op("asset", "write"),
    "asset.plan.due": op("asset", "read"),
    "asset.labels.assign": op("asset", "write"),
    "vehicle.validate": op("vehicle", "read"),
    "forms.template.publish": op("forms", "write", "service.forms.publish"),
    "forms.response.start": op("forms", "write"),
    "forms.response.answer": op("forms", "write"),
    "forms.response.previous": op("forms", "read"),
  });

/**
 * The channels between main and the data process only, never a page's: domain-attachment's
 * records channel, which main's attachment service calls.
 */
const SERVICE_INTERNAL_CHANNELS: readonly string[] = Object.freeze([
  "attachment-records",
]);

/** Every channel a page may call: each record's and each hand-written operation's. */
const serviceChannels = (): string[] => [
  ...SERVICE_RECORDS.flatMap((record) =>
    Object.keys(recordChannelRules(record))
  ),
  ...Object.keys(SERVICE_OPERATIONS),
];

/**
 * The access rule of every page channel (`@handijitcom/access`'s `defineChannelRules`), for
 * main's guard: a record's channels as engine-kit declares them, each operation's key.
 */
const serviceChannelRules = (): ChannelRules<string> => {
  const rules: Record<string, ReturnType<typeof read>> = {};
  for (const record of SERVICE_RECORDS)
    for (const [channel, requirement] of Object.entries(
      recordChannelRules(record)
    ))
      rules[channel] =
        requirement.access === "read"
          ? read(...requirement.permissions)
          : write(...requirement.permissions);
  for (const [channel, spec] of Object.entries(SERVICE_OPERATIONS))
    rules[channel] =
      spec.access === "read" ? read(spec.permission) : write(spec.permission);
  return defineChannelRules(SERVICE_PERMISSIONS, rules);
};

export type { ServiceOperationSpec };
export {
  SERVICE_INTERNAL_CHANNELS,
  SERVICE_OPERATIONS,
  serviceChannelRules,
  serviceChannels,
};
