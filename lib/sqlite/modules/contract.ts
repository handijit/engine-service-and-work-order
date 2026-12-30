import { findsText } from "@handijitcom/engine-service-and-work-order";
import { addDays, daysBetween } from "@handijitcom/date";
import { OBJECT_ENTITY } from "@handijitcom/domain-asset";
import type { Contract, ScopeLine, Visit } from "@handijitcom/domain-contract";
import type { CalendarRule } from "@handijitcom/recurrence";
import { WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";
import type { WorkOrderEvent } from "@handijitcom/domain-work-order";
import {
  CONTRACT_KIND_OPTIONS,
  frequencyOfRule,
  monthLabel,
  monthsOf,
  PAYMENT_TERM_OPTIONS,
  periodRule,
  serviceError,
  VISIT_FREQUENCY_OPTIONS,
} from "@handijitcom/engine-service-and-work-order";
import type {
  ContractShownStatus,
  VisitFrequency,
} from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { shownCode } from "../object-card";
import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import { notFound, SYSTEM_ACTOR } from "../world";
import type { ServiceWorld } from "../world";

/** A contract as a polymorphic reference (section 0) and as a schedule's source. */
const CONTRACT_TYPE = "contract.contract";
/** A visit as a work order's origin. */
const VISIT_TYPE = "contract.visit";
/** An accrual line as the customer's ledger names its source (domain-billing-schedule). */
const ACCRUAL_TYPE = "billingschedule.accrual";
/** A renewal's follow-up task kind (`messaging`'s task). */
const RENEWAL_TASK = "contract.renewal";
/** How long a renewed term shows "Yenilendi" (ux section 3, green) before "Yürürlükte". */
const RENEWED_DAYS = 30;
/** The hour a visit's work order is planned at on its day (the day plan moves it). */
const VISIT_HOUR = "09:00";

const id = z.string().min(1);
const version = z.number().int().min(1);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const kurus = z.number().int().min(0);
const frequency = z.enum(
  VISIT_FREQUENCY_OPTIONS.map((option) => option.value) as [
    VisitFrequency,
    ...VisitFrequency[],
  ]
);
const text = (max: number) => z.string().trim().max(max);

/** The fields of a contract a screen writes (the new contract dialog, Düzenle). */
const contractFields = z.object({
  account: id,
  kind: z.enum(
    CONTRACT_KIND_OPTIONS.map((option) => option.value) as [string, ...string[]]
  ),
  startsOn: day,
  endsOn: day,
  amount: kurus,
  paymentTerms: z.enum(
    PAYMENT_TERM_OPTIONS.map((option) => option.value) as [string, ...string[]]
  ),
  increasePct2: z.number().int().min(0).max(100_000).nullable().optional(),
  renewalTaskDays: z.number().int().min(0).max(365).optional(),
  scopeNote: text(2000).optional(),
  outOfScopeNote: text(2000).optional(),
});

/** A list row of Sözleşmeler and a page's head. */
type ContractRow = {
  readonly id: string;
  readonly version: number;
  readonly code: string;
  readonly account: string;
  readonly customer: string;
  readonly kind: string;
  readonly startsOn: string;
  readonly endsOn: string;
  readonly remainingDays: number;
  /** The period fee (kuruş) and how it is paid. */
  readonly amount: number;
  readonly paymentTerms: string;
  /** domain-contract's status. */
  readonly status: string;
  /** What the list shows (ux section 3). */
  readonly shown: ContractShownStatus;
  /** What is open past its day on its accruals (kuruş). */
  readonly overdue: number;
  readonly objects: number;
  readonly nextVisit: string | null;
};

type AccrualRaw = {
  id: string;
  /** A schedule's line always has its period (`YYYY-MM`). */
  period: string;
  date: string;
  due_date: string;
  amount: number;
  open: number;
};

/**
 * The contract module (`contract`, section 5.2): a customer's maintenance contract with its term,
 * period fee and payment pattern (domain-contract), its scope (an object and how often it is
 * visited), its visits over the next 90 days, each with a planned work order on the contract's
 * coverage, and its fee's accrual lines (domain-billing-schedule) on the customer's ledger, posted
 * month by month by the user (`contract.accrual.run`, K7). The renewal scan opens a task on the
 * renewal's day and ends a contract past its end. Nothing here invoices: an accrual is a debt
 * (ORTAK §17).
 */
const contractOperations = (world: ServiceWorld): ModuleOps => {
  const { contracts, billingSchedule, party, workOrders, workflow } =
    world.services;
  const db = world.engine.context.db;

  const refuse = (
    code: "INVALID" | "WRONG_STATUS",
    reason: keyof typeof world.texts,
    field: string
  ): never => {
    const message = world.texts[reason] as string;
    throw serviceError(code, message, {
      fields: [{ field, message }],
      details: { reason },
    });
  };

  /** The next free number: SZ-000001 after the highest SZ- number in the file. */
  const nextCode = (): string => {
    const row = db
      .prepare(
        `SELECT MAX(CAST(SUBSTR(contract_no, 4) AS INTEGER)) AS last
           FROM contract_contract WHERE contract_no GLOB 'SZ-[0-9]*'`
      )
      .get() as { last: number | null };
    return `SZ-${String((row.last ?? 0) + 1).padStart(6, "0")}`;
  };

  const customerOf = (account: string): string =>
    (
      db
        .prepare(
          `SELECT c.name AS name FROM party_account a
             JOIN party_contact c ON c.id = a.contact_id WHERE a.id = ?`
        )
        .get(account) as { name: string }
    ).name;

  /** The accrual lines of a contract's fee, their open part on the ledger. */
  const accrualsOf = (contract: string): AccrualRaw[] =>
    db
      .prepare(
        `SELECT a.id AS id, a.period AS period, a.date AS date, a.due_date AS due_date,
            a.amount AS amount, COALESCE(o.open_amount, 0) AS open
           FROM billingschedule_accrual a
           LEFT JOIN party_open_item o ON o.movement_id = a.party_movement_id
          WHERE a.deleted_at IS NULL AND a.source_type = ? AND a.source_id = ?
            AND a.reversal_of IS NULL AND a.reversed_by IS NULL
          ORDER BY a.date, a.id`
      )
      .all(CONTRACT_TYPE, contract) as AccrualRaw[];

  const overdueOf = (contract: string, today: string): number =>
    accrualsOf(contract)
      .filter((line) => line.due_date < today)
      .reduce((sum, line) => sum + line.open, 0);

  /** What the list shows of a contract (ux section 3): its trouble first. */
  const shownOf = (
    contract: Contract,
    overdue: number,
    today: string
  ): ContractShownStatus => {
    switch (contract.status) {
      case "ended":
      case "terminated":
      case "not_renewed":
        return contract.status;
      case "active": {
        if (overdue > 0) return "overdue";
        if (contract.remainingDays <= contract.renewalTaskDays)
          return "renewal_due";
        const renewed =
          contract.termStartsOn !== contract.startsOn &&
          daysBetween(contract.termStartsOn, today) < RENEWED_DAYS &&
          contract.termStartsOn <= today;
        return renewed ? "renewed" : "active";
      }
      default:
        return "draft";
    }
  };

  const rowOf = (contract: Contract): ContractRow => {
    const today = world.today();
    const overdue = overdueOf(contract.id, today);
    const scope = contracts.scope.list(contract.id);
    const next = db
      .prepare(
        `SELECT MIN(due_on) AS next FROM contract_visit
          WHERE contract_id = ? AND deleted_at IS NULL AND status = 'planned' AND due_on >= ?`
      )
      .get(contract.id, today) as { next: string | null };
    return {
      id: contract.id,
      version: contract.version,
      code: contract.contractNo as string,
      account: contract.accountId,
      customer: customerOf(contract.accountId),
      kind: contract.kind,
      startsOn: contract.startsOn,
      endsOn: contract.endsOn,
      remainingDays: contract.remainingDays,
      amount: contract.amount as number,
      paymentTerms: contract.paymentTerms as string,
      status: contract.status,
      shown: shownOf(contract, overdue, today),
      overdue,
      objects: scope.length,
      nextVisit: next.next,
    };
  };

  const contractOf = (contractId: string): Contract => {
    try {
      return contracts.contracts.get(contractId);
    } catch {
      return notFound(world, "id", "contractNotFound");
    }
  };

  /** The work type a scope line's visit takes: the object type's, else the first maintenance one. */
  const visitWorkType = (objectType: string): string => {
    const byType = world.setting("contract.visitWorkTypes") as Record<
      string,
      string
    >;
    const maintenance = world.setting("maintenance.workTypes") as string[];
    return byType[objectType] ?? maintenance[0] ?? "";
  };

  type ScopeObject = {
    readonly id: string;
    readonly code: string;
    readonly name: string;
    readonly type: string;
    readonly owner: string;
    readonly isLive: number;
  };
  /** The object of a line already there; one deleted since is still named by the contract. */
  const coveredObject = (object: string): ScopeObject | undefined =>
    db
      .prepare(
        `SELECT o.id AS id, o.code AS code, o.name AS name, t.code AS type,
            o.deleted_at IS NULL AS isLive,
            COALESCE((SELECT s.party_id FROM asset_ownership s
              WHERE s.object_id = o.id AND s.role = 'owner' AND s.deleted_at IS NULL
                AND s.to_date IS NULL ORDER BY s.from_date DESC LIMIT 1), '') AS owner
           FROM asset_object o JOIN asset_type t ON t.id = o.type_id
          WHERE o.id = ?`
      )
      .get(object) as ScopeObject | undefined;
  const objectOf = (object: string): ScopeObject => {
    const found = coveredObject(object);
    return found?.isLive === 1
      ? found
      : notFound(world, "object", "objectNotFound");
  };

  /** A scope line for an object of the contract's customer, visited by `frequency` from `start`. */
  const addScope = (input: {
    readonly contract: Contract;
    readonly object: string;
    readonly frequency: VisitFrequency;
    readonly start: string;
    readonly note?: string;
  }): ScopeLine => {
    const object = objectOf(input.object);
    // The scope is the customer's own: a visit to another's would be free on this contract.
    if (object.owner !== input.contract.accountId)
      refuse("INVALID", "contractObjectOwner", "object");
    const serviceCode = visitWorkType(object.type);
    if (serviceCode === "")
      refuse("INVALID", "contractVisitWorkType", "object");
    return contracts.scope.save({
      contractId: input.contract.id,
      subject: { type: OBJECT_ENTITY, id: object.id },
      serviceCode,
      frequencyRule: periodRule(
        monthsOf(VISIT_FREQUENCY_OPTIONS, input.frequency) as number,
        input.start,
        true
      ),
      note: input.note ?? null,
    });
  };

  const typeIdOf = (code: string): string | null =>
    (
      db
        .prepare(
          "SELECT id FROM workorder_type WHERE code = ? AND deleted_at IS NULL"
        )
        .get(code) as { id: string } | undefined
    )?.id ?? null;

  /**
   * The new visits of the horizon, each with its planned work order on the contract's coverage
   * (section 5.2 `contract.visits.generate`): what the contract covers is not charged again
   * (the payer split's `contract`, section 5.2 billing).
   */
  const generate = (contractId?: string): number => {
    const run = contracts.visits.generate(
      contractId === undefined ? {} : { contractId }
    );
    for (const visit of run.created) openWorkOrder(visit);
    return run.created.length;
  };

  const openWorkOrder = (visit: Visit): void => {
    const scope = contracts.scope.get(visit.scopeLineId);
    const contract = contracts.contracts.get(visit.contractId);
    const typeId = typeIdOf(scope.serviceCode);
    if (typeId === null) return;
    const order = workOrders.createWorkOrder({
      typeId,
      customerAccountId: contract.accountId,
      objectType: OBJECT_ENTITY,
      objectId: scope.subject.id,
      complaint: world.texts.contractVisitComplaint.replace(
        "{code}",
        contract.contractNo as string
      ),
      plannedStart: `${visit.dueOn}T${VISIT_HOUR}`,
      originType: VISIT_TYPE,
      originId: visit.id,
      coverage: { type: "contract", reference: contract.contractNo as string },
    });
    contracts.visits.linkWorkOrder(visit.id, {
      type: WORK_ORDER_TYPE,
      id: order.id,
    });
  };

  /**
   * The open work orders of a contract's cancelled visits (a scope line removed, the contract
   * closed) are cancelled with them; one already at work stays the shop's to finish.
   */
  const cancelOrdersOf = (contractId: string): void => {
    const orders = db
      .prepare(
        `SELECT w.id AS id, w.version AS version FROM contract_visit v
           JOIN workorder_work_order w ON w.id = v.work_order_id
          WHERE v.contract_id = ? AND v.deleted_at IS NULL AND v.status = 'cancelled'
            AND w.deleted_at IS NULL AND w.status IN ('open', 'planned')
          ORDER BY w.id`
      )
      .all(contractId) as { id: string; version: number }[];
    for (const order of orders)
      workflow.transition(SYSTEM_ACTOR, {
        subjectType: WORK_ORDER_TYPE,
        subjectId: order.id,
        transition: "cancel",
        version: order.version,
        reason: world.texts.contractVisitDropped,
      });
  };

  /**
   * The fee's schedule: one accrual per period of its payment pattern, within its term; paused
   * (nothing more is charged) when the contract has no fee or is no longer in force.
   */
  const ensureSchedule = (contract: Contract): void => {
    const months = monthsOf(
      PAYMENT_TERM_OPTIONS,
      contract.paymentTerms as string
    );
    const amount = contract.amount as number;
    const found = billingSchedule.listSchedules({
      sourceType: CONTRACT_TYPE,
      sourceId: contract.id,
    })[0];
    const description = world.texts.contractAccrual.replace(
      "{code}",
      contract.contractNo as string
    );
    if (months !== null && amount > 0 && contract.status === "active") {
      billingSchedule.saveSchedule({
        ...(found === undefined
          ? {}
          : { id: found.id, version: found.version }),
        accountId: contract.accountId as never,
        sourceType: CONTRACT_TYPE,
        sourceId: contract.id,
        amount: amount as never,
        rule: periodRule(months, contract.termStartsOn, false),
        startsOn: contract.termStartsOn,
        endsOn: contract.endsOn,
        proration: "none",
        status: "active",
        description,
      });
      return;
    }
    if (found === undefined) return;
    billingSchedule.saveSchedule({
      id: found.id,
      version: found.version,
      accountId: found.accountId,
      sourceType: CONTRACT_TYPE,
      sourceId: contract.id,
      amount: found.amount,
      rule: found.rule,
      startsOn: found.startsOn,
      endsOn: contract.endsOn,
      proration: "none",
      status: "paused",
      description,
    });
  };

  /** Takes an accrual line back from what the customer owes, on the day it is taken back. */
  const removeDebt = (line: string): void => {
    billingSchedule.reverseAccrual(
      line as never,
      world.texts.contractDebtRemoved
    );
  };

  /** A month's last day (`YYYY-MM` → `YYYY-MM-31`, `-30`, `-29`, `-28`). */
  const monthEnd = (value: string): string =>
    addDays(`${monthAfter(value)}-01`, -1);
  const monthAfter = (value: string): string => {
    const [year, index] = value.split("-").map(Number) as [number, number];
    return index === 12
      ? `${String(year + 1)}-01`
      : `${String(year)}-${String(index + 1).padStart(2, "0")}`;
  };

  /** The contracts in force with a fee: their schedules, for a month's accrual run. */
  const schedulesInForce = (): string[] =>
    (
      db
        .prepare(
          `SELECT s.id AS id FROM billingschedule_schedule s
             JOIN contract_contract c ON c.id = s.source_id
            WHERE s.deleted_at IS NULL AND s.source_type = ? AND s.status = 'active'
              AND c.deleted_at IS NULL AND c.status = 'active'
            ORDER BY c.contract_no`
        )
        .all(CONTRACT_TYPE) as { id: string }[]
    ).map((row) => row.id);

  const accrualPreview = (period: string) => {
    const scheduleIds = schedulesInForce();
    const lines =
      scheduleIds.length === 0
        ? []
        : billingSchedule
            .previewSchedules({ upTo: monthEnd(period), scheduleIds })
            .filter((line) => !line.exists);
    const rows = lines.map((line) => {
      const schedule = billingSchedule.getSchedule(line.scheduleId);
      const contract = contracts.contracts.get(schedule.sourceId as string);
      return {
        contract: contract.id,
        code: contract.contractNo as string,
        account: contract.accountId,
        customer: customerOf(contract.accountId),
        period: line.period,
        periodStart: line.periodStart,
        dueOn: line.dueDate,
        amount: line.amount as number,
      };
    });
    return {
      period,
      label: monthLabel(period),
      rows,
      total: rows.reduce((sum, row) => sum + row.amount, 0),
    };
  };

  // A visit's work order done (completed, handed over or closed) marks the visit done on that
  // day; one cancelled leaves it planned without a work order, so the next run plans it again.
  world.engine.context.events.on(
    "workorder.work_order.transitioned",
    (raised) => {
      const event = raised as unknown as Extract<
        WorkOrderEvent,
        { type: "workorder.work_order.transitioned" }
      >;
      if (event.to !== "completed" && event.to !== "cancelled") return;
      const origin = db
        .prepare(
          "SELECT origin_type, origin_id FROM workorder_work_order WHERE id = ?"
        )
        .get(event.workOrderId) as {
        origin_type: string | null;
        origin_id: string | null;
      };
      if (origin.origin_type !== VISIT_TYPE) return;
      const visit = contracts.visits.get(origin.origin_id as string);
      if (visit.status !== "planned") return;
      if (event.to === "completed")
        contracts.visits.complete(visit.id, { on: world.today() });
      else
        contracts.visits.cancel(visit.id, {
          reason: world.texts.contractVisitCancelled,
        });
    }
  );

  const list = z
    .object({
      status: z.array(z.string()).optional(),
      account: id.optional(),
      search: z.string().optional(),
    })
    .optional();

  const ops = operationTable(world, "contract", {
    "contract.list": operation({
      input: list,
      run: (input) => {
        const rows = contracts.contracts
          .list({
            ...(input?.account === undefined
              ? {}
              : { accountId: input.account }),
          })
          .map(rowOf);
        const shown = rows.filter(
          (row) =>
            (input?.status === undefined || input.status.includes(row.shown)) &&
            findsText([row.code, row.customer], input?.search ?? "")
        );
        shown.sort((a, b) => b.code.localeCompare(a.code));
        return { rows: shown, total: shown.length };
      },
    }),
    "contract.counts": operation({
      input: z.object({}).optional(),
      run: () => {
        const counts: Record<string, number> = { all: 0 };
        for (const contract of contracts.contracts.list()) {
          const row = rowOf(contract);
          counts[row.shown] = (counts[row.shown] ?? 0) + 1;
          counts.all = (counts.all as number) + 1;
        }
        return counts;
      },
    }),
    "contract.get": operation({
      input: z.object({ id }),
      run: ({ id: contractId }) => {
        const contract = contractOf(contractId);
        const today = world.today();
        const scope = contracts.scope.list(contract.id).map((line) => {
          const object = coveredObject(line.subject.id) as ScopeObject;
          return {
            id: line.id,
            version: line.version,
            object: object.id,
            objectCode: shownCode(world, object.id, object.code),
            objectName: object.name,
            frequency: frequencyOfRule(line.frequencyRule),
            start: (line.frequencyRule as CalendarRule).start,
            workType:
              (
                db
                  .prepare(
                    "SELECT name FROM workorder_type WHERE code = ? AND deleted_at IS NULL"
                  )
                  .get(line.serviceCode) as { name: string } | undefined
              )?.name ?? line.serviceCode,
            note: line.note ?? "",
          };
        });
        const visits = contracts.visits
          .list({ contractId: contract.id })
          .map((visit) => {
            // A visit of a line taken out of the scope still names its object.
            const line = db
              .prepare(
                "SELECT subject_id AS object FROM contract_scope_line WHERE id = ?"
              )
              .get(visit.scopeLineId) as { object: string };
            const object = coveredObject(line.object) as ScopeObject;
            const order =
              visit.workOrder === null
                ? null
                : (db
                    .prepare(
                      "SELECT id, code, status FROM workorder_work_order WHERE id = ?"
                    )
                    .get(visit.workOrder.id) as {
                    id: string;
                    code: string;
                    status: string;
                  });
            return {
              id: visit.id,
              dueOn: visit.dueOn,
              holiday: visit.holiday,
              status: visit.status,
              doneOn: visit.doneOn,
              object: object.id,
              objectCode: shownCode(world, object.id, object.code),
              objectName: object.name,
              workOrder: order,
            };
          })
          .sort((a, b) => a.dueOn.localeCompare(b.dueOn));
        const accruals = accrualsOf(contract.id).map((line) => ({
          id: line.id,
          period: line.period,
          label: monthLabel(line.period),
          date: line.date,
          dueOn: line.due_date,
          amount: line.amount,
          open: line.open,
        }));
        return {
          ...rowOf(contract),
          increasePct2: contract.increasePct2,
          renewalTaskDays: contract.renewalTaskDays,
          termStartsOn: contract.termStartsOn,
          scopeNote: contract.scopeNote ?? "",
          outOfScopeNote: contract.outOfScopeNote ?? "",
          terminatedOn: contract.terminatedOn,
          terminationReason: contract.terminationReason ?? "",
          lostReason: contract.lostReason ?? "",
          lostTo: contract.lostTo ?? "",
          today,
          scope,
          visits,
          accruals,
        };
      },
    }),
    "contract.save": operation({
      // A change names its contract first: an object schema drops the keys it does not know.
      input: z.union([
        contractFields.extend({ id, version }),
        contractFields.extend({
          // A new contract covers these objects of the customer, visited this often.
          objects: z.array(id).max(200).optional(),
          frequency: frequency.optional(),
        }),
      ]),
      undo: "Sözleşme kaydedildi",
      run: (input) => {
        if (input.endsOn < input.startsOn)
          refuse("INVALID", "contractEndBeforeStart", "endsOn");
        if (party.accounts.get(input.account as never) === null)
          notFound(world, "account", "accountNotFound");
        const fields = {
          kind: input.kind,
          accountId: input.account,
          title: null,
          currency: "TRY",
          amount: input.amount,
          paymentTerms: input.paymentTerms,
          startsOn: input.startsOn,
          endsOn: input.endsOn,
          renewalTaskDays: input.renewalTaskDays ?? 30,
          increasePct2: input.increasePct2 ?? null,
          scopeNote: input.scopeNote ?? null,
          outOfScopeNote: input.outOfScopeNote ?? null,
        };
        if ("id" in input) {
          const previous = contractOf(input.id);
          // A term in force moves only by a renewal or an ending (Yenile, Feshet).
          if (
            previous.status === "active" &&
            (input.startsOn !== previous.startsOn ||
              input.endsOn !== previous.endsOn)
          )
            refuse("WRONG_STATUS", "contractTermLocked", "endsOn");
          // Made over to another customer, it cannot keep covering the first one's objects.
          if (
            input.account !== previous.accountId &&
            contracts.scope
              .list(previous.id)
              .some(
                ({ subject }) =>
                  coveredObject(subject.id)?.owner !== input.account
              )
          )
            refuse("INVALID", "contractObjectOwner", "account");
          const saved = contracts.contracts.save({
            ...fields,
            id: input.id,
            version: input.version,
            contractNo: previous.contractNo,
          });
          // The fee of a contract in force follows the change; its visits too.
          if (saved.status === "active") {
            ensureSchedule(saved);
            generate(saved.id);
          }
          return { id: saved.id };
        }
        const saved = contracts.contracts.save({
          ...fields,
          contractNo: nextCode(),
          status: "draft",
        });
        for (const object of input.objects ?? [])
          addScope({
            contract: saved,
            object,
            frequency: input.frequency ?? "yearly",
            start: input.startsOn,
          });
        return { id: saved.id };
      },
    }),
    "contract.activate": operation({
      input: z.object({ id, version }),
      undo: "Sözleşme yürürlüğe alındı",
      run: ({ id: contractId, version: read }) => {
        const contract = contracts.contracts.setStatus(contractId, {
          status: "active",
          version: read,
        });
        ensureSchedule(contract);
        return { visits: generate(contract.id) };
      },
    }),
    "contract.scope.add": operation({
      input: z.object({
        contract: id,
        object: id,
        frequency,
        start: day.optional(),
        note: text(500).optional(),
      }),
      undo: "Kapsama eklendi",
      run: (input) => {
        const contract = contractOf(input.contract);
        const line = addScope({
          contract,
          object: input.object,
          frequency: input.frequency,
          start: input.start ?? contract.termStartsOn,
          ...(input.note === undefined ? {} : { note: input.note }),
        });
        if (contract.status === "active") generate(contract.id);
        return { id: line.id };
      },
    }),
    "contract.scope.remove": operation({
      input: z.object({ id, version }),
      undo: "Kapsam satırı silindi",
      run: ({ id: lineId, version: read }) => {
        const { contractId } = contracts.scope.get(lineId);
        contracts.scope.remove(lineId, read);
        cancelOrdersOf(contractId);
        return {};
      },
    }),
    "contract.renew": operation({
      input: z.object({
        id,
        endsOn: day,
        amount: kurus.optional(),
        increasePct2: z.number().int().min(0).max(100_000).optional(),
      }),
      undo: "Sözleşme yenilendi",
      run: ({ id: contractId, endsOn, amount, increasePct2 }) => {
        const contract = contractOf(contractId);
        if (endsOn <= contract.endsOn)
          refuse("INVALID", "contractRenewEnd", "endsOn");
        contracts.contracts.renew(contractId, {
          endsOn,
          ...(amount === undefined ? {} : { amount }),
          ...(increasePct2 === undefined ? {} : { increasePct2 }),
        });
        const renewed = contracts.contracts.get(contractId);
        ensureSchedule(renewed);
        generate(renewed.id);
        return {};
      },
    }),
    "contract.terminate": operation({
      input: z.object({
        id,
        version,
        reason: text(500).min(1),
        on: day.optional(),
        /** What it wrote on the customer's debt and nobody paid any of goes with it. */
        removeDebt: z.boolean().optional(),
      }),
      undo: "Sözleşme feshedildi",
      run: ({ id: contractId, version: read, reason, on, ...said }) => {
        const contract = contracts.contracts.setStatus(contractId, {
          status: "terminated",
          reason,
          version: read,
          ...(on === undefined ? {} : { on }),
        });
        ensureSchedule(contract);
        cancelOrdersOf(contract.id);
        if (said.removeDebt === true)
          for (const line of accrualsOf(contract.id))
            if (line.open === line.amount) removeDebt(line.id);
        return {};
      },
    }),
    "contract.markLost": operation({
      input: z.object({
        id,
        version,
        reason: text(500).min(1),
        lostTo: text(200).min(1),
      }),
      undo: "Sözleşme yenilenmedi",
      run: ({ id: contractId, version: read, reason, lostTo }) => {
        const contract = contracts.contracts.markLost(contractId, {
          reason,
          lostTo,
          version: read,
        });
        ensureSchedule(contract);
        cancelOrdersOf(contract.id);
        return {};
      },
    }),
    "contract.remove": operation({
      input: z.object({ id, version }),
      undo: "Sözleşme silindi",
      run: ({ id: contractId, version: read }) => {
        contracts.contracts.remove(contractId, read);
        return {};
      },
    }),
    "contract.visits.generate": operation({
      input: z.object({ contract: id.optional() }).optional(),
      write: true,
      run: (input) => ({ created: generate(input?.contract) }),
    }),
    "contract.renewal.scan": operation({
      input: z.object({}).optional(),
      write: true,
      run: () => {
        const today = world.today();
        // A contract past its end that nobody renewed has ended.
        let ended = 0;
        for (const contract of contracts.contracts.list({ status: "active" }))
          if (contract.endsOn < today) {
            const closed = contracts.contracts.setStatus(contract.id, {
              status: "ended",
              version: contract.version,
            });
            ensureSchedule(closed);
            cancelOrdersOf(closed.id);
            ended += 1;
          }
        // The reminders are nobody's: they do not stop a merge from being taken back.
        const tasks = party.contacts.derived(() => {
          const scan = contracts.contracts.scanRenewals(today);
          // `messaging` is a module `contract` requires: its task registry is there.
          const add = world.registry.tasks.add as NonNullable<
            typeof world.registry.tasks.add
          >;
          for (const obligation of scan.created) {
            const contract = contracts.contracts.get(obligation.contractId);
            const task = add({
              title: world.texts.contractRenewalTask
                .replace("{code}", contract.contractNo as string)
                .replace("{customer}", customerOf(contract.accountId)),
              kind: RENEWAL_TASK,
              subjectType: CONTRACT_TYPE,
              subjectId: contract.id,
              assignee: "system",
              due: obligation.dueOn,
            });
            contracts.obligations.linkTask(obligation.id, {
              type: "reminder.task",
              id: task,
            });
          }
          return scan.created.length;
        });
        return { tasks, ended };
      },
    }),
    "contract.accrual.preview": operation({
      input: z.object({ period: month.optional() }).optional(),
      run: (input) =>
        accrualPreview(input?.period ?? world.today().slice(0, 7)),
    }),
    "contract.accrual.remove": operation({
      input: z.object({ id }),
      write: true,
      run: ({ id: line }) => {
        removeDebt(line);
        return {};
      },
    }),
    "contract.accrual.run": operation({
      input: z.object({ period: month.optional() }).optional(),
      write: true,
      run: (input) => {
        const period = input?.period ?? world.today().slice(0, 7);
        const scheduleIds = schedulesInForce();
        if (scheduleIds.length === 0) return { created: 0, total: 0, period };
        const run = billingSchedule.runSchedules({
          upTo: monthEnd(period),
          scheduleIds: scheduleIds as never,
        });
        return {
          created: run.created.length,
          total: run.created.reduce(
            (sum, line) => sum + (line.amount as number),
            0
          ),
          period,
        };
      },
    }),
  });

  // The customer's statement names an accrual by its contract and month (ORTAK §17).
  world.registry.statementSources.set(ACCRUAL_TYPE, (accrual) => {
    const line = db
      .prepare(
        `SELECT a.period AS period, c.id AS contract, c.contract_no AS code
           FROM billingschedule_accrual a JOIN contract_contract c ON c.id = a.source_id
          WHERE a.id = ?`
      )
      // Every accrual line of the engine is a contract's fee (its schedule's source).
      .get(accrual) as { period: string; contract: string; code: string };
    const month = monthLabel(line.period);
    return {
      document: "contract",
      documentId: line.contract,
      number: `${line.code} · ${month}`,
      label: world.texts.statementContract
        .replace("{code}", line.code)
        .replace("{month}", month),
      type: world.texts.statementContractType,
      no: line.code,
      description: month,
    };
  });

  return ops;
};

export { ACCRUAL_TYPE, CONTRACT_TYPE, contractOperations, VISIT_TYPE };
