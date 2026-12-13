# Changelog

All notable changes to this package are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the package follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). While the engine is 0.x its schema
step may change without a new step (ORTAK §8); it freezes at 1.0.0.

## [Unreleased]

FAZ4 M1, part b-1.

### Added

- The modules `workorder` (types and orders as records over domain-work-order, the flow's
  transitions on `@handijitcom/workflow` with the reopen permission and the intake form's
  completion check, lines from the catalog, approvals, deferred work, repeats, the free revisit,
  coverage, timeline, profitability; domain-stock's `warn` policy, K-6), `billing` (a paid
  order's invoice draft, its issue and a collection allocated to it), `messaging` (templates as
  ready texts, tasks; sending and the outbox through the message add-on only) and `outputs`
  (the `work-order` and `receipt` printouts in doc-template's store), with their permissions,
  operations, screens and tests (S01-kısa up to printing).
- The card's preferred channel, source and tags, the message consent read from the add-on, and
  restore for accounts, locations and contact persons (domain-party 1.2).

### Changed

- Record channels are `module.record` (ORTAK §10, engine-kit 1.3), served by engine-kit's
  `serviceRecordOps`; the record client is app-kit 1.1's `createRecordClient`. The engine's
  `bridgeRecordOps` and `createRecordClient` are removed.
- The migration chain takes each package's own `<NAME>_MODULE`; the engine's adapters are
  removed.

## [0.1.0] - 2026-12-13

First version (FAZ4 M1, part a); not published yet.

### Added

- The module catalog of the engine document §2 (29 modules, their required and optional edges,
  waves) and the start-up check of a program's module set (`assertModuleSet`, scenario S31).
- The `service_` schema of §3.1 as one step (`SERVICE_SCHEMA_SQL`, eleven work tables and
  `service_schema`) and the migration chain of the wave 1 packages in ORTAK §8's order
  (`SERVICE_MIGRATION_CHAIN`).
- The data process (`createServiceDataHost`) on `@handijitcom/engine-kit`'s data host, with the
  modules `core`, `party`, `attachments`, `catalog`, `asset`, `vehicle` and `forms`: their
  records (accounts, locations, contact persons, products, brands, fault codes, object types,
  objects, plan rules, vehicles, form templates), their §5.2 operations, permissions
  (`service.<module>.<action>`), channel rules and the trial counters of §10.
- The record screens (`ServiceRecordScreen`, `createRecordClient`) on app-kit's `RecordScreen`.
- A test world (`createTestWorld`, `createHookProbe`) on a temporary `node:sqlite` file with every
  module on.
