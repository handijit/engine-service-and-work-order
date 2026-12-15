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
 * domain-party contact of its own), its working hours (domain-scheduling's weekly availability of
 * its resource, `staff.availability.hours` and `.save`), and the "could not come" mark (section 5.2,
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
      const needle = search.toLocaleLowerCase("tr");
      return pageOf(
        employees.skills
          .list()
          .filter(
            (skill) =>
              needle === "" ||
              `${skill.code} ${skill.name}`
                .toLocaleLowerCase("tr")
                .includes(needle)
          )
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
  const staffOps = world.bridge(EMPLOYEE as never, {
    list: ({ search, filters, offset, limit }) => {
      const wanted = Array.isArray(filters.skills)
        ? (filters.skills as string[])
        : [];
      const page = employees.staff.list({
        status: "all",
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
  /** The weekly open rows of a resource (its working hours, not a day away). */
  const weeklyRows = (resourceId: string) =>
    scheduling.availability
      .list({ resourceId })
      .filter((row) => row.weekday !== null && row.available);
  const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

  const handwritten = operationTable(world, "staff", {
    // The staff member's working hours (section 4.2 Personel, "uygunluk"): domain-scheduling's
    // weekly availability rows of its resource, replaced whole.
    "staff.availability.hours": operation({
      input: z.object({ employee: z.string().min(1) }),
      run: ({ employee }) =>
        weeklyRows(resourceOf(employee).id).map((row) => ({
          weekday: row.weekday,
          start: row.start,
          end: row.end,
        })),
    }),
    "staff.availability.save": operation({
      input: z.object({
        employee: z.string().min(1),
        hours: z
          .array(
            z.object({
              weekday: z.number().int().min(1).max(7),
              start: time,
              end: time,
            })
          )
          .max(21),
      }),
      undo: "Çalışma saatleri kaydedildi",
      run: ({ employee, hours }) => {
        const resource = resourceOf(employee);
        for (const row of weeklyRows(resource.id))
          scheduling.availability.remove(row.id, row.version);
        for (const row of hours)
          scheduling.availability.save({ resourceId: resource.id, ...row });
        return { hours: hours.length };
      },
    }),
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
