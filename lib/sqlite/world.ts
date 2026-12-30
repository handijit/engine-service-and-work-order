import { mergePermissions } from "@handijitcom/access";
import { companyVatRate } from "@handijitcom/app-kit";
import { createAccessStore } from "@handijitcom/access/sqlite";
import type { AccessStore } from "@handijitcom/access/sqlite";
import type { Pct2 } from "@handijitcom/decimal";
import { instantToZonedTime, zonedTimeToInstant } from "@handijitcom/date";
import { createDocTemplateStore } from "@handijitcom/doc-template/sqlite";
import type {
  DocTemplateStore,
  OutputProvider as DocumentProvider,
} from "@handijitcom/doc-template/sqlite";
import type { JsonValue } from "@handijitcom/data";
import { createAssetService } from "@handijitcom/domain-asset/sqlite";
import type { AssetService } from "@handijitcom/domain-asset/sqlite";
import { createAttachmentStore } from "@handijitcom/domain-attachment/sqlite";
import type { AttachmentStore } from "@handijitcom/domain-attachment/sqlite";
import { BILLING_SCHEDULE_MOVEMENT_KINDS } from "@handijitcom/domain-billing-schedule";
import { createBillingScheduleService } from "@handijitcom/domain-billing-schedule/sqlite";
import type { BillingScheduleService } from "@handijitcom/domain-billing-schedule/sqlite";
import { createCaseFileService } from "@handijitcom/domain-case-file/sqlite";
import { createCommercialDocumentService } from "@handijitcom/domain-commercial-document/sqlite";
import type { CommercialDocumentService } from "@handijitcom/domain-commercial-document/sqlite";
import { createCommissionService } from "@handijitcom/domain-commission/sqlite";
import type { RecipientInput } from "@handijitcom/domain-communication";
import { createContractService } from "@handijitcom/domain-contract/sqlite";
import type { ContractService } from "@handijitcom/domain-contract";
import { createCommunicationService } from "@handijitcom/domain-communication/sqlite";
import type { CommunicationService } from "@handijitcom/domain-communication/sqlite";
import { registerCustomFieldFunctions } from "@handijitcom/domain-custom-field/sqlite";
import { createDynamicFormService } from "@handijitcom/domain-dynamic-form/sqlite";
import type { DynamicFormService } from "@handijitcom/domain-dynamic-form/sqlite";
import { createEmployeeService } from "@handijitcom/domain-employee/sqlite";
import type {
  Account,
  Contact,
  LedgerService,
} from "@handijitcom/domain-party";
import { createOpportunityService } from "@handijitcom/domain-opportunity/sqlite";
import { createPartyStore } from "@handijitcom/domain-party/sqlite";
import { createProductService } from "@handijitcom/domain-product/sqlite";
import type { ProductService } from "@handijitcom/domain-product/sqlite";
import {
  createFollowupService,
  createSqliteReminderStore,
} from "@handijitcom/domain-reminder/sqlite";
import { createSafekeepingService } from "@handijitcom/domain-safekeeping/sqlite";
import type { SafekeepingService } from "@handijitcom/domain-safekeeping/sqlite";
import { createSchedulingService } from "@handijitcom/domain-scheduling/sqlite";
import { createStockService } from "@handijitcom/domain-stock/sqlite";
import type { StockService } from "@handijitcom/domain-stock/sqlite";
import type { Kurus } from "@handijitcom/decimal";
import { createTreasuryService } from "@handijitcom/domain-treasury/sqlite";
import type { TreasuryService } from "@handijitcom/domain-treasury/sqlite";
import { createVehicleService } from "@handijitcom/domain-vehicle/sqlite";
import type { VehicleService } from "@handijitcom/domain-vehicle/sqlite";
import {
  compileWorkOrderWorkflows,
  WORK_ORDER_PERMISSIONS,
  WORK_ORDER_STATES,
  WORK_ORDER_TYPE,
} from "@handijitcom/domain-work-order";
import type { WorkOrderRequirementCheck } from "@handijitcom/domain-work-order";
import type { WorkOrderEvent } from "@handijitcom/domain-work-order";
import { createWorkOrderService } from "@handijitcom/domain-work-order/sqlite";
import type { WorkOrderService } from "@handijitcom/domain-work-order/sqlite";
import { serviceRecordOps } from "@handijitcom/engine-kit";
import type { RecordDefinition, RecordService } from "@handijitcom/engine-kit";
import type { EngineWorld } from "@handijitcom/engine-kit/sqlite";
import type { DashboardTile } from "@handijitcom/report";
import {
  addedQualityClasses,
  MODEL_CODE_KIND,
  PART_WAIT_STATUS_OPTIONS,
  SERVICE_PERMISSIONS,
  SERVICE_SETTINGS,
  serviceError,
} from "@handijitcom/engine-service-and-work-order";
import type { ServiceTexts } from "@handijitcom/engine-service-and-work-order";
import { WORKFLOW_PERMISSIONS } from "@handijitcom/workflow";
import type { WorkflowEngine } from "@handijitcom/workflow";
import { createWorkflowService } from "@handijitcom/workflow/sqlite";

