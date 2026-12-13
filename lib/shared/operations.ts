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

/** A collection's key (section 5.2: payments, deposits, the cash session). */
const COLLECT = "service.billing.collect";

/**
 * The hand-written operations built so far (section 5.2), by channel name. The channel name is
 * the operation's name. Main's own channels (the backup, the Excel file, the layout, printing,
 * a PDF, attaching files) are the `/main` entry's contract: `outputs.print` and `outputs.merge`
 * are main's `outputs:print` and `outputs:merge` over `outputs.render` and `outputs.merge` here,
 * `attachments.add` is main's `attachments:add`, `parts.purchaseOrder.print` is main's
 * `outputs:pdf` and `outputs:excel` of the `purchase-order` output. The add-ons list is
 * `@handijitcom/subscription`'s channels. The scan inbox and the vehicle stock come with M3 and
 * wave 2, the external service with wave 2. `messaging.send` and `messaging.outbox.*` answer
 * `NOT_ENTITLED` without the message add-on.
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
    "workorder.transition": op("workorder", "write"),
    "workorder.line.list": op("workorder", "read"),
    "workorder.line.add": op("workorder", "write"),
    "workorder.line.update": op("workorder", "write"),
    "workorder.line.remove": op("workorder", "write"),
    "workorder.line.setApproval": op("workorder", "write"),
    "workorder.line.defer": op("workorder", "write"),
    "workorder.deferred.list": op("workorder", "read"),
    "workorder.deferred.move": op("workorder", "write"),
    "workorder.deferred.abandon": op("workorder", "write"),
    "workorder.repeat.find": op("workorder", "read"),
    "workorder.repeat.link": op("workorder", "write"),
    "workorder.returnJob.confirm": op("workorder", "write"),
    "workorder.freeRevisit.create": op("workorder", "write"),
    "workorder.coverage.save": op("workorder", "write"),
    "workorder.timeline": op("workorder", "read"),
    "workorder.profitability": op("workorder", "read"),
    "parts.toOrder.list": op("parts", "read"),
    "parts.toOrder.retry": op("parts", "write"),
    "parts.purchaseOrder.draft": op("parts", "write"),
    "parts.purchaseOrder.issue": op("parts", "write"),
    "parts.wait.update": op("parts", "write"),
    "parts.receive": op("parts", "write"),
    "parts.serial.assign": op("parts", "write"),
    "parts.supplierReturn": op("parts", "write"),
    "parts.supplierReturn.list": op("parts", "read"),
    "parts.countVariance.usage": op("parts", "read"),
    "billing.invoice.fromWorkOrder": op("billing", "write"),
    "billing.invoice.periodic": op("billing", "write"),
    "billing.invoice.issue": op("billing", "write", "service.billing.issue"),
    "billing.payment.collect": op("billing", "write", COLLECT),
    "billing.deposit.take": op("billing", "write", COLLECT),
    "billing.deposit.apply": op("billing", "write", COLLECT),
    "billing.deposit.list": op("billing", "read"),
    "billing.cashSession.open": op("billing", "write", COLLECT),
    "billing.cashSession.current": op("billing", "read"),
    "billing.cashSession.close": op("billing", "write", COLLECT),
    "billing.dayEnd": op("billing", "read"),
    "messaging.compose": op("messaging", "read"),
    "messaging.send": op("messaging", "write", "service.messaging.send"),
    "messaging.outbox.list": op("messaging", "read"),
    "messaging.outbox.cancel": op(
      "messaging",
      "write",
      "service.messaging.send"
    ),
    "messaging.task.create": op("messaging", "write"),
    "messaging.task.complete": op("messaging", "write"),
    "outputs.render": op("outputs", "read"),
    "outputs.merge": op("outputs", "read"),
    "outputs.excel": op("outputs", "read"),
    "outputs.template.save": op("outputs", "write", "service.outputs.design"),
    "transfer.export.tables": op("transfer", "read"),
    "transfer.import.kinds": op("transfer", "read"),
    "transfer.integrity": op("transfer", "read", "service.transfer.backup"),
    "sample.status": op("sample", "read"),
    "sample.load": op("sample", "write"),
    "sample.clear": op("sample", "write"),
    "shell.search": op("shell", "read"),
    "shell.company.get": op("shell", "read"),
    "shell.company.save": op("shell", "write", "service.core.settings.write"),
    "shell.company.logo.get": op("shell", "read"),
    "shell.company.logo.save": op(
      "shell",
      "write",
      "service.core.settings.write"
    ),
  });

/**
 * The channels between main and the data process only, never a page's: domain-attachment's
 * records channel, which main's attachment service calls, and the company set-up of a new file.
 */
const SERVICE_INTERNAL_CHANNELS: readonly string[] = Object.freeze([
  "attachment-records",
  "shell.company.ensure",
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
