import { defineChannelRules, read, write } from "@handijitcom/access";
import type { ChannelRules } from "@handijitcom/access";
import { COMPANY_CHANNELS, recordChannelRules } from "@handijitcom/engine-kit";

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
 * `attachments.add` is main's `attachments:files`, `parts.purchaseOrder.print` is main's
 * `outputs:pdf` and `outputs:excel` of the `purchase-order` output, `outputs.label.print` is main's `outputs:print` of the
 * `label` output. The scan inbox (main's watched folder) is not built yet;
 * the vehicle stock and the external service come with wave 2. `safekeeping.ready` marks an item
 * ready to be taken (the uncollected list's start); `parts.purchaseOrder.lines` reads a purchase order's lines with what came of each for its goods receipt; `workorder.head` reads the work order editor's head (the customer, the object, its vehicle, its last meter reading).
 *
 * `recall.list` is the record's list (`recall.recall:list`, its filters the reason and the status);
 * `recall.callList.print` is main's `outputs:print` of the `call-list` output (the rows to call);
 * `commission.statement.print` is main's `outputs:print` of `commission-statement`, whose data
 * `commission.statement` also gives the screen; `commission.period.list` lists the periods;
 * `commission.month` reads a month's period and each person's prim with its work orders (Personel's
 * "Ayın primini hesapla"), computed without writing until its approval. `messaging.trigger` is inner work: a work
 * order's event runs it in its write.
 *
 * Personel (the staff ledger of domain-employee): `personnel.summary` is the list's month,
 * `personnel.person`, `.ledger` and `.commission` a person's page; `personnel.staff.create` adds a
 * card with its salary and its usta; the payments and the business's expenses go out of the till
 * (Nakit) or the bank (Havale) as a treasury movement kept on the entry, which
 * `personnel.entry.remove` reverses. `personnel.statement.print` is main's `outputs:print` of the
 * `staff-statement` output. `billing.movements` lists the till's and the bank's movements.
 *
 * The customer account (ORTAK §17): `billing.account.state` is a customer's Güncel borç (the cari
 * kart, the work order's side card), `billing.statement` the Hesap tab (the `account-statement`
 * output prints it and writes its Excel), `billing.debtors` Müşteriler > Borçlular and
 * `billing.receivables` Bugün's "Borçlu müşteriler". A work order's debt is set again inside
 * its own writes; a deposit closes the oldest debt.
 *
 * The part page and the proforma (ux/oto-servis.md 1.2 and 1.3): `parts.part.view` is a
 * part's card and stock (on hand, reserved, on order, available, per shelf), `parts.part.movements`
 * its movements with their documents, `parts.part.settings` its shelf, critical level and
 * supplier, `parts.stock.enter` a stock entry onto its shelf, `parts.stock.count` the quantity counted
 * on it (`parts.stock.takeBack` and `.note` its movement), and `parts.label.render` its part
 * or shelf label (`@handijitcom/barcode`'s documents, printed through app-kit's document channel).
 * `billing.proforma.fromWorkOrder` makes a work order's proforma (no debt) for the `proforma`
 * output, `billing.proforma.list` lists them on its Fatura ve tahsilat tab.
 *
 * The scheduler's jobs (section 5.3) call `recall.scan` and `safekeeping.uncollected.scan` (main's `serviceJobs`).
 *
 * The Reports screen (section 6.5) reads `dashboard.report.list`, `.get` and `.page`; each
 * report also asks its own module's read key. A report's printout and its Excel or CSV file are
 * main's `outputs:print`, `outputs:pdf` and `outputs:excel` of the `report` output (the report's
 * id as the record, the screen's request and columns as the params).
 */