import type { Debts } from "./debt";
import type { PackagePort } from "./modules/packages";
import type { SectorReport } from "./modules/reports";

import { JOB_LAYERS } from "./job-layers";
import { cardOf, COPY_TABLES, followCard } from "./card-copies";
import { createCardMove } from "./merge";
import type { CardMovers, SubjectMover } from "./merge";
import type { OperationWorld } from "./operation";
import { CORRECTION_KIND, COUNTED_KINDS_SQL } from "./stock-kinds";
import { SERVICE_TABLES } from "./schema";
import type { SlipOf } from "./slips";
import { safekeepingTexts } from "./safekeeping-texts";

/** The domain services of one open file, each over the engine context's data context. */
type ServiceServices = {
  readonly party: ReturnType<typeof createPartyStore>;
  readonly asset: AssetService;
  readonly vehicles: VehicleService["vehicles"];
  readonly product: ProductService;
  readonly stock: StockService;
  readonly forms: DynamicFormService;
  readonly attachments: AttachmentStore & SubjectMover;
  readonly communication: CommunicationService & SubjectMover;
  readonly reminders: ReturnType<typeof createSqliteReminderStore>;
  readonly workOrders: WorkOrderService;
  readonly workflow: WorkflowEngine;
  readonly documents: CommercialDocumentService;
  readonly treasury: TreasuryService;
  readonly templates: DocTemplateStore;
  readonly access: AccessStore;
  readonly employees: ReturnType<typeof createEmployeeService>;
  readonly scheduling: ReturnType<typeof createSchedulingService>;
  readonly safekeeping: SafekeepingService & SubjectMover;
  /** The contracts, their scope and their visits (`contract`, domain-contract). */
  readonly contracts: ContractService & SubjectMover;
  /** A contract's periodic fee and its accrual lines on the customer's ledger (`contract`). */
  readonly billingSchedule: BillingScheduleService;
};

/**
 * A printed output a module gives (engine document section 6.4): its code, the record it
 * prints, its layouts (each a `@handijitcom/doc-template` template, installed at the start) and
 * the record's data for them. The owner module registers it with `core`; `outputs` renders it. A final
 * one (`frozen`: an issued invoice, a receipt, a slip) is kept as it was first printed (ORTAK §15).
 */
type OutputProvider = DocumentProvider & {
  readonly module: string;
  /**
   * Which slip of the record it prints (a job's intake, delivery and custody slips), null while
   * none is given yet: kept as printed, a corrected job giving a new one beside it (`slips.ts`).
   */
  readonly slip?: (record: string, layout: string) => SlipOf | null;
};

/** A document rendered whole (a label of `@handijitcom/barcode`): its HTML and its page. */
type PrintedDocument = {
  /** Its name on screen and as a file ("Araç kabul etiketi"). */
  readonly title: string;
  readonly html: string;
  readonly widthMm: number;
  readonly heightMm: number;
};

/** A work order as another module's summary shows it (an account's, a caller's, an object's). */
type WorkOrderSummary = {
  readonly id: string;
  readonly code: string;
  readonly status: string;
  readonly openedOn: string;
  readonly completedOn: string | null;
  readonly account: string | null;
  readonly object: string | null;
  readonly complaint: string;
  readonly workDone: string;
  /** The counted lines' total with VAT. */
  readonly gross: number;
};

/** Which work orders a summary reads: of these accounts or of this object, open ones only. */
type WorkOrderSummaryQuery = {
  readonly accounts?: readonly string[];
  readonly object?: string;
  readonly openOnly?: boolean;
};

/**
 * Core's registration points (engine document section 2): an optional dependency's module
 * registers what it gives here, so the module that uses it never imports it.
 */
/** Who a payer's invoice of a job is made out to, when it is not the payer. */
type InvoiceRecipient = { readonly payer: string; readonly account: string };

/** A job's step from one state to another. */
type JobMove = {
  readonly workOrder: string;
  readonly from: string | null;
  readonly to: string;
};

