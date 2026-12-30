import { openingBalanceSql } from "@handijitcom/domain-party";
import type { ContactId } from "@handijitcom/domain-party";
import { normalizePhone } from "@handijitcom/tr";
import {
  ACCOUNT,
  ACCOUNT_KINDS,
  TAG,
  CONTACT_PERSON,
  LOCATION,
  serviceError,
} from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { createCharges } from "../charges";
import { cardOf, followCard, followFormerCards } from "../card-copies";
import { refuseInUse } from "../in-use";
import { accountFigures } from "../party-figures";
import { fieldOf, textOf } from "../values";
import type {
  RecordServiceRow,
  RecordServiceSave,
} from "@handijitcom/engine-kit";
import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import {
  allOf,
  inClause,
  readPage,
  searchClause,
} from "@handijitcom/engine-kit/sqlite";
import { notFound } from "../world";
import type { ServiceWorld } from "../world";

type KindValue = (typeof ACCOUNT_KINDS)[number]["value"];
const KIND_VALUES: readonly string[] = ACCOUNT_KINDS.map((kind) => kind.value);

/** The account kind of domain-party a kind of the engine sets (none for `parent`, `supplier`). */
const ACCOUNT_KIND_OF: Readonly<Partial<Record<KindValue, string>>> = {
  individual: "person",
  corporate: "corporate",
  fleet: "fleet",
  insurance: "insurance",
};

/** The contact's first live account in the company's currency: the record's id. */
const MAIN_ACCOUNT_SQL = `(SELECT pa.id FROM party_account pa
  WHERE pa.contact_id = c.id AND pa.currency = 'TRY' AND pa.deleted_at IS NULL
  ORDER BY pa.created_at, pa.id LIMIT 1)`;

const ACCOUNT_SELECT = `a.id AS id, c.version AS version, c.created_at AS created_at,
  c.updated_at AS updated_at, NULL AS deleted_at, c.id AS contact_id, c.name AS name,
  c.kind AS contact_kind, c.roles AS roles, a.kind AS account_kind,
  NULLIF(c.tax_number, '') AS tax_number, NULLIF(c.tax_office, '') AS tax_office,
  NULLIF(c.address, '') AS address, NULLIF(c.district, '') AS district,
  NULLIF(c.city, '') AS city, c.einvoice_status = 'einvoice' AS e_invoice,
  NULLIF(c.phone_e164, '') AS phone,
  NULLIF(c.email, '') AS email,
  NULLIF(c.preferred_channel, '') AS preferred_channel, NULLIF(c.source, '') AS source,
  (SELECT json_group_array(id) FROM (SELECT t.id AS id FROM party_contact_tag ct
    JOIN party_tag t ON t.id = ct.tag_id
    WHERE ct.contact_id = c.id AND ct.deleted_at IS NULL AND t.deleted_at IS NULL
    ORDER BY t.name_sort, t.name)) AS tags,
  (SELECT pa.id FROM party_account pa WHERE pa.contact_id = c.parent_id
    AND pa.currency = 'TRY' AND pa.deleted_at IS NULL ORDER BY pa.created_at, pa.id LIMIT 1)
    AS parent_account,
  COALESCE((SELECT b.debit - b.credit FROM party_balance b WHERE b.account_id = a.id), 0)
    AS balance,
  ${openingBalanceSql("a.id")} AS opening_balance`;
const ACCOUNT_FROM =
  "party_account a JOIN party_contact c ON c.id = a.contact_id";
const ACCOUNT_LIVE = `a.deleted_at IS NULL AND c.deleted_at IS NULL AND a.id = ${MAIN_ACCOUNT_SQL}`;

type AccountRaw = {
  id: string;
  version: number;
  created_at: string;
  updated_at: string;
  deleted_at: null;
  contact_id: string;
  name: string;
  contact_kind: string;
  roles: string;
  account_kind: string | null;
  tax_number: string | null;
  tax_office: string | null;
  address: string | null;
  district: string | null;
  city: string | null;
  /** SQLite's 0 or 1. */
  e_invoice: number;
  phone: string | null;
  email: string | null;
  preferred_channel: string | null;
  source: string | null;
  tags: string;
  parent_account: string | null;
  balance: number;
  opening_balance: number;
};

