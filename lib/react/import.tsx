import { Page } from "@handijitcom/app-kit/react";
import {
  createRecordClient,
  ImportWizard,
  recordTerms,
} from "@handijitcom/app-kit/records";
import type { ImportSheet } from "@handijitcom/app-kit/records";
import type { RecordDefinition } from "@handijitcom/engine-kit";
import { SERVICE_RECORDS } from "@handijitcom/engine-service-and-work-order";
import { EmptyState, SegmentedControl } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useEffect, useMemo, useState } from "react";

import type { ServiceBridge } from "./bridge";
import { operationInvoke, valueOf } from "./bridge";
import { NoticeAlert } from "./notice";
import type { Notice } from "./notice";
import { useTermLookup } from "./terms";

type Cell = string | number | boolean | null;

/**
 * Main's file dialog and sheet reading for an import (`transfer:read-sheet`), as app-kit's import
 * takes it: the first sheet's first row is its headers. Null when nothing was chosen; a file that
 * could not be read throws its sentence.
 */
const pickImportOf =
  (bridge: ServiceBridge) => async (): Promise<ImportSheet | null> => {
    const read = (await bridge.invoke("transfer:read-sheet")) as {
      fileName: string | null;
      error: string | null;
      sheets: { name: string; rows: Cell[][] }[];
    };
    if (read.error !== null) throw new Error(read.error);
    if (read.fileName === null) return null;
    const [header = [], ...rows] = read.sheets[0]?.rows ?? [];
    return {
      fileName: read.fileName,
      headers: header.map((cell) => (cell === null ? "" : String(cell))),
      rows: rows as ImportSheet["rows"],
    };
  };

/**
 * İçe aktarma (`import`, section 6.1, audit E32): the kinds the program takes from a file
 * (`transfer.import.kinds`: accounts, products, vehicles), each through app-kit's import wizard
 * (the file read by main, each column matched, a dry run with every problem row, then one batch
 * that "Geri al" takes back).
 */
const Import = ({
  bridge,
}: {
  readonly bridge: ServiceBridge;
}): ReactElement => {
  const term = useTermLookup();
  const invoke = useMemo(() => operationInvoke(bridge), [bridge]);
  const [kinds, setKinds] = useState<{ kind: string; label: string }[]>([]);
  const [kind, setKind] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [notice, setNotice] = useState<Notice | null>(null);
  useEffect(() => {
    void valueOf<{ kind: string; label: string }[]>(
      invoke("transfer.import.kinds", {})
    ).then(
      (answer) => {
        setKinds(answer);
        setKind((current) => current ?? answer[0]?.kind ?? null);
      },
      (error: Error) => setNotice({ text: error.message, tone: "danger" })
    );
  }, [invoke]);
  const definition = SERVICE_RECORDS.find(
    (record) => record.channel === kind
  ) as RecordDefinition | undefined;
  return (
    <Page
      title="İçe aktarma"
      testId="import"
      layout="scroll"
      {...(kinds.length < 2
        ? {}
        : {
            toolbar: (
              <SegmentedControl
                label="Ne aktarılacak?"
                value={kind as string}
                onChange={(next) => {
                  setKind(next);
                  setNotice(null);
                }}
                options={kinds.map((entry) => ({
                  value: entry.kind,
                  label: entry.label,
                }))}
              />
            ),
          })}
    >
      <NoticeAlert notice={notice} testId="import-notice" />
      {definition === undefined ? (
        <EmptyState title="İçe aktarılacak kayıt türü yok." />
      ) : (
        <ImportWizard
          key={`${String(kind)}:${String(round)}`}
          definition={definition}
          terms={recordTerms(definition, term)}
          client={createRecordClient(definition, invoke)}
          pickImport={pickImportOf(bridge)}
          onDone={() =>
            setNotice({
              text: `${term(definition.terms.many) ?? definition.terms.many} aktarıldı.`,
              tone: "info",
            })
          }
          onCancel={() => setRound((count) => count + 1)}
        />
      )}
    </Page>
  );
};

export { Import, pickImportOf };
