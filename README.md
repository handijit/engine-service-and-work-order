# @handijitcom/engine-service-and-work-order

The service and work order engine of Han Dijit desktop programs (Han Dijit Oto Servis first):
its modules on [`@handijitcom/engine-kit`](https://github.com/handijit/engine-kit), the `service_`
schema and the migration chain of the domain packages, records, operations and screens. The
binding contract is the engine document (`program-docs/engines/engine-service-and-work-order-doc.md`)
and FAZ4; this README says what the package has.

> 0.x: the schema step may still change (ORTAK §8). Built so far (M1a): `core`, `party`,
> `attachments`, `catalog`, `asset`, `vehicle`, `forms`. `workorder`, `billing`, `messaging`,
> `outputs`, `transfer`, `sample`, `shell`, the `/main` and `/preload` entries and the `host/`
> shell come with M1b.

## Entries

| Entry                                        | Runs in          | What                                                                                                                                                                                              |
| -------------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@handijitcom/engine-service-and-work-order` | every process    | Module catalog (`SERVICE_MODULES`, `assertModuleSet`), records (`ACCOUNT`, `VEHICLE`, …), operation names and channel rules, permissions, terms, texts, trial counters, refusals (`serviceError`) |
| `…/sqlite`                                   | the data process | `createServiceDataHost`, `SERVICE_SCHEMA_SQL`, `SERVICE_MIGRATION_CHAIN`, `bridgeRecordOps`                                                                                                       |
| `…/react`                                    | the renderer     | `ServiceRecordScreen`, `createRecordClient`, `createRefLookups`                                                                                                                                   |
| `…/testing`                                  | tests            | `createTestWorld`, `createHookProbe`, `HOST_MODULES`                                                                                                                                              |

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

A record's channels are `<module>-<record>:<action>` (`party.account:save`, `vehicle.profile:list`):
engine-kit's channel base takes no dot. The hand-written operations keep the document's names
(`party.caller.lookup`, `asset.meter.post`) and answer `{ ok: true, value }` or a refusal
(`{ ok: false, code, message, fields, details: { reason } }`, ORTAK §10).

A record whose table is a domain package's (an account is domain-party's contact and account)
reads its rows and writes through the owner's service (`bridgeRecordOps`); every write is one
undo step and raises `service.<record>.saved` (`removed`, `restored`) in its transaction, where a
sector's hook may refuse it.

## Development

`npm run verify`: lint, dependency layers, types, tests at 100 % coverage, build, build checks,
size budgets, publint, attw and the smoke test of the packed tarball.

## License

MIT