/** The engine's kind of a card: its role, else what domain-party says of it. */
const kindOf = (raw: AccountRaw): KindValue => {
  const roles = JSON.parse(raw.roles) as string[];
  const role = roles.find((value) => KIND_VALUES.includes(value));
  if (role !== undefined) return role as KindValue;
  if (raw.contact_kind === "supplier") return "supplier";
  const kind = Object.entries(ACCOUNT_KIND_OF).find(
    ([, accountKind]) => accountKind === raw.account_kind
  );
  return (kind?.[0] ?? "individual") as KindValue;
};

const accountRow = ({
  contact_kind: _kind,
  roles: _roles,
  account_kind: _accountKind,
  ...raw
}: AccountRaw): RecordServiceRow => ({
  ...raw,
  e_invoice: raw.e_invoice === 1,
  tags: JSON.parse(raw.tags) as string[],
  kind: kindOf({
    ...raw,
    contact_kind: _kind,
    roles: _roles,
    account_kind: _accountKind,
  }),
});

const text = textOf;

/** The cards that have any of the tags. */
const tagClause = (values: unknown): ReturnType<typeof inClause> => {
  const inner = inClause("ct.tag_id", values);
  return inner.sql === ""
    ? inner
    : {
        sql: `EXISTS (SELECT 1 FROM party_contact_tag ct WHERE ct.contact_id = c.id
          AND ct.deleted_at IS NULL AND ${inner.sql})`,
        params: inner.params,
      };
};

