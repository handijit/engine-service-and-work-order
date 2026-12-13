import { EngineError, isEngineError } from "@handijitcom/engine-kit";
import type { EngineErrorCode } from "@handijitcom/engine-kit";
import type { ServiceErrorOptions } from "@handijitcom/data";

/**
 * The engine's refusal codes (ORTAK section 10, engine document section 5): engine-kit's, and the
 * engine's own `BLOCKED`, `PERIOD_LOCKED` and `LOCKED`. data's `VERSION_CONFLICT`, `DELETED`,
 * `NOT_DELETED` and `DOCUMENT_FINAL` pass through as they are. `LIMIT_REACHED` is only the
 * trial's (main's trial guard), never a refusal of an operation here.
 */
const SERVICE_REFUSAL_CODES = Object.freeze([
  "INVALID",
  "NOT_FOUND",
  "CONFLICT",
  "WRONG_STATUS",
  "FORBIDDEN",
  "NOT_ENTITLED",
  "LIMIT_REACHED",
  "ENGINE_MODULE_OFF",
  "BLOCKED",
  "PERIOD_LOCKED",
  "LOCKED",
] as const);

type ServiceRefusalCode =
  EngineErrorCode | "BLOCKED" | "PERIOD_LOCKED" | "LOCKED";

/**
 * A refusal of the engine: engine-kit's `EngineError` (a data `ServiceError`) with one of the
 * engine's codes, the fields to correct and `details.reason` naming the rule.
 */
const serviceError = (
  code: ServiceRefusalCode,
  message: string,
  options: ServiceErrorOptions = {}
): EngineError<ServiceRefusalCode> =>
  new EngineError<ServiceRefusalCode>(message, code, options);

/** Whether a value is a refusal of the engine (or of engine-kit). */
const isServiceRefusal = (
  value: unknown
): value is EngineError<ServiceRefusalCode> => isEngineError(value);

export type { ServiceRefusalCode };
export { isServiceRefusal, SERVICE_REFUSAL_CODES, serviceError };