type ServiceRegistry = {
  readonly outputs: Map<string, OutputProvider>;
  /** A record's data for a message (`messaging.compose`), by its polymorphic type. */
  readonly subjects: Map<
    string,
    (id: string) => Readonly<Record<string, unknown>>
  >;
  /**
   * The work orders' summaries (`workorder` registers them): an account's open orders, a
   * caller's last visit, an object's history. Null while `workorder` is off.
   */
  readonly workOrders: {
    summaries:
      ((query: WorkOrderSummaryQuery) => readonly WorkOrderSummary[]) | null;
  };
  /**
   * The warehouse a part line from the catalog comes out of when it names none (`parts`
   * registers its main warehouse). Null while `parts` is off: the line keeps no stock.
   */
  readonly stock: { defaultWarehouse: (() => string) | null };
  /**
   * A work order's part lines changed (a line written, the order moved):
   * `parts` opens and closes their waits to follow them. Null while `parts` is off.
   */
  readonly parts: {
    sync: ((workOrder: string) => void) | null;
    /** What the shelf holds of a card already, as it is opened. */
    enter:
      | ((stock: {
          readonly product: string;
          readonly quantity: number;
        }) => unknown)
      | null;
  };
  /**
   * The customer account (ORTAK §17, `billing` registers it): a work order's debt set again as it
   * changes, its unpaid part and payment day, the account line of a printout. Null while
   * `billing` is off: no debt is posted.
   */
  readonly debts: { port: Debts | null };
  /** Writes an order's amount and its debts again after a change of it (`workorder`). */
  readonly settle: {
    order: ((orderId: string) => void) | null;
    /** Keeps the job's end, or its reopening, on its day (`finished-jobs.ts`). */
    finish: ((orderId: string) => void) | null;
  };
  /** Whether an order has an invoice not cancelled (`billing`). */
  readonly invoices: {
    has: ((orderId: string) => boolean) | null;
    /** Issues a finished work order's invoices (one a payer) and answers their ids. */
    issue:
      | ((
          orderId: string,
          recipients: readonly InvoiceRecipient[],
          /** Why its lines without VAT have none; null when nobody said. */
          exemption: string | null
        ) => readonly string[])
      | null;
    /** Takes an order's issued invoices back, as `billing.invoice.cancel` does each. */
    cancel: ((orderId: string) => void) | null;
  };
  /**
   * The installation packages (`packages.ts`): a package picked on a work order, the lines that
   * go with a line removed, what a part line's package includes. Registered at every start.
   */
  readonly packages: { port: PackagePort | null };
  /**
   * A statement row's document by the ledger source it came from, beyond the work orders, the
   * collections and the devir (`contract` registers its fee's accrual lines). Null when the
   * source is unknown to it.
   */
  readonly statementSources: Map<
    string,
    (sourceId: string) => StatementSource | null
  >;
  /**
   * A new open task about a record (`messaging` registers its `addTask`; `messaging` is a
   * required module of those that open tasks).
   */
  readonly tasks: {
    add: ((task: NewTask) => string) | null;
  };
  /**
   * The open goods kept for a work order or an object (`safekeeping` registers them): intake's
   * open custody, a delivery's labels. Null while `safekeeping` is off: intake skips the step.
   */
  safekeeping: SafekeepingPort | null;
  /** A label's fields by its kind (`object`, `workOrder`, `item`, `bin`, `part`): the owner's. */
  readonly labels: Map<string, (id: string) => LabelData>;
  /**
   * A label kind printed as an approved design of `@handijitcom/barcode` instead of the generic
   * label template (ux/oto-servis.md 1.10: the vehicle intake label): its whole document.
   */
  readonly labelDocuments: Map<string, (id: string) => PrintedDocument>;
  /**
   * What follows a job from state to state in the same write: its hours in the plan (`planning`),
   * the call it came from (`request`).
   */
  readonly followers: ((move: JobMove) => void)[];
  /** What an appointment was given for (`recall`, `maintenance`) follows its day; null, it is gone. */
  readonly appointmentFollowers: ((
    appointment: string,
    day: string | null
  ) => void)[];
  /** A work order's resource plan (`planning` registers it): intake's plan step. */
  readonly planning: {
    assign: ((input: PlanAssignment) => string | null) | null;
  };
  /**
   * The dashboard's tiles (section 2: each module registers its own; `dashboard` lays them out):
   * a figure among the four, today's plan, or a list of the attention list.
   */
  readonly tiles: ServiceTile[];
  /**
   * The scans that open reminders for a customer by themselves: they run again for both cards once
   * a merge was taken back. Never one that writes a debt, an invoice or a job.
   */
  readonly scans: (() => void)[];
  /** An account as a message's recipient, from its card (`messaging` registers it). */
  readonly recipient: {
    of: ((account: string) => RecipientInput) | null;
  };
  /**
   * The staff ledger (`personnel` registers it): an approved prim month posts each person's
   * payable to their account (`commission` calls it in the approval's transaction). Null while
   * `personnel` is off.
   */
  readonly staffLedger: {
    postCommission: ((posting: CommissionPosting) => void) | null;
    /** Takes a period's payables back from the people's accounts; refused for one paid already. */
    withdrawCommission:
      ((periodId: string, staffIds: readonly string[]) => void) | null;
  };
  /**
   * A person's prim by period, the latest first, with the work orders each comes from
   * (`commission` registers it): Personel's Prim tab. Null while `commission` is off.
   */
  readonly commission: {
    ofStaff: ((staffId: string) => readonly StaffCommission[]) | null;
  };
};