/** The party module (`party`): accounts, locations, contact persons and section 5.2's work. */
const partyOperations = (world: ServiceWorld): ModuleOps => {
  const { party } = world.services;
  const { data, db } = world.engine.context;

  const readAccount = (id: string): AccountRaw | null =>
    (db
      .prepare(
        `SELECT ${ACCOUNT_SELECT} FROM ${ACCOUNT_FROM} WHERE ${ACCOUNT_LIVE} AND a.id = ?`
      )
      .get(id) as AccountRaw | undefined) ?? null;
  const getAccount = (id: string): RecordServiceRow | null => {
    const raw = readAccount(id);
    return raw === null ? null : accountRow(raw);
  };
  /** The contact behind an account id, refused when there is none. */
  const contactOf = (accountId: string): string => {
    const raw = readAccount(accountId);
    if (raw === null)
      throw serviceError("NOT_FOUND", world.texts.notFound, {
        fields: [{ field: "account", message: world.texts.notFound }],
        details: { reason: "accountNotFound" },
      });
    return raw.contact_id;
  };
  const optionalContactOf = (accountId: unknown): string | null =>
    typeof accountId === "string" ? contactOf(accountId) : null;
  /** The account id of a contact (none for a card with no account in the company's currency). */
  const accountOf = (contactId: string): string | undefined =>
    (
      db
        .prepare(
          `SELECT a.id AS id FROM ${ACCOUNT_FROM} WHERE ${ACCOUNT_LIVE} AND c.id = ?`
        )
        .all(contactId) as { id: string }[]
    ).map((row) => row.id)[0];

  const saveAccount = (
    save: RecordServiceSave,
    previous: RecordServiceRow | null
  ): string => {
    const { values } = save;
    const kind = (values.kind ?? previous?.kind) as KindValue;
    const has = (field: string): boolean => Object.hasOwn(values, field);
    const before =
      previous === null ? null : cardOf(data, previous.contact_id as string);
    const contact = party.contacts.save({
      ...(previous === null
        ? {}
        : {
            id: previous.contact_id as string,
            version: save.version as number,
          }),
      kind: kind === "supplier" ? "supplier" : "customer",
      ...(previous === null
        ? { entity: kind === "individual" ? "person" : "company" }
        : {}),
      ...(has("name") ? { name: text(values.name) } : {}),
      ...(has("tax_number") ? { taxNumber: text(values.tax_number) } : {}),
      ...(has("tax_office") ? { taxOffice: text(values.tax_office) } : {}),
      ...(has("address") ? { address: text(values.address) } : {}),
      ...(has("district") ? { district: text(values.district) } : {}),
      ...(has("city") ? { city: text(values.city) } : {}),
      // Unmarked is a customer who is not a registered e-Fatura user: an e-Arşiv invoice.
      ...(has("e_invoice")
        ? {
            eInvoiceStatus:
              values.e_invoice === true
                ? ("einvoice" as const)
                : ("earchive" as const),
          }
        : {}),
      ...(has("phone") ? { phone: text(values.phone) } : {}),
      ...(has("email") ? { email: text(values.email) } : {}),
      ...(has("preferred_channel")
        ? { preferredChannel: text(values.preferred_channel) as never }
        : {}),
      ...(has("source") ? { source: text(values.source) } : {}),
      ...(has("tags") ? { tagIds: values.tags as never } : {}),
      ...(has("parent_account")
        ? { parentId: optionalContactOf(values.parent_account) }
        : {}),
      roles: [kind],
    });
    const accountId = accountOf(contact.id) as string;
    // "Önceki borcu" (ORTAK §17): the account's devir, a merged card's with it, posted on its
    // first day and kept there when it changes.
    if (has("opening_balance")) {
      const posted = party.ledger.openingBalance(accountId as never);
      party.ledger.setOpeningBalance({
        accountId: accountId as never,
        date: posted?.date ?? world.today(),
        amount: Number(values.opening_balance ?? 0) as never,
        description: world.texts.openingDescription,
      });
    }
    const accountKind = ACCOUNT_KIND_OF[kind] ?? null;
    const account = party.accounts.get(accountId);
    if (account !== null && account.kind !== accountKind)
      party.accounts.save({
        id: account.id,
        version: account.version,
        contactId: contact.id,
        kind: accountKind as never,
      });
    // The program's own writes: a card made one with this one still comes back after them.
    if (before !== null)
      party.contacts.derived(() => {
        const to = cardOf(data, contact.id);
        followCard(data, contact.id, { from: before, to });
      });
    return accountId;
  };
  followFormerCards(world.engine.context.data);

  const accountOps = world.bridge(ACCOUNT, {
    list: ({ search, filters, offset, limit }) => {
      const page = readPage<AccountRaw>(db, {
        select: ACCOUNT_SELECT,
        from: ACCOUNT_FROM,
        where: allOf([
          { sql: ACCOUNT_LIVE, params: [] },
          searchClause("c.search", search),
          inClause(
            "(SELECT value FROM json_each(c.roles) WHERE value IN ('individual','corporate','parent','fleet','supplier','insurance'))",
            filters.kind
          ),
          inClause(
            `(SELECT pa.id FROM party_account pa WHERE pa.contact_id = c.parent_id
              AND pa.currency = 'TRY' AND pa.deleted_at IS NULL ORDER BY pa.created_at, pa.id LIMIT 1)`,
            filters.parent
          ),
          // A card that has any of the tags (engine-kit's `ref` filter over a `ref-list`).
          tagClause(filters.tag),
        ]),
        orderBy: "c.name_sort, a.id",
        offset,
        limit,
      });
      return { rows: page.rows.map(accountRow), total: page.total };
    },
    get: getAccount,
    save: saveAccount,
    remove: ({ id, version }) => {
      refuseInUse(world, "account", [id]);
      party.contacts.remove(contactOf(id), version);
    },
    // An import taken back: the "Önceki borcu" it wrote itself is no use of the card.
    undoInsert: ({ id, version }) => {
      refuseInUse(world, "account", [id]);
      party.contacts.undoInsert(contactOf(id) as never, version);
    },
    restore: ({ id, version }) => {
      const removed = db
        .prepare("SELECT contact_id FROM party_account WHERE id = ?")
        .get(id) as { contact_id: string } | undefined;
      if (removed === undefined) notFound(world);
      party.contacts.restore(
        (removed as { contact_id: string }).contact_id,
        version
      );
      return getAccount(id) as RecordServiceRow;
    },
  });

  type LocationRaw = Record<string, unknown> & { id: string; version: number };
  const LOCATION_SELECT = `x.id AS id, x.version AS version, x.created_at AS created_at,
    x.updated_at AS updated_at, NULL AS deleted_at,
    (SELECT a.id FROM ${ACCOUNT_FROM} WHERE ${ACCOUNT_LIVE} AND c.id = x.contact_id) AS account,
    x.label AS label, x.kind AS kind, x.address AS address, x.city AS city,
    x.district AS district, NULLIF(x.neighborhood, '') AS neighborhood,
    NULLIF(x.access_note, '') AS access_note, x.parent_id AS parent`;
  const getLocation = (id: string): RecordServiceRow | null =>
    (db
      .prepare(
        `SELECT ${LOCATION_SELECT} FROM party_contact_address x WHERE x.deleted_at IS NULL AND x.id = ?`
      )
      .get(id) as LocationRaw | undefined) ?? null;
  const locationOps = world.bridge(LOCATION, {
    list: ({ search, filters, offset, limit }) =>
      readPage<LocationRaw>(db, {
        select: LOCATION_SELECT,
        from: "party_contact_address x",
        where: allOf([
          { sql: "x.deleted_at IS NULL", params: [] },
          searchClause("x.search", search),
          inClause(
            `(SELECT a.id FROM ${ACCOUNT_FROM} WHERE ${ACCOUNT_LIVE} AND c.id = x.contact_id)`,
            filters.account
          ),
          inClause("x.kind", filters.kind),
        ]),
        orderBy: "x.label, x.id",
        offset,
        limit,
      }),
    get: getLocation,
    save: (save, previous) => {
      const value = fieldOf(save.values, previous);
      return party.addresses.save({
        ...(previous === null
          ? {}
          : { id: previous.id, version: save.version as number }),
        contactId: contactOf(value("account") as string),
        label: textOf(value("label")),
        address: textOf(value("address")),
        kind: textOf(value("kind")),
        city: textOf(value("city")),
        district: textOf(value("district")),
        neighborhood: textOf(value("neighborhood")),
        accessNote: textOf(value("access_note")),
        parentId: value("parent") as string | null,
      }).id;
    },
    remove: ({ id, version }) => {
      party.addresses.remove(id, version);
    },
    restore: ({ id, version }) => {
      party.addresses.restore(id, version);
      return getLocation(id) as RecordServiceRow;
    },
  });

  const PERSON_SELECT = `p.id AS id, p.version AS version, p.created_at AS created_at,
    p.updated_at AS updated_at, NULL AS deleted_at,
    (SELECT a.id FROM ${ACCOUNT_FROM} WHERE ${ACCOUNT_LIVE} AND c.id = p.contact_id) AS account,
    p.name AS name, NULLIF(p.title, '') AS title, NULLIF(p.phone_e164, '') AS phone,
    NULLIF(p.email, '') AS email, NULLIF(p.preferred_channel, '') AS preferred_channel,
    p.starts_on AS starts_on, p.ends_on AS ends_on, p.location_id AS location`;
  const getPerson = (id: string): RecordServiceRow | null =>
    (db
      .prepare(
        `SELECT ${PERSON_SELECT} FROM party_contact_person p WHERE p.deleted_at IS NULL AND p.id = ?`
      )
      .get(id) as LocationRaw | undefined) ?? null;
  const personOps = world.bridge(CONTACT_PERSON, {
    list: ({ search, filters, offset, limit }) =>
      readPage<LocationRaw>(db, {
        select: PERSON_SELECT,
        from: "party_contact_person p",
        where: allOf([
          { sql: "p.deleted_at IS NULL", params: [] },
          searchClause("p.search", search),
          inClause(
            `(SELECT a.id FROM ${ACCOUNT_FROM} WHERE ${ACCOUNT_LIVE} AND c.id = p.contact_id)`,
            filters.account
          ),
        ]),
        orderBy: "p.name, p.id",
        offset,
        limit,
      }),
    get: getPerson,
    save: (save, previous) => {
      const value = fieldOf(save.values, previous);
      return party.persons.save({
        ...(previous === null
          ? {}
          : { id: previous.id, version: save.version as number }),
        contactId: contactOf(value("account") as string),
        name: textOf(value("name")),
        title: textOf(value("title")),
        phone: textOf(value("phone")),
        email: textOf(value("email")),
        preferredChannel: textOf(value("preferred_channel")) as never,
        startsOn: value("starts_on") as string | null,
        endsOn: value("ends_on") as string | null,
        locationId: value("location") as string | null,
      }).id;
    },
    remove: ({ id, version }) => {
      // Section 4.2: a person with an end day stays (the history shows the name).
      if (getPerson(id)?.ends_on !== null)
        throw serviceError("WRONG_STATUS", world.texts.personEnded, {
          details: { reason: "personEnded" },
        });
      party.persons.remove(id, version);
    },
    restore: ({ id, version }) => {
      party.persons.restore(id, version);
      return getPerson(id) as RecordServiceRow;
    },
  });

  /** A caller's open work orders and the last one (`workorder`'s summaries, when it is on). */
  const visitsOf = (
    account: string | undefined
  ): { openWorkOrders: readonly unknown[]; lastVisit: unknown } => {
    const summaries = world.registry.workOrders.summaries;
    if (summaries === null || account === undefined)
      return { openWorkOrders: [], lastVisit: null };
    const orders = summaries({ accounts: [account] });
    return {
      openWorkOrders: orders.filter(
        (order) =>
          !["completed", "delivered", "closed", "cancelled"].includes(
            order.status
          )
      ),
      lastVisit: orders[0] ?? null,
    };
  };
  const figures = accountFigures(world);
  const charges = createCharges(world);
  /** What "Borç yaz" asks (kuruş, ISO day). */
  const CHARGE = {
    amount: z.number().int().positive(),
    date: z.iso.date(),
    description: z.string().trim().max(200).default(""),
  };
  const accept = z.array(z.string()).default([]);
  const IS_CUSTOMER = `(c.kind <> 'supplier'
    OR EXISTS (SELECT 1 FROM workorder_work_order w WHERE w.customer_account_id = a.id
      AND w.deleted_at IS NULL)
    OR EXISTS (SELECT 1 FROM workorder_coverage v WHERE v.payer_account_id = a.id))`;
  const handwritten = operationTable(world, "party", {
    // The list's customers with their figures; one customer's alone with `id`.
    "party.accounts.view": operation({
      input: z.object({
        id: z.string().min(1).optional(),
        search: z.string().max(100).optional(),
        offset: z.number().int().min(0).default(0),
        limit: z.number().int().min(1).max(1000).default(100),
      }),
      run: ({ id, search, offset, limit }) => {
        const page = readPage<AccountRaw>(db, {
          select: ACCOUNT_SELECT,
          from: ACCOUNT_FROM,
          where: allOf([
            { sql: ACCOUNT_LIVE, params: [] },
            // Whom only goods are bought from stands on Tedarikçiler.
            ...(id === undefined ? [{ sql: IS_CUSTOMER, params: [] }] : []),
            searchClause("c.search", search ?? ""),
            inClause("a.id", id === undefined ? undefined : [id]),
          ]),
          orderBy: "c.name_sort, a.id",
          offset,
          limit,
        });
        const figuresOf = figures(page.rows.map((row) => row.id));
        return {
          rows: page.rows.map((row) => ({
            ...accountRow(row),
            ...figuresOf(row.id),
          })),
          total: page.total,
        };
      },
    }),
    // A debt of the customer that comes from no job and no invoice; its id.
    "party.charge": operation({
      input: z.object({ account: z.string().min(1), ...CHARGE }),
      write: true,
      run: ({ account, ...charge }) => {
        contactOf(account);
        return charges.write(account, charge);
      },
    }),
    // What stands of it now; null once it was deleted.
    "party.charge.get": operation({
      input: z.object({ charge: z.uuid() }),
      run: ({ charge }) => charges.of(charge),
    }),
    // Both answer what it was: written with `change` it stands as before.
    "party.charge.change": operation({
      input: z.object({ charge: z.uuid(), ...CHARGE, accept }),
      write: true,
      run: ({ charge: id, accept: yes, ...charge }) =>
        charges.change(id, charge, yes),
    }),
    "party.charge.reverse": operation({
      input: z.object({ charge: z.uuid(), accept }),
      write: true,
      run: ({ charge, accept: yes }) => charges.reverse(charge, yes),
    }),
    "party.duplicates.find": operation({
      input: z.object({
        name: z.string().optional(),
        phone: z.string().optional(),
        taxNumber: z.string().optional(),
        /** The card being edited or kept, by its account id. */
        exclude: z.string().min(1).optional(),
      }),
      run: ({ exclude, name, phone, taxNumber }) =>
        party.contacts
          .suggestDuplicates({
            order: "priority",
            ...(name === undefined ? {} : { name }),
            ...(phone === undefined ? {} : { phone }),
            ...(taxNumber === undefined ? {} : { taxNumber }),
            ...(exclude === undefined
              ? {}
              : { excludeId: contactOf(exclude) as ContactId }),
          })
          .filter(({ contact }) => contact.kind !== "employee")
          .map(({ contact, reasons }) => {
            // A customer's card is made with its account.
            const row = getAccount(
              accountOf(contact.id) as string
            ) as RecordServiceRow;
            return {
              id: row.id,
              version: row.version,
              name: row.name,
              phone: row.phone,
              reasons,
            };
          }),
    }),
    "party.duplicates.merge": operation({
      input: z.object({
        keep: z.string().min(1),
        merge: z.string().min(1),
        /** The version read of the card that goes. */
        version: z.number().int().min(1),
      }),
      write: true,
      run: ({ keep, merge, version }) => {
        if (keep === merge)
          throw serviceError("INVALID", world.texts.mergeSameCard, {
            fields: [{ field: "merge", message: world.texts.mergeSameCard }],
            details: { reason: "mergeSameCard" },
          });
        party.contacts.merge({
          keepId: contactOf(keep) as ContactId,
          mergeId: contactOf(merge) as ContactId,
          mergeVersion: version,
        });
        return getAccount(keep) as RecordServiceRow;
      },
    }),
    "party.duplicates.merged": operation({
      input: z.object({ account: z.string().min(1) }),
      run: ({ account }) =>
        party.contacts.lastMerged(contactOf(account) as ContactId),
    }),
    "party.duplicates.unmerge": operation({
      /** The card that went, as `party.duplicates.merged` names it. */
      input: z.object({ merge: z.string().min(1) }),
      write: true,
      run: ({ merge }) => {
        const { contact } = party.contacts.unmerge({
          mergeId: merge as ContactId,
        });
        return getAccount(accountOf(contact.id) as string) as RecordServiceRow;
      },
    }),
    "party.caller.lookup": operation({
      input: z.object({ phone: z.string().min(1) }),
      run: ({ phone }) => {
        if (normalizePhone(phone) === undefined)
          throw serviceError("INVALID", world.texts.phoneUnreadable, {
            fields: [{ field: "phone", message: world.texts.phoneUnreadable }],
            details: { reason: "phoneUnreadable" },
          });
        return party.contacts.findByPhone(phone).map(({ contact, person }) => {
          const account = accountOf(contact.id);
          return {
            account,
            name: contact.name,
            person:
              person === null ? null : { id: person.id, name: person.name },
            locations: party.addresses
              .list(contact.id)
              .map((location) => ({ id: location.id, label: location.label })),
            objects:
              account === undefined
                ? []
                : world.services.asset.ownership
                    .byParty(account)
                    .map((row) => row.objectId),
            ...visitsOf(account),
          };
        });
      },
    }),
  });

  type TagRaw = {
    id: string;
    version: number;
    created_at: string;
    updated_at: string;
    name: string;
    tone: string;
  };
  const TAG_SELECT =
    "t.id AS id, t.version AS version, t.created_at AS created_at, t.updated_at AS updated_at, t.name AS name, t.tone AS tone";
  const tagRow = (raw: TagRaw): RecordServiceRow => ({
    ...raw,
    deleted_at: null,
  });
  const getTag = (id: string): RecordServiceRow | null => {
    const raw = db
      .prepare(
        `SELECT ${TAG_SELECT} FROM party_tag t WHERE t.id = ? AND t.deleted_at IS NULL`
      )
      .get(id) as TagRaw | undefined;
    return raw === undefined ? null : tagRow(raw);
  };
  // A tag has no restore in domain-party: a removed one is taken off every card at once.
  const tagOps = world.bridge(TAG, {
    list: ({ search, offset, limit }) => {
      const page = readPage<TagRaw>(db, {
        select: TAG_SELECT,
        from: "party_tag t",
        where: allOf([
          { sql: "t.deleted_at IS NULL", params: [] },
          searchClause("t.name_key", search),
        ]),
        orderBy: "t.name_sort, t.id",
        offset,
        limit,
      });
      return { rows: page.rows.map(tagRow), total: page.total };
    },
    get: getTag,
    save: ({ values, version }, previous) =>
      party.tags.save({
        ...(previous === null
          ? {}
          : { id: previous.id as never, version: version as number }),
        name: text(fieldOf(values, previous)("name")),
        tone: fieldOf(values, previous)("tone") as never,
      }).id,
    remove: ({ id, version }) => {
      party.tags.remove(id as never, version);
    },
  });

  return {
    ...accountOps,
    ...tagOps,
    ...locationOps,
    ...personOps,
    ...handwritten,
  };
};

export { MAIN_ACCOUNT_SQL, partyOperations };
