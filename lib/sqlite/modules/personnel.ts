import {
  EMPLOYEE_RECORD_TYPES,
  EMPLOYEE_TEXTS,
  EXPENSE_TYPES,
  monthOf,
  shiftMonth,
} from "@handijitcom/domain-employee";
import type {
  LedgerEntry,
  LedgerEntryInput,
  LedgerMonth,
  Staff,
  StaffRow,
} from "@handijitcom/domain-employee";
import {
  optionLabel,
  serviceError,
  STAFF_ENTRY_LABELS,
  STAFF_EXPENSE_TYPE_OPTIONS,
  STAFF_PAYMENT_METHOD_OPTIONS,
  STAFF_STATEMENT_TEMPLATE,
} from "@handijitcom/engine-service-and-work-order";
import type { StaffEntryKind } from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { lineFigures } from "../finished-jobs";
import { ACCEPT, operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import { notFound } from "../world";
import type { ServiceWorld } from "../world";
import { moneyAccount } from "./billing";
import { PERSON } from "./staff";

const id = z.string().min(1);
const version = z.number().int().min(1);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
/** An amount in kuruş above zero, at most 1 billion lira (domain-employee's limit). */
const amount = z.number().int().positive().max(100_000_000_000);
const method = z.enum(["cash", "transfer"]);
const text = z.string().trim().max(500);
const dayText = (value: string): string => value.split("-").reverse().join(".");

/**
 * The source of a prim entry: a person's statement of an approved period (domain-commission's
 * `statement.get(period, staff)`), named `<period>:<staff>`. One live entry per source.
 */
const COMMISSION_STATEMENT = "commission.statement";
/** The treasury category of the staff's payments and the business's staff costs. */
const STAFF_CATEGORY = "Personel";
/** The most entries a page of domain-employee's history gives. */
const PAGE = 500;
/** The most months an account is read over (domain-employee's `ledger.months` limit). */
const MAX_MONTHS = 240;

/** The days of an account: a month, two days (either left open), or every day there was. */
type AccountDays = {
  readonly month?: string | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
};
/** What adds to what a person is owed, and what takes it down (domain-employee's `TOTAL_OF`). */
const ENTITLEMENTS: readonly StaffEntryKind[] = [
  "salary",
  "commission",
  "own_expense",
  "adjustment",
];
const PAYMENTS: readonly StaffEntryKind[] = ["advance", "salary_payment"];

/** A movement of a person's account as the Hesap tab and the statement list it. */
type StaffLedgerRow = {
  /** The entry's id; null for the month's accrued salary, which is not an entry. */
  readonly id: string | null;
  readonly version: number | null;
  readonly kind: StaffEntryKind;
  readonly kindLabel: string;
  readonly date: string;
  readonly month: string;
  readonly description: string;
  readonly expenseType: string;
  readonly paymentMethod: string | null;
  /** Kuruş as entered (an adjustment's is signed; a row that cancels one has the opposite). */
  readonly amount: number;
  /** What it does to what the person is owed: + entitlement, - paid, 0 a staff cost. */
  readonly signed: number;
  /** What the person is owed after it (kalan alacak). */
  readonly remaining: number;
  /**
   * A prim entry comes from its approved month and is never removed here; one cancelled is cancelled
   * once, and the row that cancels it stays.
   */
  readonly isRemovable: boolean;
};

/** What an entry is; the shop writes no chair rent and no tip (domain-employee's other kinds). */
const kindOf = ({ kind }: LedgerEntry): StaffEntryKind =>
  kind as StaffEntryKind;

/** A movement's name on the row that cancels it ("Avans / ara ödeme iptali"). */
const cancelledLabel = (entry: LedgerEntry): string =>
  EMPLOYEE_TEXTS.account.cancelled.replace(
    "{kind}",
    STAFF_ENTRY_LABELS[kindOf(entry)]
  );

/**
 * Personel (`personnel`, 7.0; program-docs `ux/oto-servis.md` section 1.1): each person's one
 * account over domain-employee's ledger. The month's net salary is accrued (never entered); an
 * approved prim month, the person's own job expenses and the signed corrections add to what they
 * are owed; advances, partial and salary payments take it down. Every payment and every expense
 * the business pays goes out of the till (Nakit, in its open session) or the single "Banka"
 * account (Havale) through billing's `moneyAccount`, as a domain-treasury `expense` movement
 * whose id the entry keeps; the person's own expense moves no money. Removing an entry reverses
 * its movement with a counter-movement (domain-treasury's `takeBack`: one of a closed till day comes back today); an
 * entry of an earlier day stays on it and a row of today takes it back (domain-employee's
 * `ledger.remove`), one of today goes. An entry is never
 * edited in place (Düzelt is its own signed entry). A prim entry is the approved period's, posted
 * once per person and period (`ledgerSourceTaken`), and removed only with its period, which
 * domain-commission locks once approved.
 */
const personnelOperations = (world: ServiceWorld): ModuleOps => {
  const { employees, party, scheduling, treasury } = world.services;
  const { ledger } = employees;

  const thisMonth = (): string => monthOf(world.today());
  const requiredStaff = (staffId: string): Staff =>
    employees.staff.get(staffId) ?? notFound(world, "staff", "staffNotFound");
  const requiredEntry = (entryId: string): LedgerEntry =>
    ledger.get(entryId) ?? notFound(world, "id", "ledgerEntryNotFound");

  /** Every live entry of a person, oldest first (domain-employee pages them newest first). */
  const entriesOf = (staffId: string): LedgerEntry[] => {
    const { total } = ledger.entries({ staffId, limit: 1 });
    const rows = Array.from(
      { length: Math.ceil(total / PAGE) },
      (_, page) =>
        ledger.entries({ staffId, offset: page * PAGE, limit: PAGE }).rows
    ).flat();
    return rows.sort(
      (a, b) =>
        a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt)
    );
  };

  /** The first month a person's account has anything in: a salary, an entry or the joining. */
  const firstMonthOf = (staffId: string, entries: readonly LedgerEntry[]) => {
    const card = requiredStaff(staffId);
    const months = [
      ...ledger.salaries(staffId).map((salary) => salary.validFrom),
      ...entries.map((entry) => entry.month),
      ...(card.hiredOn === null ? [] : [monthOf(card.hiredOn)]),
    ].sort();
    return months[0] ?? thisMonth();
  };

  /** What a person is owed at the end of a month (every month before it included). */
  const remainingAt = (staffId: string, at: string): number =>
    ledger.balance({ staffId, month: at }).remaining;

  /**
   * A person's movements of a month, or from the start (`month` null), oldest first with the
   * running remaining: the month's accrued salary on its first day, then the entries counted in
   * it. `opening` is what was carried in.
   */
  const ledgerOf = (staffId: string, chosen: string | null) => {
    const entries = entriesOf(staffId);
    const last = [thisMonth(), ...entries.map((entry) => entry.month)]
      .sort()
      .at(-1) as string;
    const from = chosen ?? firstMonthOf(staffId, entries);
    const to = chosen ?? last;
    const first =
      monthsBetween(from, to) > MAX_MONTHS
        ? shiftMonth(to, 1 - MAX_MONTHS)
        : from;
    const months = ledger.months({ staffId, from: first, to });
    // What was carried into the first month shown (0 before anything was owed).
    const opening = remainingAt(staffId, shiftMonth(first, -1));
    const shown = new Set(months.map((row) => row.month));
    const salaries: Omit<StaffLedgerRow, "remaining">[] = months
      .filter((row) => row.salary !== 0)
      .map((row) => ({
        id: null,
        version: null,
        kind: "salary",
        kindLabel: STAFF_ENTRY_LABELS.salary,
        date: `${row.month}-01`,
        month: row.month,
        description: "",
        expenseType: "",
        paymentMethod: null,
        amount: row.salary,
        signed: row.salary,
        isRemovable: false,
      }));
    const moves: Omit<StaffLedgerRow, "remaining">[] = entries
      .filter((entry) => shown.has(entry.month))
      .map((entry) => ({
        id: entry.id,
        version: entry.version,
        kind: kindOf(entry),
        kindLabel:
          entry.reversalOf === null
            ? STAFF_ENTRY_LABELS[kindOf(entry)]
            : cancelledLabel(entry),
        date: entry.date,
        month: entry.month,
        description: entry.description,
        expenseType: optionLabel(STAFF_EXPENSE_TYPE_OPTIONS, entry.expenseType),
        paymentMethod:
          entry.paymentMethod === null
            ? null
            : optionLabel(STAFF_PAYMENT_METHOD_OPTIONS, entry.paymentMethod),
        amount: entry.amount,
        signed: entry.effect,
        isRemovable:
          entry.kind !== "commission" &&
          entry.reversalOf === null &&
          entry.reversedBy === null,
      }));
    // Within a month the salary comes first (on its first day), then the entries by their day;
    // every entry the engine writes counts in its day's month. The sort keeps the entries' order.
    const placed = [...salaries, ...moves].sort(
      (a, b) =>
        a.month.localeCompare(b.month) ||
        Number(b.id === null) - Number(a.id === null) ||
        a.date.localeCompare(b.date)
    );
    let remaining = opening;
    const rows: StaffLedgerRow[] = placed.map((row) => {
      remaining += row.signed;
      return { ...row, remaining };
    });
    const totals = months.reduce(
      (sum, row) => ({
        entitlement: sum.entitlement + row.entitlement,
        paid: sum.paid + row.paid,
        businessExpenses: sum.businessExpenses + row.businessExpenses,
      }),
      { entitlement: 0, paid: 0, businessExpenses: 0 }
    );
    return {
      month: chosen,
      from: first,
      to,
      opening,
      rows,
      totals: { ...totals, remaining },
    };
  };

  /**
   * The account between two days, either left open: the same movements in the order of their days,
   * `opening` what the days before them left. Whole and single months are the month's own.
   */
  const accountOf = (
    staffId: string,
    { month: chosen, from, to }: AccountDays
  ) => {
    if (chosen !== undefined) return ledgerOf(staffId, chosen);
    const every = ledgerOf(staffId, null);
    if (from === undefined && to === undefined) return every;
    const start = from ?? "";
    const end = to ?? "9999-12-31";
    let remaining = every.opening;
    const placed = [...every.rows]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((row) => {
        remaining += row.signed;
        return { ...row, remaining };
      });
    const rows = placed.filter(({ date }) => date >= start && date <= end);
    const opening =
      placed.filter(({ date }) => date < start).at(-1)?.remaining ??
      every.opening;
    const sum = (
      of: readonly StaffEntryKind[],
      value: (row: StaffLedgerRow) => number
    ): number =>
      rows
        .filter(({ kind }) => of.includes(kind))
        .reduce((total, row) => total + value(row), 0);
    return {
      month: null,
      from: from ?? `${every.from}-01`,
      to: to ?? world.today(),
      opening,
      rows,
      totals: {
        entitlement: sum(ENTITLEMENTS, ({ signed }) => signed),
        paid: sum(PAYMENTS, ({ signed }) => -signed),
        businessExpenses: sum(["business_expense"], ({ amount }) => amount),
        remaining: rows.at(-1)?.remaining ?? opening,
      },
    };
  };

  /** A month's figures of a person: that month's entitlement and payments, what is left. */
  const figuresOf = (staffId: string, at: string) => {
    // domain-employee answers every month asked, an empty one with zeros.
    const [row] = ledger.months({ staffId, from: at, to: at }) as [LedgerMonth];
    return {
      month: at,
      entitlement: row.entitlement,
      paid: row.paid,
      businessExpenses: row.businessExpenses,
      remaining: remainingAt(staffId, at),
      carried: remainingAt(staffId, shiftMonth(at, -1)),
    };
  };

  /**
   * The movement of money a payment or a business expense makes: out of the till (Nakit) or the
   * bank (Havale), in the category "Personel", named by the movement and the person.
   */
  const postMovement = (
    entry: LedgerEntry,
    accept: readonly string[]
  ): string => {
    const paid = entry.paymentMethod === "cash" ? "cash" : "wire_transfer";
    const label = STAFF_ENTRY_LABELS[kindOf(entry)];
    return treasury.recordMovement({
      accountId: moneyAccount(world, paid),
      kind: "expense",
      amount: entry.amount as never,
      date: entry.date,
      method: paid,
      partyName: entry.staffName,
      category: STAFF_CATEGORY,
      description: [
        world.texts.staffPaymentNote
          .replace("{kind}", label)
          .replace("{name}", entry.staffName),
        entry.expenseType === ""
          ? ""
          : optionLabel(STAFF_EXPENSE_TYPE_OPTIONS, entry.expenseType),
        entry.description,
      ]
        .filter((part) => part !== "")
        .join(" · "),
      sourceType: EMPLOYEE_RECORD_TYPES.ledgerEntry,
      sourceId: entry.id,
      accept: accept as never,
    }).id;
  };

  /** Records an entry and, for money the business paid, its movement (kept on the entry). */
  const record = (
    input: LedgerEntryInput,
    accept: readonly string[] = []
  ): LedgerEntry => {
    requiredStaff(input.staffId);
    const entry = ledger.record(input);
    if (entry.paymentMethod === null) return entry;
    return ledger.update({
      id: entry.id,
      version: entry.version,
      cashMovementId: postMovement(entry, accept),
    });
  };

  /**
   * Takes an entry's movement back with a counter-movement (a till's in its session); one of a day
   * whose till was closed is corrected today, the closed day staying as it was counted. An
   * entry goes with its movement, so a movement is reversed once.
   */
  const reverseMovementOf = (entry: LedgerEntry): void => {
    if (entry.cashMovementId === null) return;
    const movement = treasury.getMovement(entry.cashMovementId as never);
    const account = treasury.getAccount(movement.accountId);
    if (account.kind === "cash") moneyAccount(world, "cash", account.id);
    treasury.takeBack(movement.id, {
      reason:
        entry.date < world.today()
          ? `${cancelledLabel(entry)} · ${entry.staffName}`
          : `${STAFF_ENTRY_LABELS[kindOf(entry)]} silindi · ${entry.staffName}`,
    });
  };

  if (world.isModuleOn("personnel")) {
    // An approved prim month posts each person's payable once, as an entry of the period's last
    // day. domain-commission locks an approved period (never computed or approved again), and
    // domain-employee refuses a second live entry of the same source (`ledgerSourceTaken`), which
    // undoes the approval with it: a period's prim is never written twice.
    world.registry.staffLedger.postCommission = ({
      periodId,
      label,
      endsOn,
      lines,
    }) => {
      for (const line of lines) {
        if (line.amount <= 0) continue;
        ledger.record({
          staffId: line.staffId,
          kind: "commission",
          date: endsOn,
          month: monthOf(endsOn),
          amount: line.amount,
          description: `${STAFF_ENTRY_LABELS.commission} · ${label}`,
          sourceType: COMMISSION_STATEMENT,
          sourceId: `${periodId}:${line.staffId}`,
        });
      }
    };

    world.registry.staffLedger.withdrawCommission = (periodId, staffIds) => {
      for (const staffId of staffIds) {
        const entry = ledger.bySource(
          COMMISSION_STATEMENT,
          `${periodId}:${staffId}`
        );
        if (entry === null) continue;
        ledger.remove(entry.id, entry.version);
        // Paid it already, the person would be left owing it.
        if (remainingAt(staffId, thisMonth()) < 0)
          throw serviceError(
            "BLOCKED",
            world.texts.commissionPaid.replace(
              "{name}",
              requiredStaff(staffId).name
            ),
            { details: { reason: "commissionPaid" } }
          );
      }
    };

    world.registry.outputs.set("staff-statement", {
      code: "staff-statement",
      module: "personnel",
      layouts: { A4: STAFF_STATEMENT_TEMPLATE },
      data: (staffId, company, params) => {
        const card = requiredStaff(staffId);
        const chosen = month.safeParse(params.month).success
          ? (params.month as string)
          : null;
        const [from, to] = [params.from, params.to].map((each) =>
          day.safeParse(each).success ? (each as string) : undefined
        );
        const isDays = from !== undefined || to !== undefined;
        const account = accountOf(card.id, {
          month: chosen ?? undefined,
          from,
          to,
        });
        // domain-employee lists the salaries newest first: the one in effect is the first begun.
        const salary = ledger
          .salaries(card.id)
          .find(
            (each) =>
              each.validFrom <=
              (chosen ?? (to === undefined ? thisMonth() : monthOf(to)))
          );
        const owes = account.totals.remaining < 0;
        return {
          company,
          document: { title: "PERSONEL HESAP DÖKÜMÜ", subtitle: card.name },
          person: {
            name: card.name,
            title: card.title,
            monthlySalary: salary?.amount ?? 0,
          },
          period:
            chosen !== null
              ? monthName(chosen)
              : isDays
                ? `${dayText(account.from)} – ${dayText(account.to)}`
                : `${monthName(account.from)} – ${monthName(account.to)}`,
          opening: account.opening,
          rows: account.rows.map((row) => ({
            date: row.date,
            kindLabel: row.kindLabel,
            description: [
              row.expenseType,
              row.paymentMethod ?? "",
              row.description,
            ]
              .filter((part) => part !== "")
              .join(" · "),
            signed: row.signed,
            remaining: row.remaining,
          })),
          totals: account.totals,
          remainingLabel: owes ? "Personelin borcu" : "Kalan alacak",
          remainingAmount: Math.abs(account.totals.remaining),
        };
      },
    });
  }

  const handwritten = operationTable(world, "personnel", {
    // The list (Çalışanlar or Ayrılanlar) for a month: the salary in effect, the month's
    // entitlement and payments, and what is left at its end.
    "personnel.summary": operation({
      input: z
        .object({
          month: month.optional(),
          status: z.enum(["active", "left"]).optional(),
          search: z.string().optional(),
        })
        .optional(),
      run: (input) => {
        const at = input?.month ?? thisMonth();
        const status = input?.status ?? "active";
        const search = input?.search?.trim() ?? "";
        const worked = lineFigures(world, "person", [`${at}-01`, `${at}-31`]);
        const cards = new Map(
          employees.staff
            .list({ status: "all", limit: 500 })
            .rows.map((card) => [card.id, card])
        );
        const rows = ledger
          .summary({
            status: "all",
            month: at,
            ...(search === "" ? {} : { search }),
          })
          .filter((row) => {
            const card = cards.get(row.staffId);
            return status === "left"
              ? card?.status === "left"
              : card !== undefined && card.status !== "left";
          })
          .map((row) => {
            const figures = figuresOf(row.staffId, at);
            const card = cards.get(row.staffId) as StaffRow;
            return {
              id: row.staffId,
              version: card.version,
              name: row.name,
              title: card.title,
              monthlySalary: row.monthlySalary,
              entitlement: figures.entitlement,
              paid: figures.paid,
              remaining: row.remaining,
              jobs: worked.get(row.staffId)?.jobs ?? 0,
              work: worked.get(row.staffId)?.net ?? 0,
              lastJobOn: worked.get(row.staffId)?.lastOn ?? null,
            };
          });
        const counts = { active: 0, left: 0 };
        for (const card of cards.values())
          counts[card.status === "left" ? "left" : "active"] += 1;
        return { month: at, rows, counts };
      },
    }),
    // A person's page: the card, the salaries, the usta it is planned as, the month's figures.
    "personnel.person": operation({
      input: z.object({ staff: id, month: month.optional() }),
      run: ({ staff, month: chosen }) => {
        const card = requiredStaff(staff);
        // A card stands on its own contact (domain-employee keeps it), its skills on live ones.
        const contact = party.contacts.get(card.contactId) as {
          phoneE164: string;
        };
        const resource =
          scheduling.resources
            .list({ kind: PERSON })
            .find(
              (row) =>
                row.subjectType === EMPLOYEE_RECORD_TYPES.staff &&
                row.subjectId === card.id
            ) ?? null;
        const at = chosen ?? thisMonth();
        const salaries = ledger.salaries(card.id);
        return {
          card: {
            id: card.id,
            version: card.version,
            name: card.name,
            title: card.title,
            phone: contact.phoneE164,
            skills: card.skills.map((skill) => ({
              id: skill.skillId,
              name: (employees.skills.get(skill.skillId) as { name: string })
                .name,
            })),
            user: card.userId,
            status: card.status,
            hiredOn: card.hiredOn,
            leftOn: card.leftOn,
          },
          salaries: salaries.map((salary) => ({
            id: salary.id,
            version: salary.version,
            validFrom: salary.validFrom,
            amount: salary.amount,
            note: salary.note,
          })),
          monthlySalary:
            salaries.find((salary) => salary.validFrom <= at)?.amount ?? null,
          resource:
            resource === null
              ? null
              : {
                  id: resource.id,
                  version: resource.version,
                  name: resource.name,
                  dailyCapacityMin: resource.dailyCapacityMin,
                  status: resource.status,
                },
          figures: figuresOf(card.id, at),
        };
      },
    }),
    "personnel.ledger": operation({
      input: z.object({
        staff: id,
        month: month.nullable().optional(),
        from: day.optional(),
        to: day.optional(),
      }),
      run: ({ staff, month: chosen, from, to }) =>
        accountOf(requiredStaff(staff).id, {
          month: chosen ?? undefined,
          from,
          to,
        }),
    }),
    "personnel.commission": operation({
      input: z.object({ staff: id }),
      run: ({ staff }) => {
        const card = requiredStaff(staff);
        const of = world.registry.commission.ofStaff;
        return of === null ? [] : of(card.id);
      },
    }),
    // Yeni personel: the card over a contact of its own, the net salary from the month of joining
    // and, for someone who works on the jobs, the usta the plan books.
    "personnel.staff.create": operation({
      input: z.object({
        name: z.string().trim().min(1).max(200),
        phone: z.string().trim().optional(),
        title: z.string().trim().max(100).optional(),
        skills: z.array(id).optional(),
        hiredOn: day,
        salary: z.number().int().min(0).max(100_000_000_000),
        isPlanned: z.boolean(),
      }),
      undo: "Personel eklendi",
      run: (input) => {
        const contact = party.contacts.save({
          kind: "employee",
          entity: "person",
          openAccount: false,
          name: input.name,
          ...(input.phone === undefined || input.phone === ""
            ? {}
            : { phone: input.phone }),
        } as never);
        const skills = (input.skills ?? []).map(
          (skillId) =>
            (
              employees.skills.get(skillId) ??
              notFound(world, "skills", "skillNotFound")
            ).code
        );
        const card = employees.staff.save({
          contactId: contact.id,
          title: input.title ?? "",
          hiredOn: input.hiredOn,
          skills,
        });
        ledger.setSalary({
          staffId: card.id,
          validFrom: monthOf(input.hiredOn),
          amount: input.salary,
        });
        if (input.isPlanned && world.isModuleOn("planning"))
          scheduling.resources.save({
            kind: PERSON,
            name: card.name,
            subjectType: EMPLOYEE_RECORD_TYPES.staff,
            subjectId: card.id,
            skills,
            dailyCapacityMin: null,
            status: "in_service",
            attributes:
              input.phone === undefined || input.phone === ""
                ? {}
                : { phone: input.phone },
          });
        return { id: card.id };
      },
    }),
    // The net salary from a month on; the one already set from that month is replaced with its
    // version.
    "personnel.pay.set": operation({
      input: z.object({
        staff: id,
        validFrom: month,
        amount: z.number().int().min(0).max(100_000_000_000),
        note: text.optional(),
        version: version.optional(),
      }),
      undo: "Maaş kaydedildi",
      run: ({ staff, validFrom, amount: net, note, version: stored }) => {
        const salary = ledger.setSalary({
          staffId: requiredStaff(staff).id,
          validFrom,
          amount: net,
          ...(note === undefined ? {} : { note }),
          ...(stored === undefined ? {} : { version: stored }),
        });
        return { id: salary.id, version: salary.version };
      },
    }),
    // Ödeme yap: an advance or partial payment, or a salary payment, out of the till or the bank.
    "personnel.payment.record": operation({
      input: z.object({
        staff: id,
        kind: z.enum(["advance", "salary_payment"]),
        amount,
        date: day,
        method,
        description: text.optional(),
        accept: ACCEPT,
      }),
      write: true,
      run: ({ accept, ...input }) => {
        const entry = record(
          {
            staffId: input.staff,
            kind: input.kind,
            date: input.date,
            amount: input.amount,
            paymentMethod: input.method,
            ...(input.description === undefined
              ? {}
              : { description: input.description }),
          },
          accept
        );
        return { id: entry.id, movement: entry.cashMovementId };
      },
    }),
    // Masraf ekle: the business's spending for the person (a staff cost, out of the till or the
    // bank) or the person's own job expense (owed back, no money moves).
    "personnel.expense.record": operation({
      input: z
        .object({
          staff: id,
          paidBy: z.enum(["business", "staff"]),
          expenseType: z.enum(EXPENSE_TYPES),
          amount,
          date: day,
          method: method.optional(),
          description: text.optional(),
          accept: ACCEPT,
        })
        .refine(
          (input) => input.paidBy === "staff" || input.method !== undefined,
          {
            path: ["method"],
            message: "Ödeme şeklini seçin (Nakit ya da Havale).",
          }
        ),
      write: true,
      run: ({ accept, ...input }) => {
        const entry = record(
          {
            staffId: input.staff,
            kind:
              input.paidBy === "business" ? "business_expense" : "own_expense",
            date: input.date,
            amount: input.amount,
            expenseType: input.expenseType,
            ...(input.paidBy === "business" && input.method !== undefined
              ? { paymentMethod: input.method }
              : {}),
            ...(input.description === undefined
              ? {}
              : { description: input.description }),
          },
          accept
        );
        return { id: entry.id, movement: entry.cashMovementId };
      },
    }),
    // Düzelt: a signed correction of a month with its reason (a prorated month, an opening
    // balance); no money moves.
    "personnel.adjust": operation({
      input: z.object({
        staff: id,
        month,
        amount: z
          .number()
          .int()
          .min(-100_000_000_000)
          .max(100_000_000_000)
          .refine((value) => value !== 0, "Tutar sıfır olamaz."),
        description: z.string().trim().min(1).max(500),
      }),
      undo: "Düzeltme girildi",
      run: ({ staff, month: at, amount: signed, description }) => {
        const today = world.today();
        const entry = record({
          staffId: staff,
          kind: "adjustment",
          date: monthOf(today) === at ? today : `${at}-01`,
          month: at,
          amount: signed,
          description,
        });
        return { id: entry.id };
      },
    }),
    // A movement removed (one of an earlier day: cancelled today): its money comes back with a
    // counter-movement; a prim entry is its approved month's and is refused, as is one cancelled.
    "personnel.entry.remove": operation({
      input: z.object({ id, version }),
      write: true,
      run: ({ id: entryId, version: stored }) => {
        const entry = requiredEntry(entryId);
        if (entry.kind === "commission")
          throw serviceError("BLOCKED", world.texts.staffCommissionEntry, {
            details: { reason: "commissionEntry" },
          });
        ledger.remove(entry.id, stored);
        reverseMovementOf(entry);
        return {};
      },
    }),
  });

  return handwritten;
};

const MONTH_NAMES = [
  "Ocak",
  "Şubat",
  "Mart",
  "Nisan",
  "Mayıs",
  "Haziran",
  "Temmuz",
  "Ağustos",
  "Eylül",
  "Ekim",
  "Kasım",
  "Aralık",
];

/** A month in words ("Aralık 2026"). */
const monthName = (value: string): string => {
  const [year, number] = value.split("-").map(Number) as [number, number];
  return `${MONTH_NAMES[number - 1] as string} ${String(year)}`;
};

/** How many months from one to another, both included. */
const monthsBetween = (from: string, to: string): number => {
  const [a, b] = [from, to].map((value) => value.split("-").map(Number)) as [
    [number, number],
    [number, number],
  ];
  return (b[0] - a[0]) * 12 + (b[1] - a[1]) + 1;
};

export type { StaffLedgerRow };
export { monthName, personnelOperations };