/** A person's prim in one period, as Personel's Prim tab shows it. */
type StaffCommission = {
  readonly periodId: string;
  readonly label: string;
  readonly startsOn: string;
  readonly endsOn: string;
  /** domain-commission's period status (`computed`, `approved`, …). */
  readonly status: string;
  readonly payableAmount: number;
  readonly workOrders: readonly {
    readonly reference: string;
    readonly baseAmount: number;
    readonly amount: number;
  }[];
};

/** An approved prim period as the staff ledger takes it: each person's payable. */
type CommissionPosting = {
  readonly periodId: string;
  readonly label: string;
  /** The period's last day: the entries' day and month. */
  readonly endsOn: string;
  readonly lines: readonly {
    readonly staffId: string;
    readonly amount: number;
  }[];
};

/** A statement row's document as the module that owns its source names it. */
type StatementSource = {
  readonly document: "contract" | "goods" | "bought" | "part";
  readonly documentId: string;
  readonly number: string;
  readonly label: string;
  /** Its words of the statement's columns. */
  readonly type: string;
  readonly no: string;
  readonly description: string;
};
/** A dashboard tile a module registers: report's tile, where it goes, its order there. */
type ServiceTile = DashboardTile & {
  readonly module: string;
  readonly place: "figure" | "today" | "attention";
  readonly order: number;
};

/** A task to open (`messaging.task.create`'s fields). */
type NewTask = {
  readonly title: string;
  readonly kind: string;
  readonly subjectType: string;
  readonly subjectId: string;
  readonly assignee: string;
  readonly due: string;
};

/** The fields of a printed label (`label`, section 6.4): one generic layout per size. */
type LabelData = {
  readonly title: string;
  readonly text: string;
  readonly meta: string;
  /** What the bar code carries (a scan finds the record). */
  readonly code: string;
};

/** What intake and the delivery ask of `safekeeping`. */
type SafekeepingPort = {
  /** The open goods of a work order or an object: id, label, what they are. */
  readonly openFor: (ref: {
    type: string;
    id: string;
  }) => readonly { id: string; label: string; description: string }[];
  /** A new item taken in with a work order (`safekeeping.item.receive`'s work). */
  readonly receive: (input: Readonly<Record<string, unknown>>) => {
    id: string;
    label: string;
  };
  /** Hands an open item of the work order back by its scanned label. */
  readonly releaseByScan: (
    workOrder: string,
    label: string,
    handedTo?: string
  ) => string;
  /** A kept item as a recall row names it (its label, its tyres' size and season). */
  readonly describe: (itemId: string) => {
    label: string;
    size: string;
    season: string | null;
  };
  /** The day an item is planned to leave (a season appointment's), or none. */
  readonly planOut: (itemId: string, day: string | null) => void;
};

/** A work order's plan entry (`planning.assign`'s fields). */
type PlanAssignment = {
  readonly workOrder: string;
  readonly resources: readonly string[];
  readonly startsAt: string;
  readonly durationMin: number;
  readonly override?: string | undefined;
};

/** The day end's difference that is asked about before the day is closed: 1.000 TL. */
const LARGE_DIFFERENCE = 100_000 as Kurus;

/** What every module's operations are made over (one open file). */
type ServiceWorld = OperationWorld & {
  readonly engine: EngineWorld;
  readonly services: ServiceServices;
  readonly registry: ServiceRegistry;
  readonly term: (key: string) => string;
  readonly texts: ServiceTexts;
  readonly timeZone: string;
  /** The company's day now (ORTAK section 5). */
  readonly today: () => string;
  /**
   * The company's moment now (ISO 8601 UTC): the file's clock, moved while a sample load writes
   * its past. A moment kept as a business fact (a recall invited) is this.
   */
  readonly moment: () => string;
  /**
   * Runs work as done on a past day of the company (a job entered after its day, `past-jobs.ts`):
   * `today()` and `moment()` are that day's while it runs, the stamps and the journal stay the
   * file's clock. `isDelivered` says the job is over: nothing is proposed or reminded for it.
   * `bookedOn` is the day its change is told on, when that is not the past day itself.
   */
  readonly onDay: <T>(
    day: string,
    time: string,
    past: { readonly isDelivered: boolean; readonly bookedOn?: string },
    work: () => T
  ) => T;
  /**
   * Runs the steps a job had been through before, at the moment each was taken (a cancelled job
   * brought back, `restore-job.ts`): the job keeps its days, nothing is asked, proposed or reminded
   * again, and what is written is told, and its stock leaves, on `bookedOn`.
   */
  readonly again: <T>(moment: string, bookedOn: string, work: () => T) => T;
  /**
   * The day what is written now is told on in the reports and the accounts: `today()`, but for a
   * past job changed on a later day than it was entered. A day already told never changes.
   */
  readonly bookedOn: () => string;
  /** The work running now is of a past job that is over (`onDay`). */
  readonly isPastDelivered: () => boolean;
  /** The signed-in user, or null for the system. */
  readonly actor: () => string | null;
  /** A setting's value (`service_setting`), else the sector's default, else the engine's. */
  readonly setting: (key: string) => JsonValue;
  /**
   * The company's VAT rate now (Ayarlar › Firma): the labour's, a written part's and that of a card
   * without a rate of its own or of its group. A line keeps the rate it was written with.
   */
  readonly vatRate: () => Pct2;
  /** The document stylesheet (`@handijitcom/print/node`'s `readDocumentCss()`, given by main). */
  readonly stylesheet: string;
  /** The flow a new work type takes when none is named (kombi servis: the field flow). */
  readonly defaultFlow: "workshop" | "field";
  /** What a work order's number begins with ("IE", or the sector's own word). */
  readonly workOrderPrefix: string;
  /** The sector's own reports (section 6.5), listed with the engine's. */
  readonly sectorReports: readonly SectorReport[];
  /** Raises an event in the open write's transaction, where a sector's hooks may refuse it. */
  readonly emit: (event: { type: string; id: string }) => void;
  /**
   * A record's channels over its owner's service (engine-kit's `serviceRecordOps`), its export
   * and import among them when it declares them.
   */
  readonly bridge: (
    definition: RecordDefinition,
    service: RecordService
  ) => Readonly<Record<string, (input?: unknown) => unknown>>;
};

