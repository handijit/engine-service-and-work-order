# @handijitcom/engine-service-and-work-order

The service and work order engine of Han Dijit desktop programs (Han Dijit Oto Servis first):
its modules on [`@handijitcom/engine-kit`](https://github.com/handijit/engine-kit), the `service_`
schema and the migration chain of the domain packages, records, operations and screens. The
binding contract is the engine document (`program-docs/engines/engine-service-and-work-order-doc.md`)
and FAZ4; this README says what the package has.

> 0.x: the schema step may still change (ORTAK §8). Built so far (milestones M1 to M4b): `core`,
> `party`, `attachments`, `catalog`, `asset`, `vehicle`, `forms`, `workorder`, `parts`,
> `billing`, `messaging` (ready texts, tasks, triggers; sending through the message add-on only),
> `staff`, `planning`, `approval`, `safekeeping`, `recall`, `feedback`, `commission` (with the
> stage share), `dashboard` (with the Reports screen: section 6.5's wave 1 reports),
> `intake`, `outputs`, `transfer` (backup and restore, Excel export, the records' imports),
> `sample` (the frame and the workshop's set) and the tour, `shell` (menu, Ctrl+K, Ctrl+Shift+P,
> F2, F4, F8, Settings), the `/main` and `/preload` entries and the `host/` shell.

## Entries

| Entry                                        | Runs in          | What                                                                                                                                                                                                                                                                                                      |
| -------------------------------------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@handijitcom/engine-service-and-work-order` | every process    | Module catalog (`SERVICE_MODULES`, `assertModuleSet`), records (`ACCOUNT`, `WORK_ORDER`, `INVOICE`, …), outputs (`SERVICE_OUTPUTS`), operation names and channel rules, permissions, terms, texts, trial counters, refusals (`serviceError`)                                                              |
| `…/sqlite`                                   | the data process | `serveServiceDataProcess` (a program's data entry), `createServiceDataHost` (with the licence's `addons`, the `documentStylesheet` and the sector's `sample` script), `SERVICE_SCHEMA_SQL`, `SERVICE_MIGRATION_CHAIN`                                                                                     |
| `…/react`                                    | the renderer     | `ServiceShell`, `ServiceSettings`, `ServiceRecordScreen`, the hand-made screens (`Dashboard`, `Intake`, `Approvals`, `DayPlan`, `WorkshopBoard`, `Reschedule`, `Safekeeping`, `Uncollected`, `CashClose`, `Recalls`, `Feedback`, `Commission`, `Compare`, `Reports`), `desktopBridge`, `createRefLookups` |
| `…/main`                                     | Electron main    | `startServiceProgram({ product, identity, modules, sector, paths, auth })`: company registry, data process, backup (`createServiceBackup`, `transfer.backup.auto`, at close, the server upload queue), scheduler, tray, subscription and add-ons, updater hook; `SERVICE_CONTRACT`                        |
| `…/preload`                                  | Electron preload | `exposeServiceBridge()`: `window.desktop` with the engine's, the session's, the updater's and the subscription's channels                                                                                                                                                                                 |
| `…/testing`                                  | tests            | `createTestWorld` (with `restart`), `createFakeMessageAddon`, `createHookProbe`, `HOST_MODULES`, `SAMPLE_WORK_ORDER_FLOWS`                                                                                                                                                                                |

## Quick start

```ts
import { serveDataProcess } from "@handijitcom/data/node";
import { createServiceDataHost } from "@handijitcom/engine-service-and-work-order/sqlite";

// The data process (Electron's utility process).
serveDataProcess(
  process.parentPort,
  createServiceDataHost({ modules: PROGRAM_MODULES, sector: SECTOR_DATA })
);
```

```tsx
import { ServiceRecordScreen } from "@handijitcom/engine-service-and-work-order/react";

<ServiceRecordScreen
  screen="accounts"
  invoke={window.desktop.invoke}
  term={term}
  can={can}
/>;
```

## Channels

A record's channels are `<module>.<record>:<action>` (ORTAK §10: `party.account:save`,
`workorder.work-order:list`); a record part of two words is joined by `-`. The hand-written
operations keep the document's names (`workorder.transition`, `billing.payment.collect`) and
answer `{ ok: true, value }` or a refusal (`{ ok: false, code, message, fields, details: { reason } }`,
ORTAK §10). `messaging.send`, `messaging.outbox.*` and `recall.campaign.wizard` answer
`NOT_ENTITLED` without the message add-on's `MessageSender`; without it a trigger opens a
"Müşteriye bilgi ver" task and the recall list is called from its printed `call-list`.

A record whose table is a domain package's (an account is domain-party's contact and account, a
work order domain-work-order's) is served over its owner's service by engine-kit's
`serviceRecordOps`; every write is one undo step and raises `service.<record>.saved` (`removed`,
`restored`) in its transaction, where a sector's hook may refuse it.

A program's sector gives the work order's flow layers (`sector.workOrderFlows`: its stage sets,
which a work order type names); the printouts are HTML documents in
`@handijitcom/document-theme`'s look, which main prints or turns into a PDF.

The Reports screen (`dashboard.report.list`, `.get`, `.page`) is `@handijitcom/report`'s
`ReportView`; a report's printout and its Excel or CSV file are main's `outputs:print`,
`outputs:pdf` and `outputs:excel` of the `report` output. The program imports
`@handijitcom/report/styles.css` once, after ui's and app-kit's.

## Development

`npm run verify`: lint, dependency layers, types, tests at 100 % coverage, build, build checks,
size budgets, publint, attw and the smoke test of the packed tarball. The host shell (`host/`,
not in the package) has its own Electron smoke test, run before a release:
`npm run build && npm run test:smoke --prefix host`.

## License

MIT
