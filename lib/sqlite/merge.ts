import type { TableDefinition } from "@handijitcom/data";
import type { DataContext } from "@handijitcom/data/sqlite";

/** A package's face that moves what it keeps about a merged card (ORTAK section 17). */
type SubjectMover = {
  readonly moveSubject: (type: string, from: string, to: string) => unknown;
};

/** A ledger package's face that moves an account's entries to the account that stays. */
type AccountMover = {
  readonly movePartyAccount: (from: never, to: never) => unknown;
};

/** What a merge of two cards moves. */
type CardMovers = {
  /** Every package with a `moveSubject`, the follow-ups among them. */
  readonly subjects: readonly SubjectMover[];
  /** The packages that keep money by account. */
  readonly accounts: readonly AccountMover[];
};

/** A record of domain-party a merge moves from one card to the other. */
type CardType = "party.contact" | "party.account";

const TABLE_OF: Readonly<Record<CardType, string>> = {
  "party.contact": "party_contact",
  "party.account": "party_account",
};

/** Moves the engine's own rows (a request, a payer's invoice) to the record that stays. */
const moveOwnRows = (
  data: DataContext,
  tables: readonly TableDefinition[],
  type: CardType,
  from: string,
  to: string
): void => {
  for (const table of tables)
    for (const [column, { references }] of Object.entries(table.columns)) {
      if (references !== TABLE_OF[type]) continue;
      const rows = data.db
        .prepare(`SELECT id FROM ${table.name} WHERE ${column} = ?`)
        .all(from) as { id: string }[];
      for (const { id } of rows) {
        data.db
          .prepare(`UPDATE ${table.name} SET ${column} = ? WHERE id = ?`)
          .run(to, id);
        data.journal.append({
          table: table.name,
          rowId: id,
          op: "update",
          version: null,
          changes: { [column]: [from, to] },
          reason: null,
        });
      }
    }
};

/**
 * Two cards become one: the one place a merge calls the packages and the engine's own tables
 * from. The movers are read on every call: the party store is made first, the packages over it.
 * A package of the chain missing here fails the merge test (`auditPartyMerge`).
 */
const createCardMove =
  (
    data: DataContext,
    tables: readonly TableDefinition[],
    movers: () => CardMovers
  ) =>
  (type: CardType, from: string, to: string): void => {
    const { subjects, accounts } = movers();
    if (type === "party.account")
      for (const mover of accounts)
        mover.movePartyAccount(from as never, to as never);
    for (const mover of subjects) mover.moveSubject(type, from, to);
    moveOwnRows(data, tables, type, from, to);
  };

export type { CardMovers, SubjectMover };
export { createCardMove };
