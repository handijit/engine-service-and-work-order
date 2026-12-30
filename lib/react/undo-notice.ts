import { toast } from "@handijitcom/ui";

/** The notice with "Geri al" each record's last change left open. */
const notices = new Map<string, number>();

/** Closes what an earlier change of the record offered to take back: only the last one can be. */
const closeUndo = (record: string): void => {
  const notice = notices.get(record);
  if (notice === undefined) return;
  notices.delete(record);
  toast.dismiss(notice);
};

/** Says what was done to a record, with the way back; an earlier notice of it closes. */
const sayWithUndo = (record: string, said: string, undo: () => void): void => {
  closeUndo(record);
  notices.set(
    record,
    toast.success(said, { action: { label: "Geri al", onClick: undo } })
  );
};

export { closeUndo, sayWithUndo };
