import { instantToZonedTime } from "@handijitcom/date";
import { createAssetService } from "@handijitcom/domain-asset/sqlite";
import type { AssetService } from "@handijitcom/domain-asset/sqlite";
import { createAttachmentStore } from "@handijitcom/domain-attachment/sqlite";
import type { AttachmentStore } from "@handijitcom/domain-attachment/sqlite";
import { createCommunicationService } from "@handijitcom/domain-communication/sqlite";
import type { CommunicationService } from "@handijitcom/domain-communication/sqlite";
import { registerCustomFieldFunctions } from "@handijitcom/domain-custom-field/sqlite";
import { createDynamicFormService } from "@handijitcom/domain-dynamic-form/sqlite";
import type { DynamicFormService } from "@handijitcom/domain-dynamic-form/sqlite";
import { createPartyStore } from "@handijitcom/domain-party/sqlite";
import { createProductService } from "@handijitcom/domain-product/sqlite";
import type { ProductService } from "@handijitcom/domain-product/sqlite";
import { createVehicleService } from "@handijitcom/domain-vehicle/sqlite";
import type { VehicleService } from "@handijitcom/domain-vehicle/sqlite";
import type { RecordDefinition } from "@handijitcom/engine-kit";
import type { EngineWorld } from "@handijitcom/engine-kit/sqlite";
import type { ServiceTexts } from "@handijitcom/engine-service-and-work-order";

import { bridgeRecordOps } from "./bridge";
import type { BridgeAdapter } from "./bridge";
import type { OperationWorld } from "./operation";

/** The domain services of one open file, each over the engine context's data context. */
type ServiceServices = {
  readonly party: ReturnType<typeof createPartyStore>;
  readonly asset: AssetService;
  readonly vehicles: VehicleService["vehicles"];
  readonly product: ProductService;
  readonly forms: DynamicFormService;
  readonly attachments: AttachmentStore;
  readonly communication: CommunicationService;
};

/** What every module's operations are made over (one open file). */
type ServiceWorld = OperationWorld & {
  readonly engine: EngineWorld;
  readonly services: ServiceServices;
  readonly term: (key: string) => string;
  readonly texts: ServiceTexts;
  readonly timeZone: string;
  /** The company's day now (ORTAK section 5). */
  readonly today: () => string;
  /** A record's channels over its owner's service. */
  readonly bridge: (
    definition: RecordDefinition,
    adapter: BridgeAdapter
  ) => Record<string, (input?: unknown) => unknown>;
};

/** What `createServiceWorld` takes besides engine-kit's world. */
type ServiceWorldOptions = {
  readonly isModuleOn: (module: string) => boolean;
  readonly term: (key: string) => string;
  readonly texts: ServiceTexts;
  readonly timeZone: string;
};

/**
 * The services and helpers of one open file. A hook of the sector raised by a bridge write runs
 * in the write's transaction (`context.events`).
 */
const createServiceWorld = (
  engine: EngineWorld,
  { isModuleOn, term, texts, timeZone }: ServiceWorldOptions
): ServiceWorld => {
  const { context, undo } = engine;
  // domain-custom-field's text folding, which an object's custom field search and sort use.
  registerCustomFieldFunctions(context.db as never);
  const data = context.data;
  const asset = createAssetService(data, { timeZone });
  const services: ServiceServices = {
    party: createPartyStore(data, { timeZone }),
    asset,
    vehicles: createVehicleService(data, { asset, timeZone }).vehicles,
    product: createProductService(data),
    forms: createDynamicFormService(data, { timeZone }),
    attachments: createAttachmentStore(data),
    communication: createCommunicationService(data),
  };
  const track = <T>(label: string, work: () => T): T => undo.track(label, work);
  const emit = (event: { type: string; id: string }): void => {
    context.events.emit(event);
  };
  return {
    engine,
    services,
    isModuleOn,
    term,
    texts,
    timeZone,
    track,
    transaction: (work) => context.transaction(work),
    today: () =>
      instantToZonedTime(Date.parse(context.now()), { timeZone }).date,
    bridge: (definition, adapter) =>
      bridgeRecordOps(definition, adapter, {
        isModuleOn,
        track,
        emit,
        term,
        texts,
      }),
  };
};

export type { ServiceServices, ServiceWorld, ServiceWorldOptions };
export { createServiceWorld };
