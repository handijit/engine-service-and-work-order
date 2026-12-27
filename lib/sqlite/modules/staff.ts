import { findsText } from "@handijitcom/engine-service-and-work-order";
import type { Staff } from "@handijitcom/domain-employee";
import type { RecordServiceRow } from "@handijitcom/engine-kit";
import {
  EMPLOYEE,
  serviceError,
  SKILL,
} from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import { fieldOf, textOf } from "../values";
import { notFound } from "../world";
import type { ServiceWorld } from "../world";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** A page of rows read whole and cut (the lists are short: a workshop's staff and skills). */
const pageOf = <T>(
  rows: readonly T[],
  offset: number,
  limit: number
): { rows: T[]; total: number } => ({
  rows: rows.slice(offset, offset + limit),
  total: rows.length,
});

/** The scheduling kind of a technician (domain-scheduling's person). */
const PERSON = "person";

/**
 * The staff module (`staff`): domain-employee's skills and staff cards as records (a card over a
 * domain-party contact of its own) and the "could not come" mark (section 5.2,
 * `staff.availability.markAbsent`): the staff member's resource is away on the days
 * (domain-scheduling's `markAway`) and the work orders planned on it are answered for re-planning.
 */
const staffOperations = (world: ServiceWorld): ModuleOps => {
  const { employees, party, scheduling } = world.services;

  const skillRow = (
    skill: NonNullable<ReturnType<typeof employees.skills.get>>
  ): RecordServiceRow => ({
    id: skill.id,
    version: skill.version,
    created_at: skill.createdAt,
    updated_at: skill.updatedAt,
    deleted_at: null,
    code: skill.code,
    name: skill.name,
  });
  const getSkill = (id: string): RecordServiceRow | null => {
    const skill = employees.skills.get(id);
    return skill === null ? null : skillRow(skill);
  };
  const skillOps = world.bridge(SKILL as never, {
    list: ({ search, offset, limit }) => {
      return pageOf(
        employees.skills
          .list()
          .filter((skill) => findsText([skill.code, skill.name], search))
          .map(skillRow),
        offset,
        limit
      );
    },
    get: getSkill,
    save: ({ values, version }, previous) => {
      const value = fieldOf(values, previous);
      return employees.skills.save(
        previous === null
          ? { code: textOf(value("code")), name: textOf(value("name")) }
          : {
              id: previous.id,
              version: version as number,
              code: textOf(value("code")),
              name: textOf(value("name")),
            }
      ).id;
    },
    remove: ({ id, version }) => {
      employees.skills.remove(id, version);
    },
  });

  const staffRow = (card: Staff): RecordServiceRow => {
    const contact = party.contacts.get(card.contactId) as NonNullable<
      ReturnType<typeof party.contacts.get>
    >;
    return {
      id: card.id,
      version: card.version,
      created_at: card.createdAt,
      updated_at: card.updatedAt,
      deleted_at: null,
      name: card.name,
      title: card.title === "" ? null : card.title,
      phone: contact.phoneE164 === "" ? null : contact.phoneE164,
      hired_on: card.hiredOn,
      skills: card.skills.map((skill) => skill.skillId),
      user: card.userId,
      active: card.status === "active",
    };
  };
  const getStaff = (id: string): RecordServiceRow | null => {
    const card = employees.staff.get(id);
    return card === null ? null : staffRow(card);
  };
  /** A card's skills as the package takes them: codes of the skills chosen. */
  const skillCodes = (ids: readonly string[]): string[] =>
    ids.map(
      (skillId) =>
        (
          employees.skills.get(skillId) ??
          notFound(world, "skills", "skillNotFound")
        ).code
    );
  /** Whether a month's report or a job knows the person: a card with a past is never deleted. */
  const hasHistory = (id: string): boolean =>
    (
      world.engine.context.db
        .prepare(
          `SELECT EXISTS (SELECT 1 FROM employee_salary
               WHERE staff_id = ?1 AND deleted_at IS NULL AND amount > 0)
             OR EXISTS (SELECT 1 FROM employee_ledger_entry
               WHERE staff_id = ?1 AND deleted_at IS NULL)
             OR EXISTS (SELECT 1 FROM commission_line
               WHERE staff_id = ?1 AND deleted_at IS NULL)
             OR EXISTS (SELECT 1 FROM workorder_line l
               JOIN workorder_work_order w ON w.id = l.work_order_id AND w.deleted_at IS NULL
               WHERE l.employee_id = ?1 AND l.deleted_at IS NULL)
             OR EXISTS (SELECT 1 FROM service_job_finish_line l
               JOIN service_job_finish f ON f.id = l.finish_id AND f.deleted_at IS NULL
               WHERE l.employee_id = ?1 AND l.deleted_at IS NULL)
             OR EXISTS (SELECT 1 FROM scheduling_resource r
               JOIN scheduling_allocation a ON a.resource_id = r.id
               WHERE r.subject_id = ?1 AND r.deleted_at IS NULL) AS isUsed`
        )
        .get(id) as { isUsed: number }
    ).isUsed === 1;
  const staffOps = world.bridge(EMPLOYEE as never, {
    list: ({ search, filters, offset, limit }) => {
      const wanted = Array.isArray(filters.skills)
        ? (filters.skills as string[])
        : [];
      const page = employees.staff.list({
        status:
          typeof filters.active === "boolean"
            ? filters.active
              ? "active"
              : "left"
            : "all",
        ...(search === "" ? {} : { search }),
        ...(wanted.length === 0 ? {} : { skills: skillCodes(wanted) }),
        offset,
        limit,
      });
      return {
        rows: page.rows.map((row) => getStaff(row.id) as RecordServiceRow),
        total: page.total,
      };
    },
    get: getStaff,
    save: ({ values, version }, previous) => {
      const value = fieldOf(values, previous);
      const has = (field: string): boolean => Object.hasOwn(values, field);
      const contactFields = {
        name: textOf(value("name")),
        ...(has("phone") ? { phone: textOf(value("phone")) } : {}),
      };
      const left = value("active") === false;
      const fields = {
        title: textOf(value("title")),
        hiredOn: (value("hired_on") as string | null | undefined) ?? null,
        status: left ? ("left" as const) : ("active" as const),
        // A card that leaves keeps the day it left first (the package asks for one).
        leftOn: left
          ? ((previous === null
              ? null
              : employees.staff.get(previous.id)?.leftOn) ?? world.today())
          : null,
        skills: skillCodes((value("skills") as string[] | null) ?? []),
      };
      if (previous === null) {
        const contact = party.contacts.save({
          kind: "employee",
          entity: "person",
          openAccount: false,
          ...contactFields,
        } as never);
        const card = employees.staff.save({ contactId: contact.id, ...fields });
        const user = textOf(value("user"));
        if (user !== "") employees.staff.linkUser(card.id, card.version, user);
        return card.id;
      }
      // The card under the version read first; then its contact and its user, which move it.
      const card = employees.staff.save({
        id: previous.id,
        version: version as number,
        ...fields,
      });
      if (has("name") || has("phone")) {
        const contact = party.contacts.get(card.contactId) as NonNullable<
          ReturnType<typeof party.contacts.get>
        >;
        party.contacts.save({
          id: contact.id,
          version: contact.version,
          kind: contact.kind,
          ...contactFields,
        } as never);
        employees.staff.refreshName(contact.id);
      }
      if (has("user")) {
        const user = textOf(value("user"));
        employees.staff.linkUser(
          card.id,
          (employees.staff.get(card.id) as Staff).version,
          user === "" ? null : user
        );
      }
      return previous.id;
    },
    remove: ({ id, version }) => {
      const card = employees.staff.get(id);
      if (card !== null && hasHistory(id))
        throw serviceError(
          "WRONG_STATUS",
          world.texts.staffInUse.replace("{name}", card.name),
          { details: { reason: "staffInUse" } }
        );
      employees.staff.remove(id, version);
    },
    restore: ({ id, version }) =>
      staffRow(employees.staff.restore(id, version)),
  });

  /** A staff member's planning resource (domain-scheduling's person), or `NOT_FOUND`. */
  const resourceOf = (employee: string) => {
    const card =
      employees.staff.get(employee) ??
      notFound(world, "employee", "staffNotFound");
    const resource = scheduling.resources
      .list({ kind: PERSON })
      .find(
        (row) =>
          row.subjectType === "employee.staff" && row.subjectId === card.id
      );
    if (resource === undefined)
      throw serviceError("NOT_FOUND", world.texts.noResource, {
        fields: [{ field: "employee", message: world.texts.noResource }],
        details: { reason: "noResource" },
      });
    return resource;
  };
  const handwritten = operationTable(world, "staff", {
    "staff.availability.markAbsent": operation({
      input: z.object({
        employee: z.string().min(1),
        from: day,
        to: day,
        reason: z.string().optional(),
      }),
      undo: "Gelemedi işaretlendi",
      run: ({ employee, from, to, reason }) => {
        const resource = resourceOf(employee);
        const away = scheduling.availability.markAway({
          resourceId: resource.id,
          from,
          to,
          ...(reason === undefined ? {} : { note: reason }),
        });
        // The work it meets (section 5.2: "etkilenen işler"), for `planning.reschedule.suggest`.
        return {
          resource: resource.id,
          affected: away.affected.map((allocation) => ({
            // A plan entry's holding names the work order it plans.
            ...(allocation.ownerType === "scheduling.plan"
              ? (({ ownerType, ownerId }) => ({
                  type: ownerType,
                  id: ownerId,
                }))(scheduling.plan.get(allocation.ownerId))
              : { type: allocation.ownerType, id: allocation.ownerId }),
            title: allocation.title,
            startsAt: allocation.startsAt,
            endsAt: allocation.endsAt,
          })),
        };
      },
    }),
  });

  return { ...skillOps, ...staffOps, ...handwritten };
};

export { PERSON, staffOperations };