/** What `createServiceWorld` takes besides engine-kit's world. */
type ServiceWorldOptions = {
  readonly isModuleOn: (module: string) => boolean;
  readonly term: (key: string) => string;
  readonly texts: ServiceTexts;
  readonly timeZone: string;
  readonly stylesheet: string;
  /** The flow a new work type takes when none is named. */
  readonly defaultFlow: "workshop" | "field";
  /** The sector's defaults of the settings. */
  readonly settings?: Readonly<Record<string, JsonValue>>;
  /** The sector's own reports (section 6.5). */
  readonly reports?: readonly SectorReport[];
  /** The work orders' number prefix (`ServiceSector.workOrderPrefix`); default domain-work-order's "IE". */
  readonly workOrderPrefix?: string;
  /**
   * Milliseconds the company's moment is moved by (a sample load writing a moment of its past,
   * section 10; 0 otherwise). The company's day and the moments the services keep as business
   * facts (a work order's transitions, a kept item's intake) follow it; a row's
   * stamps and the journal stay the file's clock, which only goes forward.
   */
  readonly clockShift: () => number;
};

/** A text, or null for an empty one. */
const orNull = (value: string): string | null => (value === "" ? null : value);

/** The flow's actor for the system (no one signed in): users are off then. */
const SYSTEM_ACTOR = "system";

/**
 * The services and helpers of one open file. A hook of the sector raised by a record write runs
 * in the write's transaction (`context.events`). The work order's flow is `@handijitcom/workflow`'s
 * over domain-work-order's two flows; a part's reservation is domain-stock's under the `warn`
 * negative stock policy (the package's engine duty); a collection posts to domain-party's
 * ledger through domain-treasury.
 */
