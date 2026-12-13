// Tests of a program or a package built on the engine: a world over a temporary file.
export type {
  FakeMessageAddon,
  HookProbe,
  TestWorld,
  TestWorldOptions,
} from "./testing/world";
export {
  createFakeMessageAddon,
  createHookProbe,
  createTestWorld,
  HOST_MODULES,
  SAMPLE_WORK_ORDER_FLOWS,
} from "./testing/world";
export type {
  TestLicense,
  TestLicenseOptions,
  TestLicenseRecord,
} from "./testing/license";
export { testLicense } from "./testing/license";
