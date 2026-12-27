# @handijitcom/engine-service-and-work-order

The service and work order engine of Han Dijit desktop programs (Han Dijit Oto Servis first):
its modules on [`@handijitcom/engine-kit`](https://github.com/handijit/engine-kit), the `service_`
schema and the migration chain of the domain packages, records, operations and screens. The
binding contract is the engine document (`program-docs/engines/engine-service-and-work-order-doc.md`)
with program-docs `ORTAK.md`; this README says what the package has.

- **Schema.** The `service_` schema is frozen (ORTAK §8): every change is a new migration step.
  The chain (`SERVICE_MIGRATION_CHAIN`) migrates every domain package of the engine document's
  section 3.3, those of the request, field, contract and sales modules included; a package joins
  only forward and only by adding its own tables, and the data host copies an older file first.
- **Modules.** `core`, `party`, `attachments`, `catalog` (with the montaj paketleri: a Hizmet card
  whose price includes its parts, the overage charged), `asset` (with a device program's devices
  and their type's own fields), `vehicle`, `forms` (with the measurement forms and their limits),
  `request` (Çağrılar: the call, its priority, its service slip or quote),
  `workorder` (with the external service: Dış servise gönder, its return, Gönderimler), `parts`,
  `billing`, `messaging` (ready texts, tasks, triggers), `staff`,
  `planning`, `safekeeping`, `recall`, `contract` (Sözleşmeler: the maintenance
  contract, its scope and visits, its fee's monthly accrual), `sales` (Teklifler: a quote's
  options, revisions and decision; an accepted option's work order and deposit), `field` (Gün
  planı: the technicians' days, the field form, the installation report, Saha dönüşü),
  `warranty` (Garantili, Marka hakedişi), `commission` (a rate of a job's labour or an amount a job),
  `personnel`, `dashboard` (with the Reports screen: section 6.5's reports), `intake`, `outputs`,
  `transfer` (backup and restore, Excel export, the records' imports), `sample` (the frame and the
  workshop's set) and the tour, `shell` (the company, the first start, the search), the
  scheduler's jobs, the `/main` entry and the `host/` shell.
- **Screens and main.** The screens are app-kit's page templates under `ProgramFrame` and main is
  app-kit's `startProgram`: the program mounts `ServiceProgram` with its profile
  (`defineServiceProgram`: the menu, the intake's words, the modules it has), its tours point
  at the screens through `tourTargets` (`/react`), spreads
  `serviceProgramOptions` into its `startProgram` call and exposes `exposeServiceProgramBridge()`
  in its preload.
- **Scope.** No feature switches, no menu limit, no lift, no satisfaction call, no complaints
  (ORTAK §8, §14). A profile names its `modules` at build time (`"safekeeping"`, `"commission"`,
  `"personnel"`, `"warranty"`, `"faults"`, `"measurements"`; the screens ask
  `has(module)`; the prim needs Personel); a profile without an intake starts its jobs with a call
  (kombi servis: Yeni çağrı, devices added on their own); the plan
  and the workshop calendar book staff (ustas) only; the work order's "Şikâyet", the customer's
  stated problem, stays. A profile draws its Bugün (`home`: its tiles and its list) and, when
  its intake keeps a tyre set (`intake.receives: "tyre-set"`), its work orders' own intake
  (`workOrderIntake`).
- **A job** (ux/oto-servis.md 1.6). A workshop job is in work from its intake ("Onarımda") and has
  one more step, Teslim et (`workorder.deliver`): in one transaction its parts leave the stock,
  what is paid is collected, the rest goes on credit with its day (`dueOn`), its invoice is
  issued when asked, and it is handed over and closed; one whose kept goods stay closes with the
  last of them handed back. A field job waits for its day ("Açık") and ends the same way ("İşi
  bitir"). "Parça bekliyor" is a mark on the job (`workorder.partsWaiting.set`). Parçalar
  holds its parts, Hizmetler its services, each typed in its cells; under them one labour amount
  for work of no list, one staff member and what was done (`workorder.labour.save`). A picked
  service is a row by its own name and price, its card's words join what was done and its parts are
  rows of Parçalar (`workorder.line.addService`); the staff member and the prim are the services'
  and the labour's together. Prices are kept as they
  are typed; whether the VAT is in them or comes on top is asked once, in Teslim et
  (`vatIncluded`), and the job, its debt and its invoice come to the same kuruş
  (`service_work_order_amount`).
- **An earlier version's file** is brought to today's tables, whichever published version wrote it,
  in one transaction and only after the copy taken before it is read back whole; a failure leaves the
  file as it was and says so. Balances, tills, stock, the months' reports and prims, invoices and
  debts stay to the kuruş; what has no place on a screen any more is in the job's note. A file left
  beside the open one comes back by itself while nobody has written in the open one; else the user is
  asked with what each has (`core.earlierFile`, `core.earlierFile.open`).
- **The tyre hotel** (`safekeeping`, lastik oteli): Takım kabul (a set into a bin, its label
  printed), Lastik deposu (the sets kept, the ones going out today, the racks' occupancy, the
  season's invitations, the uncollected), a set's page with its hand-back by its scanned label,
  the rack layout (Raf düzeni) and the season's rules (Kurallar) as its tabs, the replacement advice (tread, DOT age)
  and report R41. Without the `personnel` module the menu's Personel is the staff's list.
- **Personel** (`personnel`, menu id `staff`) is each person's one account over
  `@handijitcom/domain-employee`'s ledger: the monthly net salary, the approved usta primi, the
  person's own job expenses and signed corrections owed; advances, partial and salary payments
  out of the till (Nakit) or the single "Banka" account (Havale) as domain-treasury movements;
  the business's staff costs beside it. Its screens: the list (`staff`), a person (`person`:
  Hesap, Prim, Bilgiler), Ödeme yap, Masraf ekle, Düzelt, Yeni personel, the month's prim wizard
  (`commission-month`), the statement (`staff-statement`) and the report R40 (Personel
  maliyeti).
- **The customer account** (cari, ORTAK §17). Every customer is a cari, its page the cari kart. A
  work order's parts and labour are its payers' debt on domain-party's
  ledger from the moment they are added, one movement per payer set again with every change
  (`ledger.setSourceDebt`); an invoice is a document of that work and posts nothing
  (domain-commercial-document's `unpostedTypes`). A collection (`billing.payment.collect` from
  the customer, the work order or the invoice; Nakit to the till, Kart to the POS, Havale to the
  one Banka account) closes the oldest debt first, a part as well; the delivery asks for what is
  unpaid ("Şimdi tahsil et" or "Veresiye bırak" with its payment day, `dueOn`); a new customer's
  "Önceki borcu" (`opening_balance`, the import's too) is its devir. The reads:
  `billing.account.state` (Güncel borç, the work in the workshop and the delivered, the payment
  day), `billing.statement` and its `account-statement` printout and Excel, `billing.debtors`
  (Borçlular), `billing.receivables` (Bugün); the invoice, the delivery slip and the work order
  end with "Önceki bakiye + Bu belge = Toplam borcunuz". The screens: Müşteriler > Borçlular, the
  customer's state, Tahsil et and Hesap tab, the work order's customer side card, the delivery's
  check and Bugün's "Ödenmemiş alacaklar".
- **A device program** (telefon tamiri; teknik servis uses the same parts). The profile names the
  intake's own fields (`intake.fields`: a phone's screen lock, kept with the work order in
  `service_work_order_field`, `workorder.fields.get`/`.save`, shown and edited on its Bilgiler),
  Parça ve stok's tabs (`partsTabs`, "Model fiyatları" among them) and the quality classes
  (`qualityClasses`). A device asks no
  meter; its intake label is `@handijitcom/barcode`'s `deviceIntakeLabelDocument`. An object type
  in `asset.imeiTypes` takes an all-digit code only as a valid IMEI (`@handijitcom/tr`'s `isImei`),
  kept as its bare digits. A model price is a Hizmet card with the device model (product code kind
  `model`) and its part's quality class; the work order's Hizmet list offers its model first and its
  labour keeps the class. The classes and their support days are the setting
  `catalog.qualityClasses`; a done line is supported for its part's days, else its class's, from
  the day the work order was handed over (`warranty.supportPeriod.check`, `.list`): the device's
  page and list say so, the delivery slip prints each line's class and days, and a device back
  within its period comes in as the repair's free return ("Garantili dönüş", `intake.finish`'s
  `supportReturn`: domain-work-order's free revisit, a confirmed return job); `intake.workType` is the work type an intake starts with.
- **Words.** A sector that renames the work order gives its cases and its printout's title too
  (`workOrder.gen`, `.dat`, `.abl`, `.document`); the screens, reports, tiles, printouts and texts
  (`{term:key}`, `{lower:key}`) say the sector's words for the work order and the technician. Its
  work under way has its own words: the status (`workOrder.inProgress`, default "Onarımda"; a tyre
  hotel's "Montajda"); a kept item's undo
  steps and sentences say `custody`.
- **The account line** (ORTAK §17) at the end of an invoice, a delivery slip and a work order:
  "Önceki borcunuz + Bu belge − Ödenen = Toplam borcunuz", from the account's rows around the
  document's own debt: the balance before it, what was paid since and its deposits ("Ödenen" only
  when something was), a later document's debt left to its own slip. The engine's templates reach
  the files already installed through doc-template's `install` (a template nobody changed).
- **The part page and the proforma** (ux/oto-servis.md 1.2, 1.3). A part opens its page (`part`:
  its stock state, amber below its critical level; "Stok girişi"; "Parça etiketi yazdır" and "Raf
  etiketi yazdır"; the tabs Özet, Stok, Hareketler) wherever its name is shown: the parts list,
  the stock movements, the work order's lines, the parts to order, a supplier's order
  (`purchase-order`: Özet, Kalemler, Mal kabul) and its receipt. The stock is domain-stock's (a
  shelf is a `stock_location` of the main warehouse; the critical level and the supplier its item
  policy; a receipt goes onto the part's shelf) and the labels are `@handijitcom/barcode`'s
  documents (`partLabelDocument`, `shelfLabelDocument`), filled by `parts.label.render` and
  printed through app-kit's document channel. A work order's "Proforma hazırla" makes
  domain-commercial-document's `proforma` of its parts and labour (`billing.proforma.fromWorkOrder`,
  the `proforma` output); it posts no debt (`unpostedTypes`) and is listed under
  Fatura ve tahsilat in its Bilgiler.
- **The e-invoice file** (ORTAK §13). An issued invoice is numbered the way its customer is: a
  customer marked "e-Fatura mükellefi" from the e-Fatura series (`EFT`, made once beside the
  presets), anyone else from the default series as an e-Arşiv invoice (GİB has the two use
  different prefixes). The invoice page's e-Belge part (`billing.invoice.eInvoice.check`) says
  which it is and what is missing, worded with where to fix it (Ayarlar > Firma, the customer's
  card); "e-Fatura XML olarak kaydet" is main's `outputs:e-invoice`, which saves
  domain-commercial-document's UBL-TR file (`billing.invoice.eInvoice`) for the user's own
  integrator; "e-Belge bilgisi" records the e-document issued for it (`billing.invoice.eDocument`),
  which the invoice list, the printed invoice and the customer's statement name. The customer's
  card keeps its tax office, address with district and province and its e-Fatura mark; Ayarlar >
  Firma the company's district, province, postal code and a sole proprietor's names. GİB's free
  e-Arşiv portal takes no file: an e-Arşiv invoice's e-Belge card has "e-Arşiv portalına aktar",
  the portal's invoice form filled from the invoice in its order (domain-commercial-document's
  `eArchivePortalSheet`, `billing.invoice.eArchive.portal`), each value with its copy button;
  "Numarayı yaz" opens e-Belge bilgisi empty for the number and ETTN the portal gave. Nothing
  connects to GİB or to an integrator.
- **WhatsApp'ı metinle aç** (ORTAK §13: the program sends nothing). Ayarlar > Mesaj metinleri holds
  the ready texts of every program (`MESSAGE_TEXTS`, settings `messaging.text.*`): an
  appointment's confirmation and reminder and a maintenance that is due (with Bakımı gelenler or Hatırlatmalar),
  besides a tyre hotel's season invitation and notice; the engine's words are a device's, a
  vehicle program gives its own. Bakımı gelenler and Hatırlatmalar (a maintenance) carry a message button beside
  the phone, Atölye > Randevular one per appointment, and Sezon daveti's "Davet metni" is the same
  dialog. The marks (`{müşteri}`, `{plaka}` or `{cihaz}`, `{tarih}` …) are filled by
  `fillMessage`; app-kit's `WhatsAppDialog` opens WhatsApp at the customer's mobile phone, or
  copies the text. No payment reminder.

## Entries

| Entry                                        | Runs in          | What                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------------------------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@handijitcom/engine-service-and-work-order` | every process    | Module catalog (`SERVICE_MODULES`, `assertModuleSet`), records (`ACCOUNT`, `WORK_ORDER`, `INVOICE`, …), outputs (`SERVICE_OUTPUTS`), operation names and channel rules, permissions, terms, texts, refusals (`serviceError`)                                                                                                                                                                                                                                                                                |
| `…/sqlite`                                   | the data process | `serveServiceDataProcess` (a program's data entry), `createServiceDataHost` (with the `documentStylesheet` and the sector's `sample` script), `workshopSampleScript` (a sector's sample from its lists; `SERVICE_SAMPLE_SCRIPT` is the engine's own), `SERVICE_MIGRATION_CHAIN`                                                                                                                                                                                                                             |
| `…/react`                                    | the renderer     | `ServiceProgram({ bridge, profile, name, glyph, help })`: the first start, then app-kit's `ProgramFrame` with the profile's menu and the screens on app-kit's templates (Bugün `HomePage`; the intake `Wizard`; work orders, workshop, customers and objects, parts, invoices as `ListPage`; a work order, a customer, an object, an invoice as `RecordPage` with its `NextStepBar`; the cash close `Wizard`; `ReportsList`; `SettingsPage` with `BackupSettings`); `useService` for a program's own screen |
| `…/main`                                     | Electron main    | `serviceProgramOptions({ modules, settings, setup })`: the engine's part of app-kit's `startProgram` (the page's channels and those that write, the modules' jobs the sector's settings want, the attachments in the backup, the `extension` of printing, attachments and files, the sector's install); `createServiceExtensionHandlers`, `SERVICE_CONTRACT`, `MAIN_WRITE_CHANNELS`                                                                                                                         |
| `…/preload`                                  | Electron preload | `exposeServiceProgramBridge()`: app-kit's `exposeProgramBridge` with the engine's main-side channels (`SERVICE_BRIDGE_EXTRA`)                                                                                                                                                                                                                                                                                                                                                                               |
| `…/testing`                                  | tests            | `createTestWorld` (with `restart`), `createHookProbe`, `HOST_MODULES`, `SAMPLE_WORK_ORDER_FLOWS`                                                                                                                                                                                                                                                                                                                                                                                                            |
| `…/styles.css`                               | the renderer     | The program's one stylesheet: ui's tokens, fonts, page baseline (`document.css`) and components, then app-kit, report, license (the activation screen, the strip and Ayarlar > Lisans) and electron (the update gate), in cascade order. The program imports it and no other stylesheet; `__tests__/styles.test.ts` derives the set from the dependencies, so one that adds a stylesheet fails until it is listed                                                                                           |

## Quick start

```ts
// main
import { startProgram } from "@handijitcom/app-kit/program";
import { serviceProgramOptions } from "@handijitcom/engine-service-and-work-order/main";

startProgram({
  product: "oto-servis",
  name: "Han Dijit Oto Servis",
  paths: { renderer, preload, dataProcess },
  ...serviceProgramOptions({ modules: OTOSERVIS_MODULES, setup }),
  license, // @handijitcom/license/main's createLicense (createLocalLicense for the test build)
});

// preload
import { exposeServiceProgramBridge } from "@handijitcom/engine-service-and-work-order/preload";
exposeServiceProgramBridge();

// data process
import { serveServiceDataProcess } from "@handijitcom/engine-service-and-work-order/sqlite";
serveServiceDataProcess(process.parentPort, {
  modules: OTOSERVIS_MODULES,
  sector: SECTOR_DATA,
});
```

```tsx
// page
import "@handijitcom/engine-service-and-work-order/styles.css";
import { ServiceProgram } from "@handijitcom/engine-service-and-work-order/react";

<ServiceProgram
  bridge={bridge}
  profile={OTOSERVIS_PROFILE}
  name={PRODUCT_NAME}
  glyph="car"
/>;
```

## Channels

A record's channels are `<module>.<record>:<action>` (ORTAK §10: `party.account:save`,
`workorder.work-order:list`); a record part of two words is joined by `-`. The hand-written
operations keep the document's names (`workorder.transition`, `billing.payment.collect`) and
answer `{ ok: true, value }` or a refusal (`{ ok: false, code, message, fields, details: { reason } }`,
ORTAK §10). Nothing is sent from the program: a trigger opens a "Müşteriye bilgi ver" task and
the recall list is called from its printed `call-list`.

A record whose table is a domain package's (an account is domain-party's contact and account, a
work order domain-work-order's) is served over its owner's service by engine-kit's
`serviceRecordOps`; every write is one undo step and raises `service.<record>.saved` (`removed`,
`restored`) in its transaction, where a sector's hook may refuse it.

The printouts are HTML documents in
`@handijitcom/document-theme`'s look, which main prints or turns into a PDF.

The license (ORTAK §11) is main's: app-kit's program guard stands in front of every page call
and refuses each channel that writes (`serviceProgramOptions`' `writeChannels`) with the
license's `READ_ONLY` while no license is in force (before the activation, expired, revoked or
released); reading, reports, backups and exports stay open. The scheduler runs `recall.scan`,
`safekeeping.uncollected.scan`, `contract.visits.generate`, `contract.renewal.scan` (nightly and
at start), `request.refresh` (hourly) and `transfer.backup.auto`, outside the
license's guard.

Every screen speaks the sector's words: the profile's `terms` over the engine's (a record's
names, a menu entry, every sentence: "İçerideki araçlar", "Yeni araç"); the engine's own words
are the general ones (Müşteri, Cihaz, Usta, Çağrı). A
sector's install (its work order types, its form templates through `forms.template:save`,
`forms.template.fields.save` and `forms.template.publish`, its presets) runs in
`serviceProgramOptions({ setup })`, once the file is open and before the window. Its plan
suggestions are the setting `asset.planDefaults` (section 8 `planDefaults`), offered on a
vehicle's or an object's card (`asset.plan.suggest`, marked "öneri").

The Reports screen (`dashboard.report.list`, `.get`, `.page`) is `@handijitcom/report`'s
`ReportView`; a report's printout and its Excel or CSV file are main's `outputs:print`,
`outputs:pdf` and `outputs:excel` of the `report` output. Its stylesheet comes with the
engine's (`…/styles.css`).

## Development

`npm run verify`: lint, dependency layers, types, tests at 100 % coverage, build, build checks,
size budgets, publint, attw and the smoke test of the packed tarball. The host shell (`host/`,
not in the package) has its own Electron smoke test, run before a release:
`npm run build && npm run test:smoke --prefix host`. `npm run perf` (not in `verify`) builds and
measures scenario S28 on 100,000 work orders and 1,000,000 lines.

## License

MIT
