import { termOf } from "@handijitcom/engine-service-and-work-order";
import type { ReactElement, ReactNode } from "react";
import { createContext, useContext, useMemo } from "react";

/** A word of the engine as the program's sector says it (section 8 `terms`). */
type Term = (key: string) => string;

const TermContext = createContext<Term>(termOf());

/**
 * The sector's words for the screens under it (`core.terms.get`, the engine's under the
 * sector's): every label, heading and sentence that names a record takes its term from here.
 */
const TermsProvider = ({
  terms,
  children,
}: {
  readonly terms: Readonly<Record<string, string>>;
  readonly children: ReactNode;
}): ReactElement => {
  const term = useMemo(() => termOf(terms), [terms]);
  return <TermContext.Provider value={term}>{children}</TermContext.Provider>;
};

/** The term lookup of the screen: the sector's word, the engine's otherwise. */
const useTerm = (): Term => useContext(TermContext);

/** A term inside a sentence, in lower case as Turkish writes it ("iş emri", "araç"). */
const lower = (text: string): string => text.toLocaleLowerCase("tr-TR");

export type { Term };
export { lower, TermsProvider, useTerm };