const SERVICE_OPERATIONS: Readonly<Record<string, ServiceOperationSpec>> =
  Object.freeze({
    "core.settings.get": op("core", "read"),
    "core.settings.save": op("core", "write", "service.core.settings.write"),
    "core.document.choices": op("core", "read"),
    "core.document.choices.save": op(
      "core",
      "write",
      "service.core.settings.write"
    ),
    // A file an earlier program put beside the open one: what each has, and opening it instead.
    "core.earlierFile": op("core", "read"),
    "core.earlierFile.open": op("core", "write", "service.core.settings.write"),
    "core.terms.get": op("core", "read"),
    // Deleting a customer or a vehicle with everything of theirs (ORTAK §7).
    "records.removal.read": op("party", "read"),
    "records.removal.run": op("party", "write"),
    "party.caller.lookup": op("party", "read"),
    // Two cards of one customer: the ones that look alike, the merge, the last
    // card merged into one, and taking that merge back.
    // Müşteriler with what each owes, last came for and paid.
    "party.accounts.view": op("party", "read"),
    // "Borç yaz": a debt written by hand, corrected and taken back.
    "party.charge": op("party", "write", COLLECT),
    "party.charge.get": op("party", "read"),
    "party.charge.change": op("party", "write", COLLECT),
    "party.charge.reverse": op("party", "write", COLLECT),
    "party.duplicates.find": op("party", "read"),
    "party.duplicates.merge": op("party", "write"),
    "party.duplicates.merged": op("party", "read"),
    "party.duplicates.unmerge": op("party", "write"),
    "attachments.compare": op("attachments", "read"),
    "catalog.faultCode.lookup": op("catalog", "read"),
    "catalog.faultCode.search": op("catalog", "read"),
    "asset.object.lookup": op("asset", "read"),
    "asset.device.types": op("asset", "read"),
    "asset.device.get": op("asset", "read"),
    "asset.device.save": op("asset", "write"),
    "asset.device.plans.ensure": op("asset", "write"),
    "asset.device.plan.start": op("asset", "write"),
    "asset.meter.post": op("asset", "write"),
    "asset.plan.suggest": op("asset", "read"),
    "vehicle.validate": op("vehicle", "read"),
    "forms.template.publish": op("forms", "write", "service.forms.publish"),
    "forms.template.fields.save": op("forms", "write"),
    "forms.response.start": op("forms", "write"),
    "forms.response.answer": op("forms", "write"),
    "forms.measurement.templates": op("forms", "read"),
    "forms.measurement.ofWorkOrder": op("forms", "read"),
    "forms.measurement.ofObject": op("forms", "read"),
    "forms.measurement.save": op("forms", "write"),
    "forms.limits.save": op("forms", "write", "service.forms.publish"),
    "workorder.transition": op("workorder", "write"),
    "workorder.head": op("workorder", "read"),
    "workorder.type.defaults": op("workorder", "read"),
    "workorder.type.usual": op("workorder", "read"),
    "workorder.fault.get": op("workorder", "read"),
    "workorder.fault.set": op("workorder", "write"),
    "workorder.line.list": op("workorder", "read"),
    "workorder.line.add": op("workorder", "write"),
    "workorder.line.update": op("workorder", "write"),
    "workorder.line.remove": op("workorder", "write"),
    "workorder.labour.save": op("workorder", "write"),
    "workorder.labour.names": op("workorder", "read"),
    "workorder.partsWaiting.set": op("workorder", "write"),
    "workorder.delivery": op("workorder", "read"),
    "workorder.deliver": op("workorder", "write"),
    "workorder.repeat.link": op("workorder", "write"),
    "workorder.returnJob.confirm": op("workorder", "write"),
    "workorder.freeRevisit.create": op("workorder", "write"),
    "workorder.fields.get": op("workorder", "read"),
    "workorder.fields.save": op("workorder", "write"),
    "workorder.timeline": op("workorder", "read"),
    "workorder.history": op("workorder", "read"),
    "workorder.change": op("workorder", "write"),
    "workorder.money": op("workorder", "read"),
    "workorder.refund": op("workorder", "write"),
    "workorder.invoice.renew": op("workorder", "write"),
    "workorder.view.list": op("workorder", "read"),
    "workorder.view.counts": op("workorder", "read"),
    "workorder.view.totals": op("workorder", "read"),
    "workorder.view.objects": op("workorder", "read"),
    "workorder.view.customers": op("workorder", "read"),
    "workorder.view.known": op("workorder", "read"),
    "workorder.view.collectionTotals": op("workorder", "read"),
    "workorder.view.collections": op("workorder", "read"),
    "workorder.view.stockMovements": op("workorder", "read"),
    "parts.toOrder.list": op("parts", "read"),
    "parts.purchaseOrder.draft": op("parts", "write"),
    "parts.purchaseOrder.lines": op("parts", "read"),
    "parts.purchaseOrder.issue": op("parts", "write"),
    "parts.receive": op("parts", "write"),
    "parts.receiveUnordered": op("parts", "write"),
    "parts.serial.assign": op("parts", "write"),
    "parts.supplierReturn": op("parts", "write"),
    // Tedarikçiler: what is owed to each, "Ödedim", goods written by hand.
    "parts.supplier.list": op("parts", "read"),
    "parts.supplier.view": op("parts", "read"),
    "parts.supplier.open": op("parts", "write"),
    "parts.supplier.pay": op("parts", "write", COLLECT),
    "parts.supplier.payment.takeBack": op("parts", "write", COLLECT),
    "parts.supplier.bought": op("parts", "write", COLLECT),
    "parts.supplier.bought.takeBack": op("parts", "write", COLLECT),
    "parts.part.view": op("parts", "read"),
    "parts.part.movements": op("parts", "read"),
    "parts.part.settings": op("parts", "write"),
    "parts.stock.enter": op("parts", "write"),
    "parts.stock.count": op("parts", "write"),
    "parts.stock.takeBack": op("parts", "write"),
    "parts.stock.note": op("parts", "write"),
    "parts.label.render": op("parts", "read"),
    // ux/oto-servis.md 1.11: the works done often, with their prices and parts.
    "catalog.service.list": op("catalog", "read"),
    "catalog.service.figures": op("catalog", "read"),
    "catalog.service.get": op("catalog", "read"),
    "catalog.service.save": op("catalog", "write"),
    "catalog.service.remove": op("catalog", "write"),
    "workorder.line.addService": op("workorder", "write"),
    "workorder.serviceHours": op("workorder", "read"),
    "billing.unpaid": op("billing", "read"),
    "billing.unpaidTotals": op("billing", "read"),
    "billing.invoiceTotals": op("billing", "read"),
    "billing.invoice.fromWorkOrder": op("billing", "write"),
    "billing.proforma.fromWorkOrder": op("billing", "write"),
    "billing.proforma.list": op("billing", "read"),
    "billing.invoice.issue": op("billing", "write", "service.billing.issue"),
    // ORTAK §13: the invoice page's e-Belge part, main's `outputs:e-invoice` file, and the
    // e-document recorded on an issued invoice (whoever issues invoices records it).
    "billing.invoice.eInvoice.check": op("billing", "read"),
    "billing.invoice.eInvoice": op("billing", "read"),
    "billing.invoice.eArchive.portal": op("billing", "read"),
    "billing.invoice.eDocument": op(
      "billing",
      "write",
      "service.billing.issue"
    ),
    "billing.invoice.payers": op("billing", "read"),
    "billing.invoice.lines": op("billing", "read"),
    "billing.invoice.untaxed": op("billing", "read"),
    "billing.invoice.issueWorkOrder": op(
      "billing",
      "write",
      "service.billing.issue"
    ),
    "billing.invoice.cancel": op("billing", "write", "service.billing.issue"),
    "billing.payment.collect": op("billing", "write", COLLECT),
    "billing.payment.cancel": op("billing", "write", COLLECT),
    "billing.deposit.take": op("billing", "write", COLLECT),
    "billing.cashSession.open": op("billing", "write", COLLECT),
    "billing.cashSession.current": op("billing", "read"),
    "billing.cashSession.close": op("billing", "write", COLLECT),
    "billing.cashSession.closed": op("billing", "read"),
    "billing.cashSession.reopen": op("billing", "write", COLLECT),
    "billing.cash.balances": op("billing", "read"),
    "billing.cash.record": op("billing", "write", COLLECT),
    "billing.cash.takeBack": op("billing", "write", COLLECT),
    "billing.account.state": op("billing", "read"),
    "billing.statement": op("billing", "read"),
    "billing.debtors": op("billing", "read"),
    "billing.receivables": op("billing", "read"),
    "messaging.compose": op("messaging", "read"),
    "messaging.recipient": op("messaging", "read"),
    "messaging.task.create": op("messaging", "write"),
    "messaging.task.complete": op("messaging", "write"),
    "staff.availability.markAbsent": op("staff", "write"),
    "planning.board": op("planning", "read"),
    "planning.appointments": op("planning", "read"),
    "planning.appointment.write": op("planning", "write"),
    "planning.appointment.move": op("planning", "write"),
    "planning.appointment.cancel": op("planning", "write"),
    "planning.assign": op("planning", "write"),
    "planning.suggestResource": op("planning", "read"),
    "planning.reschedule.suggest": op("planning", "read"),
    "safekeeping.item.receive": op("safekeeping", "write"),
    "safekeeping.place": op("safekeeping", "write"),
    "safekeeping.release": op("safekeeping", "write"),
    "safekeeping.handOver": op("safekeeping", "write"),
    "safekeeping.handOver.undo": op("safekeeping", "write"),
    "safekeeping.item.assign": op("safekeeping", "write"),
    "safekeeping.item.discard": op("safekeeping", "write"),
    "safekeeping.fee.set": op("safekeeping", "write"),
    "safekeeping.swap": op("safekeeping", "write"),
    "safekeeping.season.change": op("safekeeping", "write"),
    "safekeeping.ready": op("safekeeping", "write"),
    "safekeeping.uncollected.list": op("safekeeping", "read"),
    "safekeeping.uncollected.scan": op("safekeeping", "write"),
    "safekeeping.notice.record": op("safekeeping", "write"),
    "safekeeping.occupancy": op("safekeeping", "read"),
    "safekeeping.bin.save": op("safekeeping", "write"),
    // The request module (section 5.2 request): Çağrılar, the call dialog and the call's page.
    "request.create": op("request", "write"),
    "request.queue": op("request", "read"),
    "request.refresh": op("request", "write"),
    "request.get": op("request", "read"),
    "request.triage": op("request", "read"),
    "request.priority.explain": op("request", "read"),
    "request.priority.override": op("request", "write"),
    "request.edit": op("request", "write"),
    "request.reopen": op("request", "write"),
    "request.callback.add": op("request", "write"),
    "request.awaitAppointment": op("request", "write"),
    "request.markLost": op("request", "write"),
    "request.convert": op("request", "write"),
    // ux/service-and-work-order.md 1.1, Lastik deposu: the kept sets with their owner, vehicle
    // and bin, one set's page, Bugün's figures, the rack layout, a move and the free bins.
    "safekeeping.view.list": op("safekeeping", "read"),
    "safekeeping.view.get": op("safekeeping", "read"),
    "safekeeping.view.today": op("safekeeping", "read"),
    "safekeeping.layout": op("safekeeping", "read"),
    "safekeeping.layout.addBlock": op("safekeeping", "write"),
    "safekeeping.layout.removeBlock": op("safekeeping", "write"),
    "safekeeping.move": op("safekeeping", "write"),
    "safekeeping.bins.free": op("safekeeping", "read"),
    // External service (section 5.2 workorder, S37): Dış servise gönder, its return, Gönderimler.
    "workorder.external.list": op("workorder", "read"),
    "workorder.external.send": op("workorder", "write"),
    "workorder.external.return": op("workorder", "write"),
    "workorder.external.receivePackage": op("workorder", "write"),
    // Warranty (section 5.2 warranty): the suggestion, Garantili, Marka hakedişi.
    "warranty.suggest": op("warranty", "read"),
    "warranty.coverage.set": op("warranty", "write"),
    "warranty.brandClaim.list": op("warranty", "read"),
    "warranty.brandClaim.reported": op("warranty", "write"),
    // The field module (section 5.2 field): Gün planı, the field return, the papers of the road.
    "field.day": op("field", "read"),
    "field.return.save": op("field", "write"),
    "field.papers": op("field", "read"),
    // The sales module (section 5.2 sales; S09, S19): quotes, their options and revisions.
    "sales.quote.list": op("sales", "read"),
    "sales.quote.counts": op("sales", "read"),
    "sales.quote.get": op("sales", "read"),
    "sales.quote.reasons": op("sales", "read"),
    "sales.quote.compare": op("sales", "read"),
    "sales.quote.create": op("sales", "write"),
    "sales.quote.save": op("sales", "write"),
    "sales.quote.line.save": op("sales", "write"),
    "sales.quote.line.remove": op("sales", "write"),
    "sales.quote.option.add": op("sales", "write"),
    "sales.quote.option.rename": op("sales", "write"),
    "sales.quote.option.remove": op("sales", "write"),
    "sales.quote.option.discussed": op("sales", "write"),
    "sales.quote.give": op("sales", "write"),
    "sales.quote.decide": op("sales", "write"),
    "sales.quote.revise": op("sales", "write"),
    "sales.quote.accept": op("sales", "write"),
    "request.quote": op("request", "write"),
    // Çağrılar › Kurallar (the request module's rules).
    "request.rule.list": op("request", "read"),
    "request.rule.save": op("request", "write", "service.core.settings.write"),
    // Bugün of a call-led program: the new, the urgent and the calls to ring back.
    "request.today": op("request", "read"),

    // The works an earlier version deferred, in a program without the reminders' module.
    "workorder.deferred.list": op("workorder", "read"),
    "workorder.deferred.answer": op("workorder", "write"),
    "recall.scan": op("recall", "write"),
    "recall.markInvited": op("recall", "write"),
    "recall.markBooked": op("recall", "write"),
    "recall.markListed": op("recall", "write"),
    "recall.dismiss": op("recall", "write"),
    "recall.season.slot": op("recall", "read"),
    // ux/oto-servis.md 1.8: Bakımı gelenler, the vehicle's maintenance interval and card.
    "maintenance.plans.ensure": op("recall", "write"),
    "maintenance.due": op("recall", "read"),
    "maintenance.called": op("recall", "write"),
    "maintenance.dismiss": op("recall", "write"),
    "maintenance.postpone": op("recall", "write"),
    "maintenance.booked": op("recall", "write"),
    "maintenance.interval.get": op("recall", "read"),
    "maintenance.interval.save": op("recall", "write"),
    "maintenance.card.render": op("recall", "read"),
    "commission.period.list": op("commission", "read"),
    "commission.period.compute": op("commission", "write"),
    "commission.period.approve": op(
      "commission",
      "write",
      "service.commission.approve"
    ),
    "commission.period.reopen": op(
      "commission",
      "write",
      "service.commission.approve"
    ),
    "commission.statement": op("commission", "read"),
    "commission.month": op("commission", "read"),
    "personnel.summary": op("personnel", "read"),
    "personnel.person": op("personnel", "read"),
    "personnel.ledger": op("personnel", "read"),
    "personnel.commission": op("personnel", "read"),
    "personnel.staff.create": op("personnel", "write"),
    "personnel.pay.set": op("personnel", "write"),
    "personnel.payment.record": op("personnel", "write"),
    "personnel.expense.record": op("personnel", "write"),
    "personnel.adjust": op("personnel", "write"),
    "personnel.entry.remove": op("personnel", "write"),
    "billing.movements": op("billing", "read"),
    "billing.movementTotals": op("billing", "read"),
    "contract.list": op("contract", "read"),
    "contract.counts": op("contract", "read"),
    "contract.get": op("contract", "read"),
    "contract.save": op("contract", "write"),
    "contract.activate": op("contract", "write"),
    "contract.scope.add": op("contract", "write"),
    "contract.scope.remove": op("contract", "write"),
    "contract.renew": op("contract", "write"),
    "contract.terminate": op("contract", "write"),
    "contract.markLost": op("contract", "write"),
    "contract.remove": op("contract", "write"),
    "contract.visits.generate": op("contract", "write"),
    "contract.renewal.scan": op("contract", "write"),
    "contract.accrual.preview": op("contract", "read"),
    "contract.accrual.remove": op("contract", "write", "service.billing.write"),
    "contract.accrual.run": op("contract", "write", "service.billing.write"),
    "dashboard.tiles": op("dashboard", "read"),
    "dashboard.report.list": op("dashboard", "read"),
    "dashboard.report.get": op("dashboard", "read"),
    "dashboard.report.page": op("dashboard", "read"),
    "warranty.supportPeriod.check": op("warranty", "read"),
    "warranty.returnJob.set": op("warranty", "write"),
    "warranty.supportPeriod.list": op("warranty", "read"),
    "intake.start": op("intake", "read"),
    "intake.finish": op("intake", "write"),
    "outputs.render": op("outputs", "read"),
    "outputs.merge": op("outputs", "read"),
    // Whoever may print a document keeps what they printed.
    "outputs.keep": op("outputs", "write", "service.outputs.read"),
    "outputs.slips": op("outputs", "read"),
    "outputs.excel": op("outputs", "read"),
    "transfer.export.tables": op("transfer", "read"),
    "transfer.import.kinds": op("transfer", "read"),
    "transfer.integrity": op("transfer", "read", "service.transfer.backup"),
    "sample.status": op("sample", "read"),
    "sample.load": op("sample", "write"),
    "sample.clear": op("sample", "write"),
    "shell.search": op("shell", "read"),
    "shell.firstRun": op("shell", "read"),
    "shell.firstRun.done": op("shell", "write", "service.core.settings.write"),
    "shell.company.get": op("shell", "read"),
    "shell.company.save": op("shell", "write", "service.core.settings.write"),
    // The company's logo (ORTAK §15), engine-kit's shared channels every program's Ayarlar ›
    // Firma uses (app-kit's `CompanyLogoSettings`); printed only, never on a screen.
    [COMPANY_CHANNELS.logo]: op("shell", "read"),
    [COMPANY_CHANNELS.saveLogo]: op(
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
 * Every page channel that writes (a record's save, removal, restore, bulk action and import, and
 * each operation that writes): main's license guard refuses them in read-only mode (ORTAK section
 * 11) and leaves the others open.
 */
const serviceWriteChannels = (): string[] => [
  ...SERVICE_RECORDS.flatMap((record) =>
    Object.entries(recordChannelRules(record))
      .filter(([, requirement]) => requirement.access === "write")
      .map(([channel]) => channel)
  ),
  ...Object.entries(SERVICE_OPERATIONS)
    .filter(([, spec]) => spec.access === "write")
    .map(([channel]) => channel),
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
  serviceWriteChannels,
};
