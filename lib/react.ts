// The engine's screens, in the renderer: app-kit's record screens over the engine's channels.
export { createRefLookups } from "./react/record-client";
export type { ServiceRecordScreenProps } from "./react/screens";
export { SERVICE_RECORD_SCREENS, ServiceRecordScreen } from "./react/screens";
export type { ServiceBridge } from "./react/bridge";
export { desktopBridge, operationInvoke } from "./react/bridge";
export { Approvals } from "./react/approvals";
export { InvoicePanel, PeriodReport, WorkOrderInvoices } from "./react/billing";
export { ObjectPlans } from "./react/plans";
export type { Term } from "./react/terms";
export { TermsProvider, useTerm } from "./react/terms";
export { WorkOrderEditor } from "./react/work-order";
export { FormFieldEditor } from "./react/form-fields";
export type { PartLine } from "./react/part-stock";
export {
  PartStockPanel,
  PartsWaitingScreen,
  PurchaseOrdersScreen,
} from "./react/part-stock";
export { CashClose } from "./react/cash-close";
export { Commission } from "./react/commission";
export { Compare } from "./react/compare";
export { Dashboard } from "./react/dashboard";
export { Feedback } from "./react/feedback";
export { Recalls } from "./react/recalls";
export { Reports } from "./react/reports";
export { Intake } from "./react/intake";
export { DayPlan, Reschedule, WorkshopBoard } from "./react/planning";
export { Safekeeping, Uncollected } from "./react/safekeeping";
export { SETTINGS_SECTIONS, ServiceSettings } from "./react/settings";
export type { ServiceRoute } from "./react/shell";
export { ServiceShell } from "./react/shell";
