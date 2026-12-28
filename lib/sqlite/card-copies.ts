import type { TableDefinition } from "@handijitcom/data";
import { createStore } from "@handijitcom/data/sqlite";
import type { DataContext } from "@handijitcom/data/sqlite";
import { ASSET_TABLES } from "@handijitcom/domain-asset/sqlite";
import { COMMERCIAL_DOCUMENT_TABLES } from "@handijitcom/domain-commercial-document/sqlite";
import { OPEN_REQUEST_STATUSES } from "@handijitcom/engine-service-and-work-order";

import { SERVICE_TABLE } from "./schema";

/** What a record keeps of its customer's card, and while it does it still follows the card. */
type Copy = {
  readonly table: TableDefinition;
  /** The record's column that says whose account it is of. */
  readonly account: string;
  /** Each of its columns by the card's column it is of. */
  readonly columns: Readonly<Record<string, string>>;
  /** What is over (a paper given, a call closed, an owner before) keeps the words of its day. */
  readonly living: string;
  /** Neither blanked nor filled in by the card: a caller is called back by what was said. */
  readonly skipsBlank?: true;
};

const COPIES: readonly Copy[] = [
  {
    // A quote, an order or an invoice not issued yet (`partyOf`).
    table: COMMERCIAL_DOCUMENT_TABLES.document,
    account: "account_id",
    columns: {
      name: "party_name",
      tax_number: "party_tax_number",
      tax_office: "party_tax_office",
      phone_e164: "party_phone",
      email: "party_email",
    },
    living: "finalized_at IS NULL",
  },
  {
    table: SERVICE_TABLE.service_request,
    account: "account_id",
    columns: {
      name: "caller_name",
      phone_e164: "phone_e164",
      address: "address",
    },
    living: `status IN (${OPEN_REQUEST_STATUSES.map((status) => `'${status}'`).join(", ")})`,
    skipsBlank: true,
  },
  {
    table: ASSET_TABLES.ownership,
    account: "party_id",
    columns: { name: "party_name" },
    living: "to_date IS NULL",
  },
];

/** The tables a merge of two cards writes here: `contacts.unmerge` gives their search back too. */
const COPY_TABLES = COPIES.map(({ table }) => table);

type Row = Readonly<Record<string, unknown>>;
/** What a card said, and until when. */
type Former = { readonly card: Row; readonly until: string };
type Data = Pick<DataContext, "db" | "journal">;

/** A card as it is stored, a removed one too. */
const cardOf = ({ db }: Pick<Data, "db">, contact: string): Row =>
  db.prepare("SELECT * FROM party_contact WHERE id = ?").get(contact) as Row;

/**
 * The living records of a card that say to the letter what it said before say what `now` says.
 * What says anything else was written so, and stays; so does what was written after the change.
 */
const follow = (
  data: DataContext,
  contact: string,
  now: Row,
  former: () => readonly Former[]
): void => {
  for (const { account, columns, living, skipsBlank, table } of COPIES)
    for (const row of data.db
      .prepare(
        `SELECT * FROM ${table.name} WHERE deleted_at IS NULL AND ${living}
           AND ${account} IN (SELECT id FROM party_account WHERE contact_id = ?)`
      )
      .all(contact) as Row[]) {
      const next = Object.fromEntries(
        Object.entries(columns).flatMap(([of, column]) => {
          // Blank is none, however a record keeps it.
          const [own, value] = [row[column] || null, now[of] || null];
          return own === value ||
            (skipsBlank === true && (own === null || value === null)) ||
            !former().some(
              ({ card, until }) =>
                Object.hasOwn(card, of) &&
                (card[of] || null) === own &&
                until > String(row["created_at"])
            )
            ? []
            : [[column, value]];
        })
      );
      if (Object.keys(next).length > 0)
        createStore(data, table).update(
          row["id"] as string,
          row["version"] as number,
          next
        );
    }
};

/** A card changed, or made one with another: its living records say what it says now. */
const followCard = (
  data: DataContext,
  contact: string,
  { from, to }: { readonly from: Row; readonly to: Row }
): void => follow(data, contact, to, () => [{ card: from, until: "~" }]);

/** What a card said before, and the cards made one with it did, as the journal has it. */
const formerOf = (data: Data, contact: string): readonly Former[] => [
  ...data.journal
    .read({
      table: "party_contact",
      rowId: contact,
      limit: Number.MAX_SAFE_INTEGER,
    })
    .filter(({ op }) => op === "update")
    .map(({ at, changes }) => ({
      card: Object.fromEntries(
        Object.entries(changes).map(([column, pair]) => [
          column,
          (pair as readonly unknown[])[0],
        ])
      ),
      until: at,
    })),
  ...(
    data.db
      .prepare(
        `SELECT old_id AS gone, created_at AS until FROM data_merge_map
          WHERE table_name = 'party_contact' AND new_id = ? AND deleted_at IS NULL`
      )
      .all(contact) as { gone: string; until: string }[]
  ).flatMap(({ gone, until }) => [
    { card: cardOf(data, gone), until },
    ...formerOf(data, gone),
  ]),
];

/**
 * The same for the cards an earlier version changed or made one, as a file opens. A record that
 * says what no card of its customer ever said is left as it is.
 */
const followFormerCards = (data: DataContext): void => {
  const contacts = new Set(
    COPIES.flatMap(({ account, living, table }) =>
      (
        data.db
          .prepare(
            `SELECT DISTINCT a.contact_id AS id FROM ${table.name} t JOIN party_account a ON a.id = t.${account}
              WHERE t.deleted_at IS NULL AND ${living.replace(/^\w+/u, "t.$&")}`
          )
          .all() as { id: string }[]
      ).map(({ id }) => id)
    )
  );
  for (const contact of contacts) {
    let former: readonly Former[] | null = null;
    follow(
      data,
      contact,
      cardOf(data, contact),
      () => (former ??= formerOf(data, contact))
    );
  }
};

export { cardOf, COPY_TABLES, followCard, followFormerCards };