const createServiceWorld = (
  engine: EngineWorld,
  {
    isModuleOn,
    term,
    texts,
    timeZone,
    stylesheet,
    defaultFlow,
    settings = {},
    reports = [],
    workOrderPrefix = "IE",
    clockShift,
  }: ServiceWorldOptions
): ServiceWorld => {
  const { context, undo } = engine;
  // domain-custom-field's text folding, which an object's custom field search and sort use.
  registerCustomFieldFunctions(engine.db.raw as never);
  const data = context.data;
  const emit = (event: { type: string; id: string }): void => {
    context.events.emit(event);
  };
  const registry: ServiceRegistry = {
    outputs: new Map(),
    subjects: new Map(),
    workOrders: { summaries: null },
    stock: { defaultWarehouse: null },
    parts: { sync: null, enter: null },
    debts: { port: null },
    settle: { order: null, finish: null },
    invoices: { has: null, issue: null, cancel: null },
    packages: { port: null },
    statementSources: new Map(),
    tasks: { add: null },
    safekeeping: null,
    labels: new Map(),
    labelDocuments: new Map(),
    followers: [],
    appointmentFollowers: [],
    planning: { assign: null },
    tiles: [],
    scans: [],
    recipient: { of: null },
    staffLedger: { postCommission: null, withdrawCommission: null },
    commission: { ofStaff: null },
  };
  /** The past day whose work is being written (`onDay`), else null. */
  const past: {
    now: {
      at: string;
      isDelivered: boolean;
      bookedOn: string;
      /** The day the parts leave the stock on, when that is not the work's. */
      stockOn: string | null;
    } | null;
  } = { now: null };
  const during = <T>(now: NonNullable<typeof past.now>, work: () => T): T => {
    const before = past.now;
    past.now = now;
    try {
      return work();
    } finally {
      past.now = before;
    }
  };
  const onDay: ServiceWorld["onDay"] = (
    day,
    time,
    { isDelivered, bookedOn: booked = day },
    work
  ) =>
    during(
      {
        at: new Date(zonedTimeToInstant(day, time, { timeZone })).toISOString(),
        isDelivered,
        bookedOn: booked,
        stockOn: null,
      },
      work
    );
  const again: ServiceWorld["again"] = (at, booked, work) =>
    during({ at, isDelivered: true, bookedOn: booked, stockOn: booked }, work);
  const isPastDelivered = (): boolean => past.now?.isDelivered === true;
  /** The company's moment now: the file's clock, moved while a sample load writes its past. */
  const moment = (): string => {
    if (past.now !== null) return past.now.at;
    const shift = clockShift();
    return shift === 0
      ? context.now()
      : new Date(Date.parse(context.now()) + shift).toISOString();
  };
  const today = (): string =>
    instantToZonedTime(Date.parse(moment()), { timeZone }).date;
  const bookedOn = (): string => past.now?.bookedOn ?? today();
  // The services whose moments are business facts (the work order's history, a kept item's
  // intake) read the company's moment as their clock.
  const facts = { ...data, now: moment };

  const setting = (key: string): JsonValue => {
    const row = context.db
      .prepare(
        "SELECT value_json FROM service_setting WHERE key = ? AND deleted_at IS NULL"
      )
      .get(key) as { value_json: string } | undefined;
    return row === undefined
      ? // Every key the engine reads has its default.
        (settings[key] ??
          ((SERVICE_SETTINGS as Record<string, JsonValue>)[key] as JsonValue))
      : (JSON.parse(row.value_json) as JsonValue);
  };
  // The engine gives the rate a default, so there always is one.
  const vatRate = (): Pct2 => companyVatRate({ read: setting }) as Pct2;

  const asset = createAssetService(data, { timeZone });
  // The goods kept (domain-safekeeping) guard a contact, a bin and a warehouse they stand on.
  const kept: { service?: SafekeepingService & SubjectMover } = {};
  const safekeeping = (): SafekeepingService & SubjectMover =>
    kept.service as SafekeepingService & SubjectMover;
  const stock = createStockService(data, {
    negativeStock: () => "warn",
    movementKinds: { [CORRECTION_KIND]: { costed: true } },
    timeZone,
    onEvent: (event) => {
      safekeeping().onStockEvent(event);
    },
  });
  const product = createProductService(data, {
    companyRate: vatRate,
    // A card's device model (a phone repair's model price, `catalog.service.save`) is one of its
    // codes; the sector's quality classes join domain-product's (`catalog.qualityClasses`).
    codeKinds: [MODEL_CODE_KIND],
    qualityClasses: addedQualityClasses(settings["catalog.qualityClasses"]),
    onEvent: (event) => {
      stock.onProductEvent(event);
    },
  });
  const link: { ledger?: LedgerService } = {};
  const ledger = (): LedgerService => link.ledger as LedgerService;
  const treasury = createTreasuryService(data, {
    ledger,
    timeZone,
    // A count far from what the till should hold is asked about; money is never dated ahead.
    ask: { largeDifference: LARGE_DIFFERENCE, futureDate: true },
  });
  const linked: { movers?: CardMovers } = {};
  const moveCard = createCardMove(
    data,
    SERVICE_TABLES,
    () => linked.movers as CardMovers
  );
  const party = createPartyStore(data, {
    timeZone,
    // A contract's fee posts its accrual lines on the ledger (domain-billing-schedule's kinds).
    kinds: BILLING_SCHEDULE_MOVEMENT_KINDS,
    cash: treasury.cashBridge,
    // The package's own sentences send to a passive card, which no screen here has.
    texts: {
      errors: {
        contactHasMovements: texts.accountHasMovements,
        accountHasMovements: texts.accountHasMovements,
      },
    },
    isContactInUse: (contactId) => safekeeping().contactInUse(contactId),
    tables: COPY_TABLES,
    onContactMerge: (from, to) => {
      followCard(data, from, {
        from: cardOf(data, from),
        to: cardOf(data, to),
      });
      moveCard("party.contact", from, to);
    },
    onAccountMerge: (from, to) => moveCard("party.account", from, to),
    onContactUnmerge: () => {
      for (const scan of registry.scans) scan();
    },
  });
  link.ledger = party.ledger;
  kept.service = createSafekeepingService(facts, {
    timeZone,
    texts: safekeepingTexts(term),
    // The same car's set is on the shelf already: a second one is taken in only when told so.
    ask: { sameAsset: true },
  });
  const permissionRegistry = mergePermissions(
    SERVICE_PERMISSIONS,
    WORKFLOW_PERMISSIONS,
    WORK_ORDER_PERMISSIONS
  );
  const access = createAccessStore(data, { permissions: permissionRegistry });
  const forms = createDynamicFormService(data, { timeZone });
  const flow: { engine?: WorkflowEngine } = {};
  // Engine contract E1: a work order does not close while goods it took in are still kept
  // (domain-safekeeping's job close guard), while `safekeeping` is on.
  const hostRequirements: readonly WorkOrderRequirementCheck[] = [
    // S37: a device out at an external service brings its work order back only with its return
    // (`workorder.external.return`, `.cancel`, `.receivePackage`).
    {
      key: "service.open_external_job",
      transitions: ["resume", "cancel"],
      check: ({ workOrder }) =>
        workOrder.status !== "at_external_service" ||
        context.db
          .prepare(
            "SELECT 1 FROM service_external_job WHERE work_order_id = ? AND status = 'sent' AND deleted_at IS NULL"
          )
          .get(workOrder.id) === undefined ||
        texts.externalJobOpen,
    },
    {
      key: "service.open_safekeeping",
      transitions: ["close"],
      check: ({ workOrder }) =>
        !isModuleOn("safekeeping") ||
        safekeeping().jobCloseCheck({
          type: WORK_ORDER_TYPE,
          id: workOrder.id,
        }),
    },
  ];
  /**
   * The stock a work order's parts leave: on the work's day; one entered for a past day leaves
   * today when the shelf was counted since, so the count's result stays as it was counted.
   */
  const orderStock: typeof stock = {
    ...stock,
    post: (source, inputs, options) => {
      const stockOn = past.now?.stockOn ?? null;
      return stock.post(
        source,
        past.now === null
          ? inputs
          : inputs.map((given) => {
              const input =
                stockOn === null ? given : { ...given, date: stockOn };
              const counted = context.db
                .prepare(
                  `SELECT 1 FROM stock_movement WHERE variant_id = ? AND warehouse_id = ?
                     AND kind IN ${COUNTED_KINDS_SQL} AND date > ? LIMIT 1`
                )
                .get(input.variantId, input.warehouseId, input.date as string);
              return counted === undefined
                ? input
                : {
                    ...input,
                    date: instantToZonedTime(Date.parse(context.now()), {
                      timeZone,
                    }).date,
                  };
            }),
        options
      );
    },
  };
  const workOrders = createWorkOrderService(data, {
    // A sector numbers its work orders in its own word (teknik servis: SF000001).
    numbering: { prefix: workOrderPrefix, width: 6 },
    workflow: () => flow.engine as WorkflowEngine,
    party,
    stock: orderStock,
    today,
    hostRequirements,
    texts: { refusals: { locked: () => texts.jobLocked } },
    hooks: {
      // The intake and field forms of the order (`forms`): a completion waits for their
      // required fields (BLOCKED, `formIncomplete`).
      requiredForm: ({ workOrder }) => {
        // A job entered after it was handed over has no form left to fill.
        if (isPastDelivered()) return true;
        const missing = forms.responses
          .missingRequired({ type: WORK_ORDER_TYPE, id: workOrder.id })
          .flatMap((form) => form.missing.map((field) => field.label));
        return (
          missing.length === 0 ||
          texts.formIncomplete.replace("{fields}", missing.join(", "))
        );
      },
      // A completion is refused in a period locked for the
      // `stock` domain (access's domain of the stock ledger).
      isPeriodLocked: (day) => access.periods.isLocked("stock", day),
    },
    onEvent: (event: WorkOrderEvent) => {
      // ORTAK §17: a line written, the order saved (its customer) or
      // cancelled, or brought back, sets its debt again in the same transaction; the other steps
      // of the flow leave the lines, and so the debt, as they are.
      if (
        event.type !== "workorder.work_order.transitioned" ||
        event.to === "cancelled" ||
        event.from === "cancelled"
      )
        registry.settle.order?.(event.workOrderId);
      registry.settle.finish?.(event.workOrderId);
      if (event.type === "workorder.work_order.transitioned")
        for (const follow of registry.followers)
          follow({
            workOrder: event.workOrderId,
            from: event.from,
            to: event.to,
          });
      // The whole event goes on (a transition's states, which the triggers read), with the record's id as every event's.
      emit({
        ...event,
        id:
          event.type === "workorder.line.saved"
            ? event.lineId
            : event.workOrderId,
      });
    },
  });
  const workflow = createWorkflowService(facts, {
    workflows: compileWorkOrderWorkflows(JOB_LAYERS, { hostRequirements }),
    permissions: {
      // Main's guard checks a channel's key; a flow's own key (a reopening's `workorder.reopen`)
      // is checked here, against the signed-in user's role. With users off anyone may.
      has: (userId, permission) => {
        const session = access.session(userId === SYSTEM_ACTOR ? null : userId);
        if (!session.enabled) return true;
        const user = session.user;
        return (
          user !== null &&
          (user.isAdmin || user.permissions.includes(permission))
        );
      },
    },
    permissionRegistry,
    ...workOrders.workflowParts,
  });
  flow.engine = workflow;
  const documents = createCommercialDocumentService(data, {
    ledger,
    // ORTAK §17: a work order's lines are the customer's debt; its invoice is a document
    // of that work and posts nothing again.
    // A proforma is an offer of those lines (ux/oto-servis.md 1.2): it never posts either.
    unpostedTypes: ["sales_invoice", "proforma"],
    // Who an invoice is issued to: the account's card as it is now (a snapshot on the document).
    // The engine drafts for a live account only (a work order's customer).
    partyOf: (accountId) => {
      const account = party.accounts.get(accountId) as Account;
      const card = party.contacts.get(account.contactId) as Contact;
      return {
        name: card.name,
        taxNumber: orNull(card.taxNumber),
        taxOffice: orNull(card.taxOffice),
        phone: orNull(card.phoneE164),
        email: orNull(card.email),
      };
    },
  });

  const services: ServiceServices = {
    party,
    asset,
    vehicles: createVehicleService(data, { asset, timeZone }).vehicles,
    product,
    stock,
    forms,
    attachments: createAttachmentStore(data),
    communication: createCommunicationService(data, {
      timeZone,
      // E14: the two events a trigger waits for, a work order's step and a part's wait.
      events: {
        "workorder.work_order.transitioned": {
          label: "İş emri durumu değişti",
          subjectType: WORK_ORDER_TYPE,
          statuses: WORK_ORDER_STATES,
        },
        "parts.wait.changed": {
          label: "Parça beklemesi değişti",
          subjectType: "service.part_wait",
          statuses: PART_WAIT_STATUS_OPTIONS.map((option) => option.value),
        },
      },
    }),
    reminders: createSqliteReminderStore({ context: data }),
    workOrders,
    workflow,
    documents,
    treasury,
    templates: createDocTemplateStore(data),
    access,
    employees: createEmployeeService(data, {
      contacts: party.contacts,
      timeZone,
    }),
    scheduling: createSchedulingService(data, {
      // Section 4.2: the plan books staff only, scheduling's person (7.0: no lift, team or
      // vehicle kind of the engine's own).
      timeZone,
    }),
    safekeeping: safekeeping(),
    // No message port: a code request answers its code once, for the screen and the printed
    // list.
    // A contract's day is the company's moment (a sample writes its past); its fee's accruals
    // post on the customer's ledger (ORTAK §17: the contract's fee is a debt like a work order's).
    contracts: createContractService(facts, { timeZone }),
    billingSchedule: createBillingScheduleService(facts, { ledger, timeZone }),
  };

  // Packages with tables in the chain and no screen here are asked too: their rows may name a card.
  const caseFiles = createCaseFileService(data, { workflow });
  linked.movers = {
    subjects: [
      asset,
      stock,
      product,
      workOrders,
      services.attachments,
      services.communication,
      services.employees,
      services.scheduling,
      services.safekeeping,
      services.contracts,
      forms,
      createFollowupService({ context: data, triggers: [] }),
      createCommissionService(data, { staff: services.employees.staff }),
      caseFiles,
      createOpportunityService(data, { caseFiles }),
    ],
    accounts: [documents, treasury, services.billingSchedule],
  };

  const track = <T>(label: string, work: () => T): T => undo.track(label, work);
  /** Every bridged record's service by its id: a reference's display text and lookup. */
  const recordServices = new Map<string, RecordService>();
  return {
    engine,
    services,
    registry,
    isModuleOn,
    term,
    texts,
    timeZone,
    stylesheet,
    defaultFlow,
    workOrderPrefix,
    sectorReports: reports,
    track,
    emit,
    transaction: (work) => context.transaction(work),
    today,
    moment,
    onDay,
    again,
    bookedOn,
    isPastDelivered,
    actor: () => context.actor(),
    setting,
    vatRate,
    bridge: (definition, service) => {
      recordServices.set(definition.id, service);
      return serviceRecordOps(definition, service, {
        track,
        emit: (event, row) => {
          emit({ type: `service.${definition.id}.${event}`, id: row.id });
        },
        isModuleOn,
        // engine-kit names a record by its term (`{ term: "account" }`).
        text: (ref) =>
          typeof ref === "string" ? ref : term((ref as { term: string }).term),
        // The export and the import (ORTAK section 10): rows in savepoints, batches kept.
        transaction: (work) => context.transaction(work),
        batches: engine.serviceImports,
        refs: (record) => recordServices.get(record),
        timeZone,
      });
    },
  };
};

/** Refuses a record that is not there (any more). */
const notFound = (
  world: ServiceWorld,
  field?: string,
  reason = "notFound"
): never => {
  throw serviceError("NOT_FOUND", world.texts.notFound, {
    ...(field === undefined
      ? {}
      : { fields: [{ field, message: world.texts.notFound }] }),
    details: { reason },
  });
};

export type {
  CommissionPosting,
  JobMove,
  StatementSource,
  StaffCommission,
  ServiceTile,
  LabelData,
  NewTask,
  OutputProvider,
  PlanAssignment,
  SafekeepingPort,
  InvoiceRecipient,
  WorkOrderSummary,
  WorkOrderSummaryQuery,
  ServiceRegistry,
  ServiceServices,
  ServiceWorld,
  ServiceWorldOptions,
};
export { createServiceWorld, notFound, SYSTEM_ACTOR };
