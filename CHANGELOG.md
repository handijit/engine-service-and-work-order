# Changelog

All notable changes to this package are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the package follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). While the engine is 0.x its schema
step may change without a new step (ORTAK §8); it freezes at 1.0.0.

## [Unreleased]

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
